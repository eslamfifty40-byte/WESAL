# WESAL — Round-2 Review, Pass 1 (Domain A: auth / perf / startup / calls)

Date: 2026-11-27. Scope: all round-2 changes vs commit `86b4e5b` in the auth/perf/startup/calls
domain. Method: full `git diff 86b4e5b` read hunk-by-hunk with surrounding context, cross-reference
greps for every new symbol, brace-neutrality verified per diff, YAML/JSON parse checks.
Static review only — the GitHub Actions build remains the compile gate (no Gradle in this VM).

## Verdict: PASS — no defects found that require fixes. No files were modified by this review.

All hunt targets were specifically checked and cleared:

- **Credential vault (highest sensitivity): CLEAN.** `WesalCredentialVault`
  (settings/AccountSwitcher.kt) stores passwords ONLY inside `EncryptedSharedPreferences`
  (MasterKey AES256_GCM, AES256_SIV keys / AES256_GCM values, own file
  `wesal_saved_credentials`). If the encrypted store cannot be created, `prefs()` returns null
  and every save is a no-op — there is NO plaintext fallback anywhere (deliberately unlike the
  old hidden-chat vault pattern). Passwords are never logged (the only auth-path logging added
  is `Log.w(TAG, "post-auth side effect failed: ${e.message}")` — exception messages only).
  Save happens only after a successful auth and only when "حفظ الدخول" is ON; OFF removes the
  entry; `AuthRepositoryImpl.removeSavedAccount` also deletes the credential, covering all
  removal callers. `SessionRevokeNotice` (plain prefs) stores only a UI message string, no secrets.
- **Session guard false-positive sign-outs: SAFE.** Guard and `registerDeviceSession` watch/write
  the SAME stable doc id (`prefs.getOrCreateDeviceSessionId()`, install/ANDROID_ID-derived).
  Revocation requires: doc previously seen existing (`seenExisting`), `manualSignOutInProgress ==
  false`, and `auth.currentUser?.uid == uid`. `signOut()` sets the flag FIRST and stops the guard
  before its cleanup deletes the session doc, so a manual sign-out cannot be misread as a remote
  revocation. The guard listener attaches before the tail's `registerDeviceSession` creates the
  doc, and a not-yet-existing doc is a no-op (seenExisting stays false). Account switch is safe:
  sign-out sets the flag, the next sign-in's `launchPostAuthTail` resets it and restarts the guard
  for the new uid.
- **Update dialog logic: CORRECT on all edges** (MainActivity). Blocking =
  enabled ∧ current < latest ∧ (mandatory ∨ current < minSupported); soft = enabled ∧ ¬blocking ∧
  current < latest ∧ current ≥ minSupported; up-to-date (current ≥ latest) sees nothing; missing/
  failed config emits the disabled default (`observeAppUpdateConfig` fail-open) so nobody is ever
  blocked by a config error. Blocking mode truly cannot be dismissed (DialogProperties + no
  dismiss button + onDismissRequest gated). Message language fallback chain is sound.
- **Functions index.ts: CORRECT.** All 8 Firestore triggers (counted: 8 `onDocumentCreated/
  onDocumentUpdated`, 8 with the option) converted to the v2 options form
  `{ document, database: FIRESTORE_DATABASE_ID }`; handler bodies untouched. `db` now comes from
  `getFirestore(admin.app(), FIRESTORE_DATABASE_ID)` and no `admin.firestore()` (default DB)
  remains anywhere in `src/`. Named DB id `ai-studio-livo-cd975dac-35e6-4dbb-864e-829e3b638424`
  matches AppDiModule/firebase.json. package.json: firebase-functions ^6.1.1 (v2 `database`
  option supported), firebase-admin ^12.7.0 (`getFirestore(app, id)` supported), `build: tsc`
  script + tsconfig present for the firebase.json predeploy hook.
- **Workflow: VALID.** build-apk.yml parses as YAML; the TURN-check step passes secrets via env,
  never echoes their values, warns loudly when empty, and cannot fail the build.
- **firebase.json: VALID JSON**, firestore section (named DB) preserved, functions section added.

## Per-file results

### OK — no issues
- `data/repository/AuthRepositoryImpl.kt` — fast sign-in tail is genuinely fire-and-forget
  (app-scope SupervisorJob + per-effect timeouts, failures log-only); pre-auth reads bounded via
  `awaitBounded` and fail open inside the existing runCatching; `CancellationException` rethrown
  in all three sign-in paths, signOut, the tail runner and the guard loop (never swallowed);
  sign-up's verification/profile calls bounded at 5s; `awaitQueued`/`withTimeoutOrNull`/
  `withContext` imports all present; legacy-session pruning is conservative (legacy non-`dev_`
  id + same deviceName + >7 days stale + max 5 + never the current doc); config unification
  (`readGlobalCustomerDefaults` on `system_config/global_appearance`, 5s-bounded, fail-open)
  correctly replaces the dead `admin_settings` reader; diff is brace-neutral.
- `authentication/AuthViewModel.kt` — `@ApplicationContext` constructor param is Hilt-safe;
  `authCall` signature (`Result<T>` flattening) matches all new call sites; vault save/remove in
  `submitEmailAuth` uses in-scope `email`/`password`/`state` captured at submit; 45s→20s ceiling.
- `authentication/PhoneLoginScreen.kt` — remember-me row reuses the file's existing material3
  wildcard imports; saved-account tap fast-switches only when a credential exists, otherwise
  keeps the old prefill; `SessionRevokeNotice.consume` shown exactly once via
  `LaunchedEffect(Unit)`; diff is brace-neutral.
- `settings/AccountSwitcher.kt` — rewritten dialog is fully stateless (state hoisted to
  callers); every used symbol is imported; removed imports (LocalContext, FirebaseAuth,
  remember/mutableStateOf) have zero remaining usages; `AccountSwitcherState` has zero
  references left in the whole app (grep-verified); `SavedWesalAccount` fields and
  `WesalStrings`/`WesalColors` tokens all exist.
- `settings/SettingsScreen.kt` — dead WesalTones block fully removed (only a comment mentions
  it); `AccountSwitcherDialog` call site wires Google/fast-email/prefill branches correctly;
  `switchToSavedEmailAccount` returns false (→ prefill fallback) when no credential exists and
  runs under a 20s ceiling otherwise; sign-out ceiling 15s→8s; hidden-chats Settings unlock
  entry point removed per §8.2 with the password set/change/recovery UI kept;
  `prefs.secureVaultAvailable` fail-closed gate exists in UserPreferencesDataStore;
  sessions dedupe `.map` covered by the file's `kotlinx.coroutines.flow.*` import;
  `DeviceSession` fields (deviceName/isCurrent/lastActiveAt) verified.
- `MainActivity.kt` — `WesalLoadingScreen` composes only locals with safe defaults
  (`LocalWesalStrings` = staticCompositionLocalOf with Arabic default; `WesalColors` likewise,
  both also provided by WesalTheme above it), the existing `wesal_brand_logo` drawable, and no
  I/O; `BuildConfig.VERSION_CODE` resolves (same package); update dialog rendered above the
  NavHost as intended.
- `data/repository/CallRepositoryImpl.kt` — all five call-path listeners now log + report to
  `CallSignalingErrors` instead of silently returning; `addIceCandidate` result checked and
  logged; exactly one `companion object` (the new TAG) — no duplicate-declaration risk.
- `calls/WebRtcCallManager.kt` — explicit `JavaAudioDeviceModule` (hardware AEC/NS requested)
  passed via `setAudioDeviceModule` at the existing factory-init site (API matches the pinned
  stream-webrtc-android 1.2.2); `createPeerConnection` result null-checked with a visible
  `sessionError`; all previously empty SDP failure callbacks now log (fatal ones also set
  `sessionError`; ICE-restart failures deliberately log-only); `sessionError` reset in both
  `startSession` and `endSession`.
- `calls/CallActivity.kt` — `CallSignalingErrors.clear()` sits inside
  `LaunchedEffect(coreMediaGranted)` (runs once per call start, NOT during composition — no
  clear/report fight); callee offer wait bounded at 30s with ENDED written to release the
  caller before finishing; `sessionError` effect ends the call after 1.8s;
  `TurnNotConfiguredHint` shown from call start until CONNECTED in both layouts;
  `palette.warning` exists.
- `firebase/functions/src/index.ts` — see verdict above.
- `firebase.json` — see verdict above.
- `.github/workflows/build-apk.yml` — see verdict above.

## Fixes applied during this review
None — no defect meeting the fix bar was found in this domain.

## Remaining risks / notes (not defects in this diff)
1. **Session-guard registration race (tiny, double-guarded):** `sessionDocRegistration` is
   assigned inside the launched guard coroutine; a `stopSessionGuard()` landing in the narrow
   window before assignment could leak one listener. The leaked callback still checks the
   manual-sign-out flag and uid match before acting, so the practical risk is negligible;
   fixing it would mean restructuring the guard, which is beyond a review fix.
2. **Sessions-list dedupe groups by `deviceName`** (the only device key the model carries):
   two different physical phones with the identical model name collapse into one row in the
   Settings sessions list (display only — revocation still acts on the exact sessionId).
   Documented tradeoff from FIXLOG_R2_AUTH §4.
3. **Soft-update dismissal is `remember`, not `rememberSaveable`:** rotating/recreating the
   activity re-shows a soft (non-blocking) update prompt. Blocking prompts are unaffected.
   Consistent with the fixlog's "per-session dismiss" wording.
4. **firebase.json was rewritten minified** (single line). Valid and CLI-accepted; cosmetic only.
5. **Owner-side deployment still required** (unchanged from the fixlogs): `firebase deploy`
   from `WesalAndroid/` for the functions DB-binding fix to take effect, and the `WESAL_TURN_*`
   GitHub secrets must actually be set — the new CI step now makes an empty secret loud in
   every build log, and CallActivity shows the TURN hint from call start.
6. Compile confirmation remains the GitHub Actions build, as with all round-2 work.
