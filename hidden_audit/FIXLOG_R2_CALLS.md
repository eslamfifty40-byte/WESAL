# WESAL — Round-2 FIXLOG: Calls (signaling visibility, session stalls, ADM, functions DB, CI TURN warning)

Date: 2026-11-27. Basis: `hidden_audit/ROUND2_CALLS.md` + functions-DB finding in
`ROUND2_SPEC6_GAPS.md` (§§1.7/2.4/9.2). No Gradle available in this VM — static
correctness only; CI build is the compile check. No secrets added anywhere; TURN
remains sourced exclusively from BuildConfig (CI secrets / gradle properties).
Firebase project, package name, IDs and data model untouched.

## Files changed (6)

1. `WesalAndroid/app/src/main/java/com/wesal/messenger/data/repository/CallRepositoryImpl.kt`
2. `WesalAndroid/app/src/main/java/com/wesal/messenger/calls/WebRtcCallManager.kt`
3. `WesalAndroid/app/src/main/java/com/wesal/messenger/calls/CallActivity.kt`
4. `WesalAndroid/firebase/functions/src/index.ts`
5. `WesalAndroid/firebase.json`
6. `.github/workflows/build-apk.yml`

(`IncomingCallActivity.kt` needed no changes. The PeerConnectionFactory init site
turned out to be `WebRtcCallManager.ensureFactory()` itself — no Application/DI
file had to be touched.)

## Task 1 — Signaling errors are no longer swallowed

- New top-level `CallSignalingErrors` object in CallRepositoryImpl.kt: a
  `StateFlow<String?>` with the user-facing message
  `SERVER_ERROR_MESSAGE = "حدثت مشكلة في الاتصال بالخادم…"`, plus `report()` / `clear()`.
  (Exposed as a standalone object because the `CallRepository` interface lives
  outside the editable file set; CallActivity imports the object directly.)
- New private `onListenerError(where, err)` helper in the impl: `Log.e` (tag
  `WesalCalls`) + `CallSignalingErrors.report()`.
- Error callbacks wired into **all five** Firestore listeners in the call path,
  replacing the silent `if (err != null) return@addSnapshotListener` /
  `{ snap, _ -> }` patterns: `observeCallHistory`, `observeIncomingCalls`,
  `observeCall`, `observeRemoteIceCandidates`, `observeScheduledCalls`.
- `addIceCandidate()`: the `runCatching` result is now captured and
  `onFailure` logs call id + direction + exception (previously discarded).
- CallActivity collects `CallSignalingErrors.error` and shows it as the call
  status label while not CONNECTED (cleared at session start), instead of a
  wordless hang.

## Task 2 — Silent session stalls bounded / made visible

- New `WebRtcCallManager.sessionError: StateFlow<String?>`.
- `startSession()`: factory-unavailable now logs + sets `sessionError` and
  returns (was a bare `?: return`). The inline observer was extracted to a local
  `peerConnectionObserver` val so the `createPeerConnection(...)` result is
  null-checked: on null it logs, sets `sessionError`, and aborts the session.
  `sessionError` is reset at `startSession()` entry and in `endSession()`.
- SDP failure callbacks (all previously empty): `createOffer`
  onCreateFailure/onSetFailure and null-description success, and
  `setRemoteOfferAndCreateAnswer`'s setRemoteDescription onSetFailure +
  createAnswer onCreateFailure/onSetFailure/null-description now `Log.e` and set
  `sessionError`. `createRestartOffer`'s empty onSetFailure now logs (restart
  failures stay log-only — recoverable, must not kill a live call).
  `SimpleSdpObserver` failure overrides now log too (covers all
  setLocal/setRemoteDescription call sites that use it).
- CallActivity collects `sessionError`: shows the message, then ends the call
  after 1.8 s (`finishCallLocally()`).
- Callee offer wait in CallActivity is now bounded:
  `withTimeoutOrNull(30_000)` around
  `observeCall(...).filter { offerSdp.isNotBlank() }.firstOrNull()`. On timeout
  it shows `CallSignalingErrors.SERVER_ERROR_MESSAGE`, writes
  `updateCallStatus(ENDED)` so the caller is released, waits 1.8 s and finishes.

## Task 3 — Explicit audio device module

- `ensureFactory()` (WebRtcCallManager.kt, the existing factory-init site) now
  builds an explicit `org.webrtc.audio.JavaAudioDeviceModule` via
  `JavaAudioDeviceModule.builder(context)`
  `.setUseHardwareAcousticEchoCanceler(true)`
  `.setUseHardwareNoiseSuppressor(true)` and passes it via
  `PeerConnectionFactory.builder().setAudioDeviceModule(...)`.
  (API confirmed against the pinned library: io.getstream:stream-webrtc-android
  1.2.2, gradle/libs.versions.toml:22,97.)

## Task 4 — Cloud Functions bound to the named database

- Named database id used (confirmed from `core/di/AppDiModule.kt:28` and
  `firebase.json`): **`ai-studio-livo-cd975dac-35e6-4dbb-864e-829e3b638424`**.
- index.ts: added `const FIRESTORE_DATABASE_ID = "ai-studio-livo-…"`. **All 8**
  Firestore triggers converted from the string-path form to the v2 options form
  `{ document: "…", database: FIRESTORE_DATABASE_ID }`: `onNewMessagePush`,
  `onIncomingCallPush`, `onCallStateChanged` (onDocumentUpdated),
  `onNewStoryPush`, `onNewChannelPostPush`, `onSubscriptionRequestCreated`,
  `onReportCreated`, `onSupportTicketCreated`. Function handler logic otherwise
  unchanged.
- One necessary companion change, flagged explicitly: the handlers read/write
  through `const db = admin.firestore()`, which is the **(default)** database —
  with only the triggers rebound, handlers would fire but find no documents.
  `db` is now `getFirestore(admin.app(), FIRESTORE_DATABASE_ID)`
  (`firebase-admin/firestore` import added). This is part of the DB binding,
  not a logic change.
- `WesalAndroid/firebase.json`: added the missing `functions` section —
  `source: "firebase/functions"`, `codebase: "wesal"`, `runtime: "nodejs20"`
  (matches `engines.node` in functions/package.json), predeploy
  `npm --prefix "$RESOURCE_DIR" run build` (the package's existing `tsc` build
  script). Existing `firestore` section (named DB → firestore.rules) untouched.
- ⚠️ Deployment is still required for this to take effect: `firebase deploy
  --only functions` from `WesalAndroid/` (nothing in this change deploys
  anything by itself).

## Task 5 — CI TURN visibility (warning, never fails)

- New step "Check TURN configuration (warning only, never fails the build)" in
  build-apk.yml, placed after the Gradle-wrapper step and **before**
  Clean/Compile/Test/Assemble. It reads the three `WESAL_TURN_*` secrets via
  step env (values never echoed); when `WESAL_TURN_URL` is empty it emits a
  GitHub `::warning title=TURN is not configured::…` annotation plus a
  plain-language summary line in English and Arabic stating the build will be
  STUN-only and calls may fail on mobile data; otherwise it prints a one-line
  confirmation. No `exit 1` anywhere — the build proceeds either way.

## Task 6 — Pre-call TURN hint in CallActivity

- New private composable `TurnNotConfiguredHint(isEnglish)` and two call sites:
  under the status label in the audio-call centre column and in the video-call
  top overlay. Shown whenever `!turnConfigured && connState != CONNECTED` —
  i.e. from the moment the call starts, not only after ICE FAILED — and hidden
  once the call connects. Arabic text:
  "خدمة TURN غير مضبوطة — قد لا يعمل الصوت عبر بيانات الهاتف"
  (English variant: "TURN service is not configured — audio may not work over
  mobile data"), styled `labelSmall` in the theme's `warning` colour.
  The reactive post-FAILED status-label wording from round 1 is unchanged.

## Static verification performed

- Brace/paren/bracket balance = 0 on all three edited Kotlin files.
- `firebase.json` parses as valid JSON; `build-apk.yml` parses as valid YAML.
- Grep confirms: no remaining silent listener-error patterns in
  CallRepositoryImpl.kt (`onListenerError` = 1 definition + 5 call sites); no
  hardcoded TURN URL/credentials introduced anywhere.
- `git diff --stat`: exactly the 6 files above (+253/−40). No other files
  touched; nothing deleted.

## Not done / still owner-side (unchanged from ROUND2_CALLS §6–7)

- Whether the `WESAL_TURN_*` GitHub secrets are actually set — unverifiable
  from code; the new CI step now makes an empty secret loud in every build log.
- Deploying `WesalAndroid/firestore.rules`/`storage.rules` and the functions
  (`firebase deploy` from `WesalAndroid/`) to the named DB — required for the
  Task-4 fix and the rules to take effect.
- Real-device acceptance test (earpiece/speaker/Bluetooth, mobile-data call)
  remains the final proof; no Gradle/device available in this VM.
