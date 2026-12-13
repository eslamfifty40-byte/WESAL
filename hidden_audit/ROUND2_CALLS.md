# WESAL — Round 2 investigation: calls completely fail on device (build 86b4e5b)

Date: 2026-11-27. READ-ONLY code investigation (no app code changed).
Owner symptom: calls never connect — no video, no voice, and no audio on earpiece,
speaker, or Bluetooth headset.
Method: full read of WebRtcCallManager.kt (787 lines), CallRepositoryImpl.kt (555),
CallActivity.kt (680), CallForegroundService.kt, IncomingCallActivity.kt (grep),
firestore.rules, build.gradle.kts, .github/workflows/build-apk.yml, AndroidManifest.xml,
firebase/functions/src/index.ts, plus codebase-wide greps for audio/WebRTC APIs.

---

## 1. ICE servers & TURN injection

### CONFIRMED — ICE configuration (code)
- `WebRtcCallManager.buildIceServers()` — `calls/WebRtcCallManager.kt:118-151`:
  - Hardcoded STUN only: `stun:stun.l.google.com:19302` and `stun:stun1.l.google.com:19302` (lines 120-121).
  - TURN servers are built **only** from `BuildConfig.TURN_URL` (parsed by `parseTurnUrls`, line 123 + 779-786),
    with username/password from `BuildConfig.TURN_USERNAME` / `BuildConfig.TURN_CREDENTIAL` (lines 141-146).
    No TURN URL is hardcoded anywhere in the codebase (grep for `turn:`/`turns:` returns only this site).
- `RTCConfiguration` is created in `startSession()` — `WebRtcCallManager.kt:164-167`
  (UNIFIED_PLAN, GATHER_CONTINUALLY). No `iceTransportsType`, no bundle/rtcp-mux policy overrides.

### CONFIRMED — BuildConfig fields
- `WesalAndroid/app/build.gradle.kts:36-46`: `readTurnConfig()` reads Gradle property first,
  then environment variable, else `""`. Fields emitted: `TURN_URL`, `TURN_USERNAME`, `TURN_CREDENTIAL`
  from keys `WESAL_TURN_URL` / `WESAL_TURN_USERNAME` / `WESAL_TURN_CREDENTIAL`.
- `WesalAndroid/gradle.properties` contains **zero** `WESAL_TURN` entries (grep count 0) → any local
  (non-CI) build is STUN-only by construction.

### CONFIRMED — CI injection exists (two mechanisms)
`.github/workflows/build-apk.yml`:
- Lines 9-12 (top-level env):
  ```
  ORG_GRADLE_PROJECT_WESAL_TURN_URL: ${{ secrets.WESAL_TURN_URL }}
  ORG_GRADLE_PROJECT_WESAL_TURN_USERNAME: ${{ secrets.WESAL_TURN_USERNAME }}
  ORG_GRADLE_PROJECT_WESAL_TURN_CREDENTIAL: ${{ secrets.WESAL_TURN_CREDENTIAL }}
  ```
  (`ORG_GRADLE_PROJECT_*` env vars become Gradle project properties, which `readTurnConfig` checks first.)
- Lines 84-87, 94-97, 104-107: the same three secrets are also exported as plain env vars
  `WESAL_TURN_URL/USERNAME/CREDENTIAL` on the compile, unit-test, and assemble steps
  (the `System.getenv` fallback path).

### What happens if the secrets are empty/missing in the shipped APK
- Gradle does not fail: empty secret → empty string → `BuildConfig.TURN_URL == ""`.
- At runtime `buildIceServers()` logs a warning (`WebRtcCallManager.kt:128-137`) and the call
  proceeds **STUN-only**. Behind symmetric NAT / carrier-grade NAT (typical for Egyptian mobile
  carriers, and common on home routers with two NAT layers) STUN cannot produce a usable
  srflx candidate pair, ICE goes to FAILED, and **no media ever flows — on any audio route**.
- Whether the three secrets actually exist in the GitHub repo settings **cannot be verified
  from the code**; nothing in CI validates them (no step echoes/asserts non-empty TURN).
  This is the single largest unverified variable in the whole call path.

---

## 2. Signaling (Firestore)

### CONFIRMED — paths and shapes
- Collection names: `Constants.COLLECTION_CALLS = "calls"` (`core/util/Constants.kt:9`),
  `SUBCOLLECTION_CANDIDATES = "candidates"` (Constants.kt:18), `COLLECTION_SCHEDULED_CALLS = "scheduled_calls"` (Constants.kt:39).
- All call traffic goes through the **named** Firestore database
  `ai-studio-livo-cd975dac-35e6-4dbb-864e-829e3b638424` — `core/di/AppDiModule.kt:28`
  (`FirebaseFirestore.getInstance(app, "ai-studio-...")`). Auth/Storage use the default instances.
- Caller: `CallRepositoryImpl.initiateCall()` (lines 186-224) creates `calls/{uuid}` with
  participants, callerId/calleeId, `status=CONNECTING`, `offerSdp`, `answerSdp=""`,
  `iceRestartGeneration=0`. Offer is created **before** the doc exists (CallActivity.kt:200-235);
  local ICE candidates generated in the gap are buffered and flushed after the doc is created
  (CallActivity.kt:60, 216-228) — this part is correct.
- Callee: `observeIncomingCalls()` (CallRepositoryImpl.kt:87-131) queries
  `calleeId == uid AND status IN (CONNECTING, RINGING)`, 90 s freshness window.
  MainActivity launches IncomingCallActivity from this flow (MainActivity.kt:64-82).
  Accept → `acknowledgeIncomingRing()` (lines 226-245, CONNECTING→RINGING + ack) →
  CallActivity incoming path reads the doc once via `observeCall(...).firstOrNull { offerSdp.isNotBlank() }`
  (CallActivity.kt:251-268), sets remote offer, creates answer, `submitAnswer()` writes
  `answerSdp` + `status=ACTIVE` (CallRepositoryImpl.kt:247-257).
- ICE candidates: written with `add()` to `calls/{id}/candidates` (lines 330-356) and observed
  via snapshot listener filtered by `fromCaller` (lines 358-375); pre-remote-description
  candidates are buffered in WebRtcCallManager (lines 538-556). Logic is sound.
- ICE restart signaling (round 1) is implemented end-to-end: `submitRestartOffer` (259-282),
  `requestIceRestart` (284-301), generation tracking in CallActivity.listenToCallAndCandidates (538-601).

### CONFIRMED — rules paths match the code exactly
`WesalAndroid/firestore.rules:419-431`:
```
match /calls/{callId} {
  allow read:   ... request.auth.uid in resource.data.participants;
  allow create: ... callerId == request.auth.uid && uid in participants;
  allow update: ... uid in resource.data.participants;
  match /candidates/{candidateId} { allow read, create: ... participants ... }
}
```
Path names and field assumptions match the client exactly. A `match /calls` block also existed
in the previous commit (d25f3d2, line 392), so this is not new surface area.
**Caveat (deployment, not code):** these rules only protect/help if the WESAL ruleset is the
one actually deployed to the named database. Per the project record, owner-side deployment of
`WesalAndroid/firestore.rules` was still pending when 86b4e5b shipped. If the live ruleset on
the named DB differs (older/default), every signaling write below can be denied — see §5.

### CONFIRMED — signaling errors are swallowed (this hides every failure above)
- `addIceCandidate()` wraps the write in `runCatching { ... }` and **discards the result**
  (CallRepositoryImpl.kt:340-356). A PERMISSION_DENIED or offline failure is invisible.
- `observeCall()` ignores listener errors: `if (err != null) return@addSnapshotListener` (line 158).
- `observeRemoteIceCandidates()` ignores the error parameter entirely (`{ snap, _ -> }`, line ~363).
- `observeIncomingCalls()` same pattern (line ~95).
Net effect: if signaling is broken server-side, both phones sit on "connecting" forever with
zero diagnostics — exactly the owner's "nothing works, nothing says why" experience.

### CONFIRMED — push path for a killed/background callee is broken by database mismatch
- `WesalAndroid/firebase/functions/src/index.ts`: `onIncomingCallPush` is
  `onDocumentCreated("calls/{callId}", ...)` with **no `database` option** → in firebase-functions v2
  this trigger binds to the **(default)** Firestore database only. The app writes calls to the
  **named** database (AppDiModule.kt:28), so this function can never fire for real calls.
  (Same defect applies to `onNewMessagePush` on `chats/{chatId}/messages/{messageId}`.)
- `WesalAndroid/firebase.json` contains only a `firestore` section (named DB → firestore.rules);
  there is **no `functions` section**, so it is also unverified whether these functions are
  deployed at all. Consequence: a callee whose app is killed/backgrounded receives no call push;
  only the in-app Firestore listener (MainActivity) can ring, and only while the app process lives.

---

## 3. Audio routing — what exists vs what is missing

### CONFIRMED — routing layer EXISTS and is comparatively complete
All in `WebRtcCallManager.kt`:
- Audio focus: `requestCallAudioFocus()` (lines ~655-682) — AudioFocusRequest with
  USAGE_VOICE_COMMUNICATION / CONTENT_TYPE_SPEECH on API 26+, legacy request below.
- Mode: `audioManager.mode = MODE_IN_COMMUNICATION` in `setAudioRoute()` (line ~605);
  reset to MODE_NORMAL in `endSession()`.
- API 31+ routing: `availableCommunicationDevices` + `setCommunicationDevice()` for
  BLUETOOTH (BLE/SCO), WIRED_HEADSET, SPEAKER, EARPIECE, with `isSpeakerphoneOn` fallback
  (lines ~625-645).
- Pre-API 31 routing: `startBluetoothSco()`/`isBluetoothScoOn`, speakerphone toggles (lines ~648-670).
- Device monitoring: `AudioDeviceCallback` registration + SCO state BroadcastReceiver
  (lines ~395-470); auto-switch to Bluetooth/wired on plug, fall back on removal.
- Route state exposed to UI (`audioRoute`, `bluetoothAvailable`, `wiredHeadsetAvailable`) and a
  working cycle button in CallActivity (CallActivity.kt:498-511).
- Manifest is complete: RECORD_AUDIO, MODIFY_AUDIO_SETTINGS, BLUETOOTH_CONNECT,
  legacy BLUETOOTH/BLUETOOTH_ADMIN (maxSdk 30), FOREGROUND_SERVICE_MICROPHONE/CAMERA
  (AndroidManifest.xml); CallForegroundService declares `foregroundServiceType="camera|microphone"`
  and starts with matching typed flags (CallForegroundService.kt:26-38).
- Initial route selection in `startSession()` (lines ~283-291): Bluetooth → wired → speaker (video) → earpiece.

### CONFIRMED — what is MISSING
- **No AudioDeviceModule configuration anywhere.** Codebase-wide grep for
  `AudioDeviceModule|JavaAudioDeviceModule|setAudioDeviceModule` returns nothing.
  `ensureFactory()` (WebRtcCallManager.kt:105-116) builds the factory with only video
  encoder/decoder factories, so the library default ADM (io.getstream:stream-webrtc-android 1.2.2,
  `gradle/libs.versions.toml:22,97`) is used implicitly. The default ADM generally plays audio,
  but the app has no control over its sample rate / hardware AEC-NS flags, and no logging from it.
  This is a quality/robustness gap, **not** by itself an explanation for total silence.
- No `setMicrophoneMute`/ADM-level volume or playout-device verification, and no stats
  (getStats) anywhere — there is no in-app way to tell "ICE connected but ADM silent"
  apart from "ICE never connected".
- `setMicEnabled()` also flips the **global** `AudioManager.isMicrophoneMute` (line ~561),
  which can mute the mic system-wide if state ever desyncs from `endSession()`'s reset.

### Plain statement
Earpiece/speaker/Bluetooth routing code is present and plausibly correct. If ICE never
connects, **all three routes are silent simultaneously** — the owner's report ("no audio on
earpiece, speaker, or Bluetooth") is the expected signature of a media-path (ICE/signaling)
failure, not of three independent routing bugs.

---

## 4. End-to-end flow — silent-failure points

1. **Permissions**: CallActivity requests RECORD_AUDIO (+CAMERA, +BLUETOOTH_CONNECT) and gates
   the whole session on `coreMediaGranted` (CallActivity.kt:94-113, 166-167). If denied, a clear
   UI is shown — not silent. OK.
2. **PeerConnection creation can silently no-op**: `startSession()` does
   `val factory = peerConnectionFactory ?: return` (WebRtcCallManager.kt:156) and
   `factory.createPeerConnection(...)` result is used without a null check (line 169).
   If it returned null, `createOffer` is `peerConnection?.createOffer(...)` (line ~490) —
   the callback never fires, `initiateCall` is never called, and the caller UI sits on
   "جاري الاتصال..." until the 45 s no-answer timer kills it (CallActivity.kt:313-327).
   No log line distinguishes this.
3. **Offer/answer errors are empty callbacks**: `createOffer`'s `onCreateFailure` is an empty
   body (WebRtcCallManager.kt:~499); `setRemoteOfferAndCreateAnswer`'s failure callbacks are
   likewise empty (lines ~515-530). SDP failures are undiagnosable from the field.
4. **Callee wait can hang forever**: `observeCall(initialCallId).filter { offerSdp.isNotBlank() }.firstOrNull()`
   (CallActivity.kt:251-254) never returns if the call doc/offer never becomes readable
   (rules denial, wrong DB, caller write failed) — no timeout, no error state.
5. **Incoming ring depends on the callee app being alive** (see §2): MainActivity's
   LaunchedEffect is the only reliable ring path; the FCM path is DB-mismatched.
   IncomingCallActivity itself is correctly wired (ack at line 81, reject at 141,
   answer → CallActivity at 164-165).
6. **Foreground service**: started only after permissions granted (CallActivity.kt:169-176),
   typed correctly — not a failure point for the reported symptom.
7. **Camera/EglBase**: `eglBase` is a singleton on the manager (line 47); renderers init from it
   in CallActivity (lines ~354, ~419). Capturer creation falls back front→back and tolerates
   null (lines ~283-300, 745-751) — a camera failure degrades video but cannot kill audio.
8. **45-second caller timeout** (CallActivity.kt:313-327): any of the above stalls presents to
   the owner as "call never connects, then drops" — consistent with the report.

---

## 5. `turnConfigured` visibility

- Exposed as `WebRtcCallManager.turnConfigured: StateFlow<Boolean>` (lines 70-71), set in
  `buildIceServers()` (line 128).
- Surfaced to the user **only reactively**: CallActivity collects it (line 122) and uses it in
  exactly one place (lines 286-306) — after ICE reaches FAILED, the status label becomes
  "انقطع الاتصال — جاري إعادة المحاولة... (لا يوجد خادم TURN في هذه النسخة)".
  There is no settings/about/diagnostic screen showing TURN status before a call, and the
  owner cannot check it without placing a call and waiting for ICE to fail. The other signal
  is a Log.w under tag `WesalCalls` (line 130-137), invisible without adb.

---

## 6. Ranked root causes of TOTAL call failure

### #1 — TURN missing in the shipped APK (STUN-only media) — most probable for cross-network failure
Evidence: §1. TURN exists only if three GitHub secrets were set; gradle.properties is empty;
CI never validates them; the owner's own delivery notes flagged the TURN credentials as
screenshot-exposed and pending rotation/confirmation. On carrier NAT, STUN-only WebRTC fails
ICE essentially always → no audio/video on any route, both directions. Falsifiable in one
minute: the in-call label after ICE FAILED literally says whether TURN is in the build (§5),
or `adb logcat -s WesalCalls` shows "TURN is NOT configured for this build".

### #2 — Signaling denied/degraded server-side, hidden by swallowed errors
Evidence: §2. Repo rules match the code, but deployment of the WESAL ruleset to the named DB
was owner-pending at ship time; every signaling error path in CallRepositoryImpl discards
errors (candidates write, all three listeners). If `calls` writes/reads are denied on the live
DB, the offer/answer/candidates never exchange and ICE cannot connect **even on the same
Wi-Fi** — which #1 alone would not explain. Ranked #2 only because chats/users Firestore
traffic demonstrably works on the owner's device (his screenshots), so the DB is reachable;
whether the *calls* rules specifically are live is unverifiable from the repo.

### #3 — Callee never reached when app is backgrounded/killed (functions on wrong DB)
Evidence: §2 — `onIncomingCallPush` binds to the default DB, app uses the named DB;
firebase.json has no functions config. Explains "calls fail" whenever the callee's app
isn't in the foreground, independent of #1/#2. Does not explain failure with both apps open.

### #4 — Silent client stalls (null PeerConnection / empty SDP error callbacks / unbounded callee wait)
Evidence: §4 items 2-4. Real defects that convert any transient failure into a wordless
45-second hang, but no evidence they trigger on a healthy device — they are amplifiers,
not the primary cause.

### #5 — Audio-device-module / routing defect — unlikely as primary cause
Evidence: §3. Routing, focus, mode, SCO and communication-device code all exist; the only
gap is the implicit default ADM. A routing bug would typically break one route, not all
three plus video simultaneously. Revisit only after ICE is proven CONNECTED with no audio.

---

## 7. Concrete fix recommendations (for the parent agent / next round)

1. **Verify TURN before anything else**: check the three secrets exist in GitHub repo
   settings (rotate the screenshot-exposed credential first), then add a CI step that
   fails the build if `WESAL_TURN_URL` is empty, and print a non-secret confirmation
   (host only) into the build log. Owner-side one-minute check on device: place a call on
   mobile data, wait for failure, read the status label — it states if TURN is missing.
2. **Deploy the rules**: `firebase deploy --only firestore` from `WesalAndroid/`
   (firebase.json already maps the named DB to firestore.rules) and verify in the console
   that the named DB's ruleset contains `match /calls/{callId}` + `candidates`.
3. **Fix the functions DB binding**: pass the named database to the Firestore triggers
   (`onDocumentCreated({ document: "calls/{callId}", database: "ai-studio-..." }, ...)`,
   same for messages/stories triggers) and add a `functions` section to firebase.json;
   deploy and confirm `onIncomingCallPush` fires (function logs) on a test call.
4. **Stop swallowing signaling errors**: log + surface failures in `addIceCandidate`,
   `observeCall`, `observeRemoteIceCandidates`, `observeIncomingCalls` (at minimum
   `Log.e` with the Firestore error; ideally a call-screen error state). Add a timeout to
   the callee's `firstOrNull { offerSdp }` wait and to caller offer creation.
5. **Null-check and log the PeerConnection**: in `startSession`, log an error if
   `createPeerConnection` returns null; fill in the empty `onCreateFailure`/`onSetFailure`
   callbacks with logs.
6. **Make diagnostics visible**: show TURN configured yes/no + last ICE state on a small
   diagnostics line in Settings/About (the data already exists: `turnConfigured`,
   `iceConnectionState`), so the owner can report it without adb.
7. **Audio hardening (secondary)**: build the factory with an explicit
   `JavaAudioDeviceModule` (hardware AEC/NS enabled where available) and add a periodic
   `getStats` log during calls to prove media flow; drop the global
   `AudioManager.isMicrophoneMute` side effect in `setMicEnabled`.

## Hypotheses vs confirmed — summary
- CONFIRMED (code): STUN-only fallback design, CI injection mechanics, rules/code path match,
  named-DB usage everywhere in the client, functions bound to the default DB, swallowed
  signaling errors, complete audio-routing layer, absent ADM config, reactive-only
  `turnConfigured` surfacing, silent-stall points in CallActivity/WebRtcCallManager.
- HYPOTHESES (need owner/CI/Firebase-console evidence): whether the TURN secrets are actually
  set in GitHub; whether the WESAL ruleset is deployed to the named DB; whether the Cloud
  Functions are deployed at all; which of #1/#2 fired in the owner's specific test
  (was the test on mobile data or same Wi-Fi? was the callee app open?). Those four answers
  pin the root cause exactly.
