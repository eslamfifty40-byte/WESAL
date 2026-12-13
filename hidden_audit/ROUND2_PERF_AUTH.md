# WESAL — Round-2 Investigation: Performance, Black Screen, Login/Switch Hangs

Date: 2026-11-27. Scope: READ-ONLY code investigation of the build from commit `86b4e5b`
(the build the owner tested on a real device). Owner's reports under investigation:

1. App is VERY heavy/slow; opening shows a BLACK screen/image for a long time before content.
2. Sign-in and in-app account SWITCHING still hang with endless loading until the app is
   killed and reopened — despite round-1 fixes (`awaitBounded` 12s in AuthRepositoryImpl,
   `authCall` 45s ceiling in AuthViewModel, NavHost reset on uid change).

Method: end-to-end reads of the startup path, the avatar/frame rendering path, the chat-list
first load, and every auth/switch code path, with file:line evidence. No code was changed.

---

## Executive summary — why round 1 missed the real causes

Round 1 bounded *some* Firestore calls inside `AuthRepositoryImpl` and put a 45 s ceiling in
`AuthViewModel`. The device behaviour is nevertheless fully explained by what round 1 did
**not** touch:

- **There is no account switch in the app at all.** "Switching" is a full sign-out (up to
  15 s spinner) followed by a full sign-in (up to 45 s spinner). The dedicated
  `AccountSwitcher` composable is dead code with zero callers, and tapping a saved account
  on the login screen only pre-fills the email field. The owner is therefore doing the two
  slowest operations in the app back-to-back and calling it "switching hangs" — correctly.
- **The sign-in critical path is a long sequential chain of side effects, several of which
  still use raw, unbounded `.await()`** (FCM token fetch, device-session registration,
  official-welcome writes, a presence `update()` during switches, `updateProfile`,
  `messaging.deleteToken()` during sign-out). Firestore write Tasks only complete on
  **server acknowledgement**, so on a slow/stalled connection each one can burn seconds —
  or the entire 45 s ceiling — *after* the user is already authenticated, while the spinner
  is still on screen. Round 1 bounded the profile-document reads/writes but left the
  side-effect tail unbounded, and the tail runs **before** `Result.success` is returned.
- **The "black screen" is by construction**: the window background and splash background
  are `#06090B` (near-black), and `MainActivity` composes *nothing at all* while the start
  destination is `Loading`. The black duration equals the cold-start duration, which is
  inflated by a debug (unminified, debuggable) build, a 15 MB `res/` payload, and a first
  frame that must decode a 1536×1536 frame PNG at full size for the default frame.
- **Every avatar is structurally expensive**: the default customer frame *and* the admin
  frame are the 1536×1536 royal PNG (2.6 MB file, ~9.4 MB decoded bitmap), drawn via
  `painterResource` with **no downsampling**, on top of a software-bitmap photo
  (`allowHardware(false)`), a radial-gradient glow, and — for animated frames/icons — up to
  **two infinite transitions per avatar**, running forever in lists.

---

## A. Startup path and the black screen — CONFIRMED

### A1. The starting window is literally black, and the first UI can be literally nothing
- `res/values/themes.xml:4-7` — `Theme.Wesal` sets `android:windowBackground` to
  `@color/wesal_black`; `res/values/colors.xml:4` — `wesal_black = #06090B`.
- `res/values/themes.xml:10-15` and `res/values-v31/themes.xml` — the splash/starting-window
  background is the same `@color/wesal_black`. Round 1 made the splash *icon* transparent,
  which removed the icon but left a plain black rectangle as the entire launch visual.
- `MainActivity.kt:97-119` — the NavHost is only composed `if (startDest !is
  StartDestination.Loading)`. While loading, `setContent` renders the theme with **no
  content and no progress indicator** — i.e. the black window background and nothing else.
- `MainActivity.kt:39-42` — the splash is not held (`setKeepOnScreenCondition { false }`),
  so from process start until the first real frame, the user sees the black starting window.

In practice `_startDestination` is initialised directly to Home/PhoneLogin
(`presentation/MainViewModel.kt:70-73`), so the pure-`Loading` blank is brief; the visible
black period is dominated by cold-start time before the first frame can be drawn (A2–A4)
plus the home screen's own first-load work (§C, §B). But any regression that keeps
`startDest == Loading` (e.g. `resolveInitialRouteFast()` waiting on
`authRepository.observeAuthState().first()` at `MainViewModel.kt:92` when
`currentUserId == null`) shows a *pure black screen with no spinner indefinitely* — there
is no fallback UI in that state at all.

### A2. Application.onCreate forces the expensive singletons on the main thread
`WesalApplication.kt:37-57`:
- The Application itself field-injects `FirebaseAuth`, `FirebaseFirestore`,
  `UserPreferencesDataStore`, `ChatRepository` and `WesalDao` (lines 37-41), so Hilt
  instantiates them during `super.onCreate()` on the main thread.
- `FirebaseFirestore` here is a **named-database** instance
  (`core/di/AppDiModule.kt:29`), and `configureFirestoreOfflinePersistence()`
  (lines 82-96) enables the persistent (LevelDB) cache with
  `PersistentCacheSettings.newBuilder().build()` — **no cache size cap is set** (Firestore
  default target ≈100 MB with GC). Opening/GC-ing a grown persistent cache is a known
  cold-start cost that *increases with usage*, and it happens before the first frame.
- `WesalFrameLibrary.startWithAuth()` (line 55) registers an auth listener that, 2.5 s
  after sign-in (`core/util/WesalFrameLibrary.kt:102` `START_DELAY_MS = 2500L`,
  lines 105-123), attaches a snapshot listener to the **entire frames collection**.
- `updateUserPresence()` (lines 174-201) issues two Firestore writes on **every** process
  foreground/background transition — extra write traffic competing with the sign-in chain.

### A3. The tested APK is a debug build — a large, structural slowdown
- `app/build.gradle.kts:74-79` — the debug build type has `isMinifyEnabled = false` and is
  debuggable; only release (lines 80-88) enables R8 + resource shrinking.
- The GitHub Actions artifact the owner installed is the **debug** APK (~55.8 MB). Debug
  builds are well known to start and scroll substantially slower (no R8 optimisation,
  larger dex, JIT-heavy). This multiplies every other cost in this report and is, by
  itself, a plausible reason the owner perceives "تقيل جداً جداً" everywhere. It does not
  explain the *hangs* (§D does), but no performance conclusion about this app should be
  drawn from the debug build alone.

### A4. Resource payload
- `res/` totals **15.7 MB**, of which `drawable-nodpi/` is **15 MB** — almost entirely
  frame PNGs: **63 `wesal_frame*` files** (measured: 54 at 360×360, one WebP, one
  768×768, one 1536×1536). The 360×360 customer frames are fine. The problem files are:
  - `drawable-nodpi/wesal_frame_royal_admin_1536.png` — **1536×1536, 2,576 KB** — this is
    the round-1 asset that is now both the **default frame for all customers** and the
    **admin frame**, i.e. the frame decoded for effectively every avatar in the app (§B).
  - `drawable-nodpi/wesal_frame_royal_lion_admin.png` — 768×768, 868 KB (legacy copy of
    the same artwork, still shipped).

---

## B. Avatar/frame rendering — CONFIRMED, the main per-frame cost

All evidence in `presentation/components/WesalComponents.kt` (`WesalAvatar`, line 102)
unless noted. This composable renders **every row** of the chat list, contacts, stories,
comments, admin lists, etc.

### B1. Full-size decode of the 1536×1536 frame for every avatar
- Bundled frames are drawn in `FrameLayer` with `Image(painter = painterResource(id =
  frame.resId), …)` (lines 289-296). `painterResource` decodes the drawable at its
  **intrinsic size with no target-size downsampling**: the royal frame becomes a
  1536×1536 ARGB_8888 bitmap ≈ **9.4 MB** — to be displayed at ~69 dp (≈180 px).
- No `ImageRequest` anywhere in `WesalAvatar` sets an explicit `.size()` (frame request
  lines 281-290, photo request lines 366-374, icon request lines 485-493). Remote photos
  via Coil `AsyncImage` do get constraint-based sizing from the fixed-size parent, so
  remote *photos* are mostly OK; the bundled-frame path (the common case after round 1)
  bypasses Coil entirely and always pays full decode.
- The app-wide Coil loader (`WesalApplication.kt:60-80`) caps the memory cache at 25% of
  app memory. A handful of 9.4 MB frame bitmaps (royal + royal_lion + variants) plus
  photos thrash that cache, so scrolling re-decodes repeatedly.

### B2. Software bitmaps + pixel inspection on framed avatars
- For any framed avatar whose cutout status is unknown, the photo request sets
  `allowHardware(false)` (line ~371, `needSoftwareCheck`) — a **software bitmap**, which
  cannot be GPU-cached and is slower to draw/scale — and `onSuccess` then reads corner
  pixels of the decoded bitmap (lines 376-390) on the success callback.

### B3. Per-avatar infinite animations and gradient overdraw
- Animated frame ⇒ `rememberInfiniteTransition` with **three** infinite animations
  (pulse, alpha, rotation — lines 143-168). A non-blank `iconUrl` ⇒ a **second**
  `rememberInfiniteTransition` per avatar (icon pulse + tilt, lines 467-483). Every
  visible animated avatar therefore invalidates and redraws **continuously**, including
  in long lists.
- Every glowing avatar also pays a `drawBehind` radial-gradient circle (lines 306-336),
  a second radial-gradient backdrop inside the aperture (lines 352-363), the photo, the
  full-screen frame layer, and for `ROTATE_FAN` frames a `Canvas` drawing 12 arcs
  (`FanAuraSpinner`, lines 198-248, invoked at 341-348). This is 4-6 stacked layers of
  overdraw per row.
- `WesalAvatar` also remembers on `WesalFrameLibrary.docs` (line 125), so **every avatar
  in the app recomposes** whenever the frames collection snapshot updates.

### B4. Base64 decode on the composition thread
- `presentation/components/WesalImageModel.kt:41-52` — for `data:image` URLs,
  `wesalImageModel()` performs a full `Base64.decode` of the string. It is called inside
  `remember(imageUrl) { … }` during composition (`WesalComponents.kt:118, 128, 279`),
  i.e. **on the main thread**. Any avatar stored as a data URI (the app has a
  small-base64 fallback upload path) pays a main-thread decode of the whole string at
  first composition. (Impact depends on how many avatars are data URIs in production
  data — code path CONFIRMED, prevalence is a hypothesis.)

---

## C. Home / chat-list first load — mostly OK structurally, heavy via §B

- `ChatRepositoryImpl.observeChats()` (data/repository/ChatRepositoryImpl.kt:97-201):
  one snapshot listener on `chats whereArrayContains participantIds == uid` (no limit —
  normal for a chat list), cache-first emission from Room (lines 107-129), then per
  snapshot: peer-profile fetch storm for all uncached peers in parallel (lines 146-172,
  TTL-cached afterwards) and a **full-list Room upsert of every chat on every snapshot**
  (lines 176-191). Acceptable on its own; the visible jank on first load is dominated by
  §B (each row decoding the 9.4 MB frame) rather than by the query.
- At Home, `MainViewModel` (presentation/MainViewModel.kt:44-68) eagerly starts:
  global-appearance listener, current-user listener (`observeBanAndProfileStatus`,
  lines 126-138), incoming-calls listener, plus a background `getUserOnce(uid)` (line 109).
  `getUserOnce` itself uses **raw unbounded** `.await()` reads
  (`data/repository/UserRepositoryImpl.kt:327-329` and 342-349). It runs in the
  background so it does not block the first frame, but note the logic hazard at
  `MainViewModel.kt:118-121`: if `getUserOnce` returns null with a *successful* Result
  wrapper, a fully-registered user is reclassified as profile-incomplete and bounced to
  ProfileSetup.
- `WesalFrameLibrary`'s whole-collection listener (§A2) also lands ~2.5 s after launch
  and triggers the all-avatar recomposition of §B3.

---

## D. Auth and account switching — CONFIRMED root causes of the hangs

### D1. There is no fast switch. "Switch" = sign-out (≤15 s) + full sign-in (≤45 s)
- `settings/AccountSwitcher.kt` — the only "switcher" UI — has **no callers anywhere in
  the codebase** (dead code), and even it does not switch: tapping another account just
  invokes `onSignOut()` (line 59). Its account list is a legacy SharedPreferences store
  that only ever contains the *current* user (lines 27-52).
- The real saved-accounts UI is on the login screen
  (`authentication/PhoneLoginScreen.kt:666-730`): tapping a saved **email** account only
  pre-fills the email field (lines 686-689) — the user must type the password and run the
  **entire** sign-in chain of §D2. Tapping a Google account re-opens the Google picker.
- Sign-out goes through `SettingsScreen.kt:380-388`: `withTimeoutOrNull(15_000) {
  authRepository.signOut() }`, then navigation. So one "switch" can legitimately show
  **up to ~60 s of loading** (15 s sign-out ceiling + 45 s sign-in ceiling) on a bad
  connection — indistinguishable from "hangs forever" to the owner, and consistent with
  "kill and reopen fixes it" (killing skips the sign-out cleanup entirely and the fresh
  process starts a fresh Firestore gRPC stream).
- Note: `SavedWesalAccount` (DataStore) stores only profile metadata — no credential or
  refresh token exists to switch with (Firebase Auth keeps exactly one current user per
  app). A true one-tap switch is therefore impossible without re-authentication; the fix
  is to make sign-out + sign-in *fast* (§F), not to look for a missing switch API.

### D2. The sign-in chain: what is bounded and what is NOT
All in `data/repository/AuthRepositoryImpl.kt`. Round-1 helpers: `awaitQueued`
(lines 1257-1259, write, 6 s cap, non-throwing) and `awaitBounded` (lines 1267-1270,
read, 12 s, throws). The profile-document core of `ensureUserSkeletonExists` *is*
bounded (snapshot `awaitBounded` line 404; skeleton `set().awaitQueued()` line 463;
private-info read 8 s lines 497-501; update `set().awaitQueued()` line 559; numeric-id
allocation wrapped in `withTimeoutOrNull(8_000)` lines 464 and 565-573).

The following calls on the sign-in/sign-out path are **raw `.await()` with no timeout** —
each is wrapped at most in `runCatching`, which swallows errors but **does not bound
time**. Firestore read Tasks on a stalled stream, write Tasks (which complete only on
server ack), Firestore transactions (server-only), and FCM token fetches can each suspend
for a very long time under exactly the conditions the owner has (mobile data, named
Firestore database reached over a possibly throttled route):

| # | Location | Call | On which path |
|---|----------|------|----------------|
| 1 | `AuthRepositoryImpl.kt:90-93` | `isIdentifierBanned()`: two sequential `document.get().await()` | Runs **before** every email sign-in/sign-up (lines 195, 235) |
| 2 | `AuthRepositoryImpl.kt:112` | `assertUserNotBannedOrSignOut()`: `users/{uid}.get().await()` | Every Google/email sign-in (lines 170, 205) |
| 3 | `AuthRepositoryImpl.kt:908` | `syncFcmToken()`: `messaging.token.await()` | Every sign-in (lines 181, 220, 264), called **without** any timeout wrapper |
| 4 | `AuthRepositoryImpl.kt:929, 939` | `registerDeviceSession()`: `sessionsCol.get().await()` and final `userRef.set(...).await()` | Every sign-in (lines 180, 219, 263), **without** any timeout wrapper |
| 5 | `AuthRepositoryImpl.kt:841, ~890, ~906` | `sendSingleOfficialWelcomeIfNeeded()`: `userRef.get().await()`, `chatRef.set(...).await()`, `msgRef.set(...).await()` (plus two config `get().await()`s) | Every sign-in of an existing completed user (lines 183, 222) — called under bare `runCatching`, **no timeout** (contrast `completeUserProfile`, which wraps it in 10 s) |
| 6 | `AuthRepositoryImpl.kt:1220` | `clearActiveSessionForSwitch()`: presence `update(...).await()` | Mid-sign-in on every uid→uid switch (lines 175, 208, 243) |
| 7 | `AuthRepositoryImpl.kt:~578` | `auth.currentUser?.updateProfile(req)?.await()` (in `ensureUserSkeletonExists`, existing-user branch) | Sign-ins where the Auth profile lacks a display name |
| 8 | `AuthRepositoryImpl.kt:965` | `signOut()`: `messaging.deleteToken().await()` | Every sign-out — i.e. the first half of every "switch" (the repo's own server-cleanup block *is* bounded to 6 s at line 953; this call is not) |
| 9 | `AuthRepositoryImpl.kt:~352` | `allocateUniqueNumericId()` secondary-admin fast path: `userRef.set(...).await()` | Numeric-id allocation when reached by the secondary-admin account (allocation itself is 8 s-wrapped at call sites, so impact is capped there) |

**Aggregate behaviour:** sign-in = auth call → #1/#2 (unbounded reads) →
`ensureUserSkeletonExists` (bounded core, plus #7) → #6 if switching → #4 → #3 → #5.
Only `AuthViewModel.authCall` (`authentication/AuthViewModel.kt:61-73`, 45 s) caps the
*total*. So on a healthy connection the chain is a few hundred ms of extra latency; on
the owner's connection it degrades to "spinner for up to 45 s, then an error or success"
— and for sign-out + sign-in back-to-back, up to ~60 s. That **is** the reported symptom;
round 1's per-call bounds simply don't cover the tail of the chain, and the tail runs
*before* `Result.success` returns, so the UI cannot proceed early even though the user is
already authenticated (Firebase Auth state has long since fired — which is also why
killing and reopening "works": on relaunch, `MainViewModel` routes straight to Home from
`authRepository.currentUserId` without running any of this chain).

Secondary defect in the same area: when `authCall`'s timeout does fire,
`TimeoutCancellationException` is caught by the repositories' blanket
`catch (e: Exception)` blocks and re-wrapped via `mapSparkAuthMessage`
(`AuthRepositoryImpl.kt:1236` passes `IllegalStateException` messages through verbatim),
so the user can be shown the raw English coroutine timeout text instead of the Arabic
message. Cosmetic, but it confirms timeouts *are* firing on device.

### D3. Registration-specific stalls
- `signUpWithEmail` (lines 230-268): `sendEmailVerification().await()` and
  `updateProfile().await()` under bare `runCatching` (lines ~244-252) — unbounded, before
  the skeleton is even created.
- New-user skeleton creation calls `allocateUniqueNumericId` (8 s-wrapped, line 464),
  whose transaction loop (`runTransaction{…}.await()`, lines 342-387) requires live
  server round-trips and retries up to 16 times, with a 12-attempt query fallback —
  on a poor connection it reliably eats its full 8 s budget on the registration path.
- `completeUserProfile` is comparatively well bounded (12 s phone-reservation,
  `awaitQueued(8_000)` writes, 8-10 s side-effect wrappers) — except
  `reserveUniquePhone`'s internal transaction/gets are only bounded by the caller's
  12 s wrapper, and `docRef.get().await()` read-back is 8 s-wrapped. Profile setup is
  therefore the *least* likely of the three flows to hang, matching the owner blaming
  login/switch specifically.

### D4. Things that are NOT the cause (checked and cleared)
- No `runBlocking` or `Thread.sleep` anywhere in `app/src/main` (full-source grep).
- `MainViewModel.resolveInitialRouteFast()` does not block Home on the network:
  start destination is set from cache/auth state first (lines 88-107); profile/ban
  verification happens in a background `launch` (lines 108-124).
- Room is built with `fallbackToDestructiveMigration()` (`AppDiModule.kt:41-45`) — no
  migration chain runs at startup. DI providers are lazy singletons.
- `EncryptedSharedPreferences` in both `UserPreferencesDataStore` (line 104) and
  `E2EECryptoManager` (line 42) is `by lazy` — not an Application-startup cost. (It *is*
  first touched on the sign-in path: `ensureUserSkeletonExists` calls
  `cryptoManager.getOrCreateIdentityPublicKeyBase64(uid)` — `E2EECryptoManager.kt:70-92`
  — which lazily builds the Keystore master key, decrypts the vault, and may generate an
  EC keypair, all inside the AuthViewModel's Main-dispatcher coroutine. One-time per
  process; tens-to-hundreds of ms on low-end devices. Minor contributor to sign-in
  latency, not a hang.)

---

## E. ANR / main-thread risk summary
- No hard main-thread blocking calls found (no `runBlocking`, no synchronous DataStore
  `.first()` on main — `MainViewModel.kt:96` uses it inside `viewModelScope.launch`,
  DataStore reads are IO-backed).
- Real risks are *jank*, not classic ANRs: main-thread Base64 decode in composition
  (§B4), full-res PNG decode/upload for frames (§B1), software-bitmap drawing (§B2),
  unbounded per-avatar animations (§B3), and first-touch Keystore/EC work on the
  sign-in coroutine (§D4). On a low-end device running a **debug** build (§A3), these
  compound into the "everything is heavy" report.

---

## F. Hypotheses (plausible, not provable from code alone)
1. **Firestore stream stalls on the owner's network** are the trigger that turns §D2's
   unbounded awaits from milliseconds into tens of seconds. The code is only *vulnerable*
   to it; confirming requires device logs (e.g. the app's own `WesalDiag` output) or a
   repro on throttled network. The "kill and reopen fixes it" pattern strongly supports
   a stalled-stream/dead-connection mechanism rather than a logic deadlock — no
   never-resuming callback or never-emitting flow was found in the auth paths.
2. **Persistent-cache growth** (§A2) makes cold start worse over time on the owner's
   device; cannot be quantified without the device.
3. The owner's device class is unknown; on a low-RAM device the 25%-of-memory Coil cache
   plus 9.4 MB frame bitmaps may also cause GC churn/OOM-adjacent slowdowns in lists.

---

## G. Fix recommendations (concrete, prioritised)

### P0 — auth/switch (make the chain short and move the tail off the critical path)
1. **Return success immediately after authentication + skeleton check.** In
   `AuthRepositoryImpl.signInWithEmail` / `signInWithGoogleIdToken` / `signUpWithEmail`
   (lines 152-268), move `registerDeviceSession()`, `syncFcmToken()` and
   `sendSingleOfficialWelcomeIfNeeded()` into a fire-and-forget application-scope
   coroutine (each internally bounded), so `Result.success` returns as soon as the user
   doc exists. This alone removes items #3, #4, #5 of §D2 from the spinner.
2. **Bound or cache-first the pre-auth reads**: give `isIdentifierBanned` (line 87) and
   `assertUserNotBannedOrSignOut` (line 110) the existing `awaitBounded()` treatment —
   or better, read with `Source.CACHE` fallback — they currently add two unbounded
   server round-trips *before* the password is even checked.
3. **Bound the remaining raw awaits**: `clearActiveSessionForSwitch` update (line 1220)
   → `awaitQueued()`; `signOut()`'s `messaging.deleteToken().await()` (line 965) →
   `withTimeoutOrNull(3_000)`; `updateProfile` (line ~578) → 4 s wrapper;
   `registerDeviceSession`'s internal `get().await()`/`set().await()` (lines 929, 939)
   → `awaitBounded`/`awaitQueued` if it stays on any synchronous path.
4. **Do not swallow `CancellationException`** in the repositories' `catch (e: Exception)`
   blocks (rethrow it) so `authCall` timeouts surface as the intended Arabic timeout
   message instead of a wrapped English coroutine message.
5. **Cut the ceilings to human scale**: with the tail off the path, reduce
   `AuthViewModel.AUTH_TIMEOUT_MS` (line 68) from 45 s to ~20 s and the Settings
   sign-out wrapper (`SettingsScreen.kt:385`) from 15 s to ~6 s (local sign-out itself
   is instant once server cleanup is best-effort).
6. **Delete or replace the dead `AccountSwitcher.kt`**, and label the login-screen
   saved-accounts list honestly (it is a re-login shortcut, not a switch). If a faster
   switch is wanted: pre-fill email + invoke the system credential manager for the
   password so a switch is one biometric tap plus the (now short) sign-in chain.

### P0 — black screen / first frame
7. **Give the starting window something to show**: set the splash/window background to
   the app's surface colour *with the app wordmark* (or at minimum render a centred
   progress indicator in `MainActivity` while `startDest is Loading` instead of an
   empty theme — `MainActivity.kt:97`). A black void reads as "broken/heavy" even when
   the wait is short.
8. **Ship the owner a release (or release-with-debug-symbols) build** for acceptance
   testing: enable the existing release build type (R8 + shrinkResources,
   `build.gradle.kts:80-88`) in CI alongside/instead of the debug artifact. Re-test
   performance only against that build.

### P1 — avatar/frame weight
9. **Downscale the royal frame**: the aperture display size is ≤~200 px; ship the frame
   at 512×512 (or keep 1536 only as the *export/share* asset). Same for
   `wesal_frame_royal_lion_admin.png` (768→512). Expected saving: decoded bitmap
   9.4 MB → ~1 MB, file 2.6 MB → ~300 KB, and removal of the single largest decode on
   every list row. If 1536 must stay for fidelity, load it through Coil with an explicit
   `.size()` instead of `painterResource` so it is downsampled to the container size.
10. **Add explicit sizes to all three `ImageRequest`s in `WesalAvatar`** (frame, photo,
    icon) based on the composable's `size` parameter, and drop `allowHardware(false)`
    (§B2) — do the cutout corner check on a small thumbnail request instead of the
    display bitmap.
11. **Gate animations**: run at most one infinite transition per avatar, pause frame/icon
    animations when the item is off-screen or when a global "reduce motion" admin flag
    is set, and avoid animating in list contexts (chat list rows) entirely — static
    frame + glow only.
12. Move `wesalImageModel()`'s Base64 decode (§B4) off composition (precompute in the
    repository/DTO layer) or cache by URL in a background loader.

### P2 — startup hygiene
13. Set an explicit persistent-cache size (e.g. 40-60 MB) in
    `configureFirestoreOfflinePersistence()` (`WesalApplication.kt:82-96`) and defer
    `WesalFrameLibrary.startWithAuth()`'s listener until after the first frame
    (it already delays 2.5 s post-sign-in; also skip it entirely until Home is shown).
14. Avoid the per-snapshot full-list Room upsert in `observeChats()` (diff against the
    previous emission) — minor, only if profiling still shows IO churn after §B fixes.
15. Fix the `MainViewModel.kt:118-121` null-user branch so a successful-but-null
    `getUserOnce` cannot bounce a registered user to ProfileSetup.

---

## H. Verdicts on the owner's two claims
1. **"App very heavy, black screen on open" — CONFIRMED, structural.** Black-by-design
   starting window (§A1) + debug build (§A3) + 15 MB of frame resources with a
   full-res-decoded 1536×1536 default frame and multi-layer animated avatars on every
   row (§B). No single bug; the weight is the sum of §A+§B, and §B1 is the largest
   single per-frame cost.
2. **"Login and switching still hang" — CONFIRMED, and round 1's bounds do not cover
   the actual path.** The sign-in spinner waits on a sequential chain whose tail
   (FCM token, session registration, welcome writes, ban/identifier pre-reads,
   switch-time presence update, sign-out token deletion) still uses unbounded
   `.await()` on server-acknowledged Tasks (§D2), capped only by a 45 s ViewModel
   ceiling (15 s more for the sign-out half of a "switch"). And the feature the owner
   calls switching does not exist: it is sign-out + full re-login with password
   re-entry (§D1). Killing the app bypasses the entire chain, which is exactly the
   workaround the owner discovered.
