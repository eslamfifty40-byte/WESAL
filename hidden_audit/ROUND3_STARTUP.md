# ROUND 3 — Startup investigation: black screen ~3s on open + general heaviness

HEAD: 6a02bef. Read-only investigation, no edits.
Owner report: on open, a BLACK screen for ~3 seconds before the app appears; general heavy/slow loading.
Round 2 added a branded `WesalLoadingScreen` composable in MainActivity — the black screen persists.

**Headline finding: round 2 fixed the wrong layer.** The round-2 loading screen is effectively
unreachable on cold start (see §2), and the ~3 s of black the owner sees is the Android *starting
window* plus the app's own black `windowBackground`, displayed while the process initialises and
the first (heavy) Home composition completes. There is no branded window background anywhere in
the app, so every millisecond of startup latency is rendered as a featureless black rectangle.

---

## 1. Pre-Compose window: what shows from process start to first Compose frame

- App theme: `Theme.Wesal` (AndroidManifest.xml:63), MainActivity theme:
  `@style/Theme.Wesal.Splash` (AndroidManifest.xml:71).
- `res/values/themes.xml:2-6` — `Theme.Wesal` sets
  `android:windowBackground` = `@color/wesal_black`, and `res/values/colors.xml:4`:
  `wesal_black = #06090B` (near-black). Status/nav bars are the same colour.
- Splash theme `res/values/themes.xml:8-13` (compat) and `res/values-v31/themes.xml:17-23`
  (API 31+ platform): splash background = `@color/wesal_black`, animated icon = transparent,
  icon background = transparent, animation duration 0, `postSplashScreenTheme = Theme.Wesal`.
- **There is NO branded `windowBackground` drawable** — no layer-list, no logo drawable, nothing.
  The only brand asset is `res/drawable-nodpi/wesal_brand_logo.png` (256×256), used solely inside
  the Compose `WesalLoadingScreen` (MainActivity.kt:216), i.e. only *after* Compose is running.
- Android always shows a system starting window from process start until the activity's first
  frame is drawn. Round 1 deliberately removed the icon from it (owner's "no small icon"
  requirement), and round 2 matched its colour to the app — so the starting window is now an
  empty black screen **by construction**. `MainActivity.onCreate` (MainActivity.kt:71-75) calls
  `installSplashScreen()` and immediately sets `setKeepOnScreenCondition { false }`, so the app
  itself never holds the splash; the black duration is purely "time until first real frame",
  rendered black because the window background behind the not-yet-composed UI is #06090B.

**Conclusion for §1:** any startup latency at all shows as pure black. The fix is not a better
Compose loading screen; it is a branded window background (fix (a) below).

## 2. MainActivity onCreate sequence and what "Loading" actually waits on

Sequence (MainActivity.kt:70-83): `installSplashScreen()` → `super.onCreate()` →
`enableEdgeToEdge()` → POST_NOTIFICATIONS permission launch (API 33+, async, cheap) →
`handleIntent(intent)` → `setContent { … }`.

Inside `setContent`, nine flows are collected from `MainViewModel` (created via `by viewModels()`,
MainActivity.kt:59). The start destination logic:

- `MainViewModel.kt:70-74`: `_startDestination` is **initialised directly** to
  `StartDestination.Home` if `authRepository.currentUserId != null`, else `PhoneLogin`.
  `currentUserId` is purely local — `AuthRepositoryImpl.kt:94-95`: `auth.currentUser?.uid`
  (FirebaseAuth's disk-restored user; no network).
- **`StartDestination.Loading` is never assigned anywhere in the codebase.** A grep for
  assignments finds only the sealed-interface declaration (MainViewModel.kt:27) and the
  `is StartDestination.Loading` branch in MainActivity.kt:139-143 that renders
  `WesalLoadingScreen()`. Since the initial value is already Home/PhoneLogin, that branch is
  dead on cold start (and on every other path found). Round 2's branded loading screen
  therefore cannot be what the owner sees — he sees the black starting window instead.
- `resolveInitialRouteFast()` (MainViewModel.kt:90-124) runs in `viewModelScope` (off the main
  thread) and is cache-first: it awaits `prefs.settingsFlow.first()` (DataStore disk read +
  full settings combine/map in `UserPreferencesDataStore.kt:195ff`) only to *confirm* the
  already-displayed route, then does the authoritative profile/ban check via
  `userRepository.getUserOnce(uid)` in a **background** `launch` (MainViewModel.kt:103-122).
  It does not gate the UI. Worst case it can flip Home → ProfileSetup after the network read —
  a route change, not a black screen.
- Other init work: `observeBanAndProfileStatus()` starts a permanent `observeCurrentUser()`
  Firestore listener (MainViewModel.kt:126-137); `observePendingChannelInvite()` combines
  auth + settings flows (139-158).

**Time-to-first-content for a signed-in user:** there is **no network-bound await on the
critical path** — no timeout to quote, because nothing waits on Firestore before Home composes.
The black interval ≈ cold process start (dex/class loading, FirebaseInitProvider +
`FirebaseApp.initializeApp`) + `WesalApplication.onCreate` (§4) + Hilt construction of
MainViewModel's six dependencies + first composition of `WesalNavHost → HomeScreen →
ChatsListScreen` (§3). On a mid/low-end device that is realistically 1.5-3 s — matching the
owner's "~3 seconds" — and 100% of it is painted black per §1.
Edge case: if `FirebaseAuth.currentUser` is momentarily null at VM construction, the initial
destination is PhoneLogin and `resolveInitialRouteFast` corrects it via
`observeAuthState().first()` (MainViewModel.kt:92) — a login-screen flash, not black; not the
reported symptom.

## 3. First-screen data load (Home / ChatsList)

- `HomeScreen` (presentation/HomeScreen.kt:62ff) composes only the selected tab
  (`when (selectedTab)`, line 185ff) — CHATS by default; other tabs are not composed eagerly.
  Good. It creates `HomeViewModel` and collects `hasAdminAccess`.
- `ChatsListScreen` collects **12** StateFlows at first composition (chat/ChatsListScreen.kt:50-61).
  `ChatsListViewModel` fans those out of one `allChatsSource` (chat/ChatsListViewModel.kt:59ff)
  backed by `ChatRepositoryImpl.observeChats()`.
- `observeChats()` is **Room-first** (data/repository/ChatRepositoryImpl.kt:97-127): it emits
  cached chats from `wesalDao.observeChats().firstOrNull()` on Dispatchers.IO before the
  Firestore snapshot arrives, so list *content* appears quickly once composition happens; the
  Firestore chats listener then replaces it. First-frame cost is composition + Room read, not
  network.
- Additional listeners alive from the first frame (MainViewModel, all `SharingStarted.Eagerly`
  unless noted): DataStore `settingsFlow`; `observeGlobalAppearance()` Firestore listener;
  `observeAppUpdateConfig()` Firestore listener; auth-state flow; `observeIncomingCalls()`
  (WhileSubscribed, calls query listener); `observeCurrentUser()` listener (§2). Individually
  cheap; collectively they make the first seconds busy but none blocks the first frame.
- **Avatar decoding in list rows — round-2 sizing verified in place.** In
  `presentation/components/WesalComponents.kt`, the framed-avatar photo requests use
  `.size(innerPx, …)` (line 366-369), the frame overlay uses `.size(containerPx)` for both the
  remote-URL path (308-315) and the **built-in drawable path** (322-330, with the comment at
  320-321 stating a small list avatar never full-decodes the 1536×1536 source), and the
  verification icon uses `.size(iconPx)` (624-627). The 1536 royal PNG
  (`res/drawable-nodpi/wesal_frame_royal_admin_1536.png`, 1536×1536 RGBA) is therefore decoded
  at row size by Coil, not at 9.4 MB full size. This round-2 fix is real.
- **Remaining heaviness in rows:** every avatar with an animated frame creates a
  `rememberInfiniteTransition` (WesalComponents.kt:152, plus another for animated icons at
  605) — perpetual invalidation/recomposition for as long as the row is composed, regardless
  of whether the avatar is large or a 40dp list row. With several admin/moderator rows on
  screen this is a constant UI-thread tax and a plausible contributor to the "heavy" feel
  (jank), though not to the black screen. The global Coil loader also enables
  `crossfade(true)` for every image (WesalApplication.kt:78).

## 4. WesalApplication.onCreate — synchronous work

`WesalApplication` (WesalApplication.kt:36-56) field-injects five Hilt dependencies
(`firebaseAuth`, `firestore`, `userPrefs`, `chatRepository`, `wesalDao`, lines 40-44), so
Hilt constructs `UserPreferencesDataStore`, `ChatRepositoryImpl` (incl. its `E2EECryptoManager`
and DAO dependencies) and the Room database instance **during `super.onCreate()`, on the main
thread, before MainActivity exists**. Repository constructors themselves are light (verified:
no init-block listener registration in User/Call/Channel/Chat repository impls; listeners start
on flow collection), and Room's `databaseBuilder` defers the actual DB open to first query —
but the object graph construction is still on the critical path.

`onCreate` body (lines 47-56), all synchronous on the main thread:
1. `FirebaseApp.initializeApp(this)` — normally already initialised by FirebaseInitProvider;
   cheap no-op then.
2. `configureFirestoreOfflinePersistence()` (81-95) — builds `FirebaseFirestoreSettings` and
   assigns `firestore.firestoreSettings`, which forces the injected `FirebaseFirestore`
   instance to be fully realised here rather than lazily.
3. `configureAppCheck()` (176-188) — returns immediately in DEBUG builds; release installs the
   Play Integrity factory (one call, async token fetch).
4. `rememberSignedInAccountLocally()` (139-174) — registers an auth-state listener; the
   listener fires immediately and dispatches its DataStore/outbox work to `appScope`
   (Dispatchers.IO) — off the main thread. OK.
5. `createNotificationChannels()` (196-254) — creates 6 notification channels + one delete;
   each is a binder call, tens of ms total. Cheap but strictly deferrable.
6. `WesalFrameLibrary.startWithAuth()` (core/util/WesalFrameLibrary.kt:122-141) — only
   registers an auth listener; the actual frame-library + config snapshot listeners start
   after a deliberate `START_DELAY_MS = 2500` (line 119) on Dispatchers.Default/main scope —
   already deferred, not a startup blocker. Note it duplicates the `global_appearance`
   document MainViewModel already observes (WesalFrameLibrary.kt:179-196).

Not on the startup path: `UserPreferencesDataStore.secureVaultAvailable`
(UserPreferencesDataStore.kt:114-118) forces the lazy `EncryptedSharedPreferences`/Keystore
master-key creation (lines 121-146), which can be slow — but its only caller is
SettingsScreen.kt:202, not startup. The vault itself is `by lazy`, so DataStore construction
is cheap. Good.

---

## Ranked fix plan

### (a) Branded window background — kills the black frame entirely [highest impact]
- Create `res/drawable/wesal_window_background.xml` (layer-list: `@color/wesal_black`
  background + the existing `wesal_brand_logo.png` centred, optionally a subtle
  "WESAL Messenger" wordmark via a second drawable), and set it as
  `android:windowBackground` in `Theme.Wesal` (**res/values/themes.xml:5**, replacing
  `@color/wesal_black`).
- Set the same drawable (or its background colour + centred logo via
  `android:windowSplashScreenAnimatedIcon` pointing at a logo drawable instead of
  transparent) in `Theme.Wesal.Splash` in **res/values/themes.xml:8-13** and
  **res/values-v31/themes.xml:17-23**. NOTE the conflict: round 1 set the splash icon
  transparent to satisfy the owner's "no small app icon" demand — the owner has since
  redefined the requirement as "no BLACK screen; open directly to home". A centred brand
  logo on the brand background is not the launcher icon; if even that is unwanted, the
  minimum viable change is windowBackground = a branded gradient/colour drawable (no logo)
  so the starting window reads as the app's own dark surface rather than a dead black
  screen, and it matches `WesalColors.background` so the first Compose frame is seamless.
- Expected effect: from the first system-drawn frame, the user sees WESAL branding (or at
  minimum the app's own surface) instead of black; perceived startup becomes "the app
  opening" rather than "a broken black screen", at zero runtime cost.

### (b) Never gate the home UI on network — make the existing behaviour structural
Already largely true (§2) — keep and harden:
- Keep `MainViewModel.kt:70-74` local-auth initial destination. Explicitly **delete or
  repurpose the dead `StartDestination.Loading` state** (MainViewModel.kt:27,
  MainActivity.kt:139-143) so no future change reintroduces a gated loading screen; if a
  loading UI is ever needed pre-Home, it must render over the branded window background
  from (a).
- `MainViewModel.kt:92`: `prefs.settingsFlow.first()` in `resolveInitialRouteFast` only
  confirms the route, but on a cold DataStore it can delay the ProfileSetup correction;
  acceptable as-is (background), no change needed beyond not promoting it to a gate.
- Expected effect: home UI renders as soon as composition completes, hydrated by the
  Room-first chats flow (ChatRepositoryImpl.kt:107-127) and background listeners; network
  state can never hold the first frame hostage.

### (c) Defer non-critical init off the cold-start path
1. `WesalApplication.kt:40-44` — stop field-injecting `chatRepository` and `wesalDao`
   into the Application (they exist only for the auth-listener cache-clear/outbox paths,
   lines 139-174, which run async anyway). Inject `Provider<ChatRepository>` /
   `Provider<WesalDao>` or move those two callbacks into a lazily-created helper, so the
   repository + Room graph is not constructed during `Application.onCreate`.
2. `WesalApplication.kt:52` — move `createNotificationChannels()` into the same
   `appScope`/post-first-frame path (channels are only needed when a notification posts;
   Android also allows creating them lazily before first use). Saves several binder calls
   on the main thread at process start.
3. `WesalApplication.kt:83-89` — `configureFirestoreOfflinePersistence()` must run before
   first Firestore use, but the injected instance realisation can move to the DI provider
   (apply settings inside the `provideFirestore` binding) so it happens on first actual
   use rather than unconditionally in onCreate. Lower priority; measure first.
4. Row-animation tax: `WesalComponents.kt:152` (and 605) — only run the infinite
   transition when the avatar is actually visible at a meaningful size and
   `framesAnimationEnabled` is on (the library flag already exists,
   WesalFrameLibrary.kt:179-196); render small list avatars (e.g. ≤48dp) statically.
   Directly targets the "heavy" feel during scrolling.
5. `WesalApplication.kt:78` — drop global `crossfade(true)` (or set crossfade only for
   large images); per-row crossfades add first-scroll work in the chats list.
6. Already deferred — leave as is: frame-library listeners (2.5 s delay,
   WesalFrameLibrary.kt:119-141); outbox flush + saved-account upsert (IO scope,
   WesalApplication.kt:146-173); vault creation (lazy, settings-only caller).

Expected effect of (c) overall: a shorter, lighter main-thread cold start (fewer objects
constructed and binder calls before first frame) and less perpetual recomposition once the
list is on screen — i.e. both a shorter black/branded interval and a less "heavy" first
screen.
