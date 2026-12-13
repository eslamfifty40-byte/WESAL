# FIXLOG — Round 3, Impl C (startup: branded window background, lazy Application graph, dead Loading path removed)

Date: 2026-11-27. Base: HEAD 6a02bef. Source plan: hidden_audit/ROUND3_STARTUP.md (ranked fixes a/b/c).
Static-code level only (no Gradle in this VM); CI (build-apk.yml) is the compile gate.
Files touched (7): res/values/colors.xml, res/values/themes.xml, res/values-v31/themes.xml,
res/drawable/wesal_window_background.xml (NEW), WesalApplication.kt, MainActivity.kt,
presentation/MainViewModel.kt. AndroidManifest.xml needed NO change (theme refs unchanged).
Nothing outside the assigned file set was touched.

## 1. Branded window background — the black frame is gone (plan item a)

Root cause (per investigation): the system starting window + Theme.Wesal's
`android:windowBackground = @color/wesal_black` (#06090B flat) painted EVERY millisecond of
startup latency as a dead black rectangle; round 2's Compose loading screen was unreachable
on cold start (see §3). Fix at the window layer, not the Compose layer:

- NEW `res/drawable/wesal_window_background.xml`: a rectangle shape with a rich vertical
  linear gradient (angle 270, top→bottom) in WESAL brand colours — deep dark teal/navy
  `#0F2E3B` (top) → `#0A181F` (centre) → `#05090B` (bottom). The bottom stop is exactly
  `WesalDeepBlack`, the Compose dark background, so the first real frame lands seamlessly.
  NO logo, NO icon, NO wordmark — the owner explicitly rejected icon/blank splash screens;
  a brand-coloured surface is the fix for the black frame.
- NEW colours in `res/values/colors.xml`: `wesal_gradient_top/center/bottom` (above) and
  `wesal_splash_bg` `#0B212B` (brand teal sampled from the gradient).
- `res/values/themes.xml`:
  - `Theme.Wesal`: `android:windowBackground` = `@drawable/wesal_window_background`
    (was `@color/wesal_black`). Status/nav bar colours unchanged.
  - `Theme.Wesal.Splash` (compat): added `android:windowBackground` =
    `@drawable/wesal_window_background`; `windowSplashScreenBackground` retinted
    `@color/wesal_black` → `@color/wesal_splash_bg` (the compat splash attribute accepts a
    colour only, so the splash frame itself shows the gradient's brand teal tone instead of
    flat black). Animated icon stays `@android:color/transparent`, duration 0.
- `res/values-v31/themes.xml`: same for the platform splash — added
  `android:windowBackground` = the gradient drawable; `android:windowSplashScreenBackground`
  retinted to `@color/wesal_splash_bg` (kept a colour: the platform attribute is colour-only);
  animated icon + icon background stay transparent; the header comment was updated to match.
  (Deliberate deviation from the investigation's optional logo idea: NO logo anywhere, per
  the owner's standing "no icon/logo splash" instruction and this task's deliverable text.)

## 2. WesalApplication — heavy graph off the main thread + deferred channels (plan item c1/c2)

- `chatRepository` and `wesalDao` field injections changed to lazy Hilt providers:
  `@Inject lateinit var chatRepositoryProvider: Provider<ChatRepository>` and
  `@Inject lateinit var wesalDaoProvider: Provider<WesalDao>` (`javax.inject.Provider`
  imported). Hilt no longer constructs ChatRepositoryImpl (crypto manager + DAO graph) or
  the Room DAO during `Application.onCreate`. Both are used ONLY inside `appScope`
  (Dispatchers.IO) coroutines, and both call sites now resolve via `.get()` at first actual
  use — outbox flush (`flushOutboxOnce` → `chatRepositoryProvider.get().sendTextMessage(...)`)
  and the cross-account cache clear (`wesalDaoProvider.get().clearAllChats()/clearAllMessages()`).
  Behaviour at first use is identical; construction cost moves off the cold-start main thread.
  The remaining field injections (FirebaseAuth, FirebaseFirestore, UserPreferencesDataStore)
  are cheap to construct (report §4) and stay as-is. The auth-state listener registration is
  unchanged.
- `createNotificationChannels()` is no longer called synchronously in `onCreate`. It is now
  posted as a one-shot `Looper.myQueue().addIdleHandler { createNotificationChannels(); false }`,
  so the 6 channel creations (+1 delete) run when the main thread first goes idle — after
  the first frame. Channels still exist long before any notification can post in practice
  (the earliest poster, FCM, requires process + listener setup that completes well after the
  first idle pass).

## 3. Dead StartDestination.Loading path removed — Home is structural (plan item b)

Investigation §2 proved `StartDestination.Loading` was NEVER assigned anywhere: the initial
value is already Home (signed-in, from local `authRepository.currentUserId`) or PhoneLogin,
and `resolveInitialRouteFast()` only ever writes Home/ProfileSetup/PhoneLogin. The round-2
`WesalLoadingScreen` branch was therefore dead code that could only ever serve as a future
gated/black startup screen. Removed cleanly:

- `presentation/MainViewModel.kt`: `data object Loading` deleted from the sealed interface,
  with a comment recording WHY there is no Loading state (destination decided synchronously
  from local auth state; UI never gated on network). Remaining subtypes: PhoneLogin,
  ProfileSetup, Home. `WesalNavHost`'s `when` has an `else` branch, so exhaustiveness is
  unaffected (verified by reading WesalNavHost.kt:67-73 — read-only, not modified).
- `MainActivity.kt`: the `if (startDest is StartDestination.Loading) … else …` branch is
  gone — `WesalNavHost` composes unconditionally, with a comment pointing at the branded
  window background as the pre-first-frame cover. The `WesalLoadingScreen` composable is
  deleted in full, and the 18 imports that existed only for it (Image, background,
  Arrangement/Box/Column/Spacer/fillMaxSize/height/size, RoundedCornerShape,
  CircularProgressIndicator, MaterialTheme, Alignment, Modifier, clip, ContentScale,
  painterResource, dp) were removed after a per-symbol usage count confirmed each was
  import-only (FontWeight kept — still used by WesalUpdateDialog).

## NOT done from the investigation's plan (out of this task's file set — flagged for parent)

- Plan (c) item 3: moving `configureFirestoreOfflinePersistence()` settings into the DI
  `provideFirestore` binding (DI module not in the assigned file set).
- Plan (c) item 4: row-animation tax in WesalComponents.kt (`rememberInfiniteTransition`
  per avatar row) — WesalComponents.kt explicitly excluded from this task.
- Plan (c) item 5: global Coil `crossfade(true)` in WesalApplication.newImageLoader() —
  the report lists it as a heaviness contributor; left unchanged here to keep this batch
  scoped to the assigned deliverables (one-line change if the parent wants it).

## Static verification performed

- XML well-formedness: values/themes.xml, values-v31/themes.xml, values/colors.xml and the
  new drawable all parse cleanly (python ElementTree).
- Brace/paren/bracket balance = 0 net on MainActivity.kt, WesalApplication.kt,
  MainViewModel.kt (string/comment-stripped scan).
- Grep: ZERO remaining references to `StartDestination.Loading` or `WesalLoadingScreen`
  anywhere in the codebase; zero remaining direct `chatRepository.`/`wesalDao.` field
  usages in WesalApplication.kt; no other file references the renamed Application fields.
- `git status` scope check: only the 7 assigned files differ from HEAD 6a02bef
  (+70/−103 across 6 tracked files, 1 new drawable).
