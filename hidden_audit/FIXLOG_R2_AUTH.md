# WESAL — Round-2 Fix Log: Auth / Switching / Sessions / Loading

Date: 2026-11-27. Scope: auth performance & hangs (ROUND2_PERF_AUTH §G P0), real account
switching (spec §3.1–3.2), session dedupe/heartbeat/revocation (§3.5, ROUND2_SPEC6_GAPS),
black loading screen (PERF_AUTH §A1), dead tone picker (§2.5, SPEC6_GAPS).
Files touched (only the assigned set): AuthRepositoryImpl.kt, AuthViewModel.kt,
PhoneLoginScreen.kt, SettingsScreen.kt, AccountSwitcher.kt, MainActivity.kt.
No Firebase project/package/ID/data changes. No secrets in code (passwords live only in
the Keystore-encrypted vault, never logged).

## 1. Sign-in returns success FAST (AuthRepositoryImpl.kt)
Root cause (PERF_AUTH §D2): after authentication, `Result.success` waited on a sequential
tail of raw unbounded `.await()`s (FCM token, session registration, welcome writes).
- New `launchPostAuthTail()` + `runTailBounded()`: after authentication +
  `ensureUserSkeletonExists`, all three sign-in paths (Google, email, sign-up) now return
  success immediately. `registerDeviceSession` (12s), `syncFcmToken` (10s) and
  `sendSingleOfficialWelcomeIfNeeded` (15s, only when profile already complete, as
  before) run in a new app-scope `CoroutineScope(SupervisorJob() + Dispatchers.IO)`,
  each `withTimeoutOrNull`-bounded, failures only `Log.w`. Sign-up keeps its old
  behaviour of NOT sending the welcome (completeUserProfile delivers it).
- Bounded pre-auth reads with the existing `awaitBounded` helper (fail-open via the
  existing runCatching): `isIdentifierBanned` (both doc gets), `assertUserNotBannedOrSignOut`
  (user get; its expired-ban lift write now `awaitQueued`).
- `clearActiveSessionForSwitch`: presence `update().await()` → `awaitQueued()`.
- `ensureUserSkeletonExists`: Auth `updateProfile().await()` → `awaitQueued(4s)`.
- `signUpWithEmail`: `sendEmailVerification()` / `updateProfile()` wrapped in
  `withTimeoutOrNull(5s)` (were unbounded runCatching awaits, §D3).
- `signOut()`: `messaging.deleteToken().await()` → `withTimeoutOrNull(3s)`.
- `registerDeviceSession` internals bounded (`awaitBounded(8s)` session fetch,
  final user `set()` → `awaitQueued()`).
- `CancellationException` is now rethrown (never swallowed) in signInWithGoogleIdToken,
  signInWithEmail, signUpWithEmail, signOut, runTailBounded and the session-guard loop —
  so ViewModel timeouts surface as the intended Arabic timeout message (§G.4).

## 2. Ceilings lowered
- AuthViewModel `AUTH_TIMEOUT_MS`: 45_000 → 20_000.
- SettingsScreen `signOut` wrapper: 15_000 → 8_000. Settings Google-switch wrapper:
  45_000 → 20_000 (same reasoning; noted here since it shared the old ceiling).

## 3. REAL account switching (spec §3.1–3.2)
- New `WesalCredentialVault` (settings/AccountSwitcher.kt): EncryptedSharedPreferences
  using the exact Keystore pattern of UserPreferencesDataStore's vault (MasterKey
  AES256_GCM, AES256_SIV keys / AES256_GCM values), own file `wesal_saved_credentials`.
  One JSON entry per uid + an email→uid index. Deliberate deviation from the reference
  pattern: NO plaintext fallback — if the encrypted store cannot be created the vault is
  disabled (passwords are never written unencrypted). Passwords are never logged.
- Login form (PhoneLoginScreen): new "حفظ الدخول" checkbox (bilingual label), default ON,
  bound to new `AuthUiState.rememberMe` / `AuthViewModel.toggleRememberMe`. On successful
  email sign-in/sign-up: ON → `WesalCredentialVault.save(uid, email, password)`;
  OFF → `removeByEmail`. (AuthViewModel gained an `@ApplicationContext` constructor
  param for vault access.)
- Fast switch: `AuthViewModel.switchToSavedAccount()` (login screen) and
  `SettingsViewModel.switchToSavedEmailAccount()` (Settings) — bounded sign-out of the
  current account (skipped when signed out / same account) then
  `signInWithEmailAndPassword` + skeleton check only, under the 20s auth ceiling;
  NavHost's existing uid-change reset completes the switch. No stored credential →
  today's prefill behaviour (login screen prefills + hint; Settings falls back to the
  add-account flow).
- `AccountSwitcher.kt` rewritten: the dead SharedPreferences dialog (zero callers, only
  ever signed out) is gone. New data-driven `AccountSwitcherDialog(accounts, currentUid,
  isSwitching, onSwitch, onAddAccount, onRemove)` is now actually used: SettingsScreen's
  accounts dialog was replaced by it (Google → existing token flow; email+credential →
  fast switch; email w/o credential → prefill flow; remove → repository). The login
  screen's saved-accounts list now fast-switches email accounts that have a credential.
- Removing a saved account deletes its credential: `AuthRepositoryImpl.removeSavedAccount`
  now also calls `WesalCredentialVault.removeByUid` (covers every UI caller).

## 4. Sessions (§3.5)
- Dedupe: `observeSessions` itself lives in UserRepositoryImpl.kt (outside the assigned
  file set), so dedupe is applied at its only UI consumption point —
  `SettingsViewModel.sessions` maps the flow: group by device identity (`deviceName`,
  the only device key `DeviceSession` carries), keep the current session else the most
  recently active. Additionally `registerDeviceSession` prunes legacy duplicates at the
  source, conservatively: same device name + legacy (non-`dev_`) id + inactive > 7 days,
  max 5 per sign-in, never the current doc / link tokens / `dev_` docs.
- Heartbeat → session `lastActiveAt`: `updatePresenceHeartbeat` is also in
  UserRepositoryImpl (out of set), so AuthRepositoryImpl now runs a dedicated session
  guard (below) whose 5-minute throttled heartbeat `set(merge)`s `lastActiveAt` on the
  own session doc while signed in.
- Revocation self-check (new session guard in AuthRepositoryImpl, started by every
  sign-in tail and by completeUserProfile): a snapshot listener watches the OWN session
  doc. If it disappears after having existed, and `manualSignOutInProgress` is false
  (signOut sets it first thing, since sign-out cleanup deletes the doc itself), the app
  treats it as a remote revocation: stashes a one-shot Arabic message via
  `SessionRevokeNotice` (plain SharedPreferences `wesal_auth_events`), clears local
  state (prefs session state + Room caches) and calls `auth.signOut()` — local-only, no
  server cleanup. PhoneLoginScreen consumes the notice once on entry and shows it as
  the auth error. Guard stops on manual sign-out; restarts per signed-in uid.

## 5. Loading screen (MainActivity.kt, loading UI only)
`StartDestination.Loading` previously composed NOTHING (black window background).
Now renders `WesalLoadingScreen()`: app background (WesalColors), the WESAL brand logo
(existing `wesal_brand_logo` drawable), "WESAL Messenger" wordmark, a progress
indicator and "جاري التحميل / Loading…" text. Pure composition, no I/O.

## 6. Dead WesalTones picker removed (SettingsScreen.kt, §2.5)
Verified first: `grep WesalTones` across the app returns hits ONLY in SettingsScreen.kt
and core/util/WesalTones.kt itself — zero readers of its SharedPreferences anywhere.
Removed the whole dead block (~62 lines: toneTick/tonePicker/launchTonePicker + the two
SettingsRows for notification tone / ringtone) and left an explanatory comment. The live
per-account DataStore picker (Notification Preferences dialog, SoundPickerCards →
setNotificationToneUri/setCallRingtoneUri) is untouched. `core/util/WesalTones.kt`
itself was NOT deleted (outside the assigned file set) — it is now fully unreferenced;
safe to delete in a later cleanup.

## Not done / constraints
- `observeSessions` / `updatePresenceHeartbeat` / `revokeSession` live in
  UserRepositoryImpl.kt, which was outside this task's file set; §3.5 was therefore
  implemented at the consumption point (Settings) + at the session-doc source
  (AuthRepositoryImpl register/guard) as described above. True server-side token
  revocation still needs the §10.3 backend (unchanged from round 1).
- Static verification only (no Gradle/Android SDK in this VM): brace/paren balance 0/0
  on all six files, full diffs re-read, cross-references grepped (no stale references to
  the removed dialog/AccountSwitcherState; vault/notice references resolve). Compile
  confirmation is the GitHub Actions build, as in round 1.
