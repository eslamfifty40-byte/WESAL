# FIXLOG R21 — owner r20 device verdict of 2026-11-28 17:21 / 17:22 / 17:25

Branch: `r21-fixes` (from main 06cb9b1, release v1.0.0-r20 / versionCode 336).
Owner verdict context: the background-call mechanism itself WORKS (call
stays alive, ongoing-call notification present — his screenshot). Three
defects reported: (1) screen sharing dumps him out of the call UI and he
cannot get back in, so he can neither confirm the share nor stop it;
(2) camera flip STILL walks the extra rear cameras instead of toggling
front↔THE rear; (3) CONFIRMED 17:25 — leaving the call screen kills the
audio COMPLETELY, in-call audio both ways AND the outgoing ringback.
His device test remains the only verdict on every item.

---

## Item 1 — Screen-share flow: out of the UI, no way back, no way to stop

**Investigation (the whole flow traced under the CallSessionController
design).** In r20 the flow was: CallActivity's share button restarted
CallForegroundService with the mediaProjection type, then launched the
system consent intent through a `rememberLauncherForActivityResult`
registered INSIDE the call UI's composition; the result callback —
living in that same composition — was the only path that ever called
`WebRtcCallManager.startScreenShare()`. And after the share, the
ongoing-call notification was a dead end for share control:

- The consent result's only owner was a Compose composition. When the
  owner's device took him out of the call screen around the share
  attempt («بيجيب لي الخلفية بس» — he lands on the home screen), the
  pending result had no reliable owner and `startScreenShare()` was
  never visibly reached; no state anywhere recorded that a share had
  even been requested.
- The notification carried NO share state and NO stop action:
  `CallForegroundService` built a static notification (content intent
  only), `EXTRA_MEDIA_PROJECTION` was sent once at REQUEST time by the
  activity (before consent — so a denial left the type set, and a
  grant changed nothing), and `CallActionReceiver` knew only
  ACTION_REJECT_CALL. A user outside the call UI had NO way to stop a
  live share.
- The rejoin intent used `FLAG_ACTIVITY_NEW_TASK |
  FLAG_ACTIVITY_REORDER_TO_FRONT` only, and CallActivity (singleTop)
  did not override `onNewIntent` — the weakest form of "bring the
  call screen back", with no guarantee the user lands on the call UI
  when the activity is no longer at the front of the task.

**Fixes:**
- The consent result is now handled by an ACTIVITY-LEVEL
  `registerForActivityResult` launcher in CallActivity (a class
  field, independent of the Compose tree). On grant it calls
  `startScreenShare()` exactly as before; denial/failure toasts are
  unchanged in wording. A small `LaunchedEffect(isScreenSharing)`
  mirrors a started share into the preview state (r20 behaviour).
- The Android-14 precondition (mediaProjection FGS running before
  the prompt) is now the controller's job:
  `CallSessionController.prepareScreenShare()` re-posts the call
  service with the mediaProjection type; the detachable UI no longer
  pokes the service itself.
- The controller OBSERVES `webRtcManager.isScreenSharing` for the
  whole session and re-posts the notification on every change: while
  sharing, the notification carries the mediaProjection type AND an
  «إيقاف المشاركة» action; when the share ends (from the UI, from
  the notification action, or from the system projection UI — all of
  them land on the manager's flow) it is re-posted without the
  action. The owner can always SEE a live share and STOP it.
- The notification action broadcasts
  `CallActionReceiver.ACTION_STOP_SCREEN_SHARE`; the receiver (Hilt)
  calls `webRtcManager.stopScreenShare()` — video returns to the
  camera, the call is never touched.
- Rejoin hardened: `createRejoinIntent` now uses `NEW_TASK |
  CLEAR_TOP | SINGLE_TOP`; an existing instance is brought to the
  very front (anything above it cleared, intent via the new
  `onNewIntent`, which closes the screen if a rejoin arrives after
  the session ended), a destroyed instance is created fresh on top.
  No duplicate session is possible (the controller refuses a second
  session; the activity attaches to the live one).
- Requirement-4 verification: the r20 revoke/failure paths were
  re-checked against the fixed flow — `MediaProjection.Callback
  .onStop()` → `stopScreenShare()` (camera resumes, count bump
  re-attaches the preview) and the failed-start path (capturer
  disposed, camera resumed, false returned → toast) both run off the
  manager's state, so the UI and (now) the notification reflect
  camera mode again. No change was needed there.

## Item 2 — Camera flip still cycles (owner: front ↔ THE rear only)

**Root cause (proven from the shipped code, not the device).** The
r20 fixlog says the switch "calls the TARGETED overload
`switchCamera(handler, cameraName)`". The shipped r20 code does NOT:
`WebRtcCallManager.switchCamera()` computed `targetName` via
`CameraSwitchTarget.pickSwitchTarget(...)` and then invoked
`capturer.switchCamera(handler)` — the UNTARGETED single-argument
overload (the only capturer switch call in the app; grep-verified).
So on the owner's multi-camera OPPO the capturer kept doing its
next-id cycle (main rear → wide rear → tele rear → front, ~4
presses), while `onCameraSwitchDone` stamped
`currentCameraName = targetName` — the INTENDED target the capturer
never went to — corrupting the tracked name that the next press's
selection keyed off (after press 2 the bookkeeping claimed "front"
while the capturer sat on the wide rear camera). The r20 unit tests
passed because they tested the pure selection function, which was
indeed correct — and never called by the capturer path with its
result. Two secondary weaknesses in the r20 design also mattered:
the target was re-derived per press from the (corruptible) tracked
name, and "first opposite-facing" depends on which camera the call
currently sits on, so different rear cameras could be selected on
different presses.

**Fix — the owner's rule, implemented literally (pin two cameras):**
- New pure logic in `CameraSwitchTarget`: `pinPair(cameras)` pins
  the pair ONCE — front = first front-facing entry; THE rear = first
  back-facing entry (the main/default rear: the same entry
  `pickInitialCamera` starts a rear capture on, and the one the
  owner's front→rear press always landed on and accepted).
  `toggleTarget(pair, currentlyFront)` is pure alternation;
  `nameForFacing(pair, front)` is the recovery rebuild target.
  Auxiliary rear lenses are never eligible to be pinned, so they can
  never be toggled to.
- `WebRtcCallManager` keeps `pinnedCameras`, (re)derived in
  `createCameraCapturer` from that call's enumeration — the rule is
  deterministic, so the initial creation and every watchdog recovery
  derive the SAME pair, and the capturer is created on the PINNED
  name for the requested facing. `switchCamera()` now calls the
  TARGETED overload `capturer.switchCamera(handler, targetName)`
  with the pinned opposite camera; if the pins are somehow missing
  they are re-derived from a fresh enumeration by the same rule, and
  a device with no pair gets the existing Arabic failure message.
  The untargeted overload is no longer called anywhere in the app
  (grep-verified). `endSession()` clears the pins. Untouched: the
  r12 state machine, the r18 two-stage watchdog (~12 s), background
  recovery, the spinner/disabled flip button.
- Tests: new `R21LogicTest` — pinning on the 4-camera device class
  (front + rearMain pinned; wide/tele excluded), a simulated
  10-press sequence alternating EXACTLY between the two pinned names
  (wide/tele never visited), the watchdog-recovery case (re-pin from
  the same enumeration → identical pair; rebuild lands on the pinned
  name for the current facing; alternation continues inside the
  pair), the 2-camera pair, and null pairs for single-facing/empty
  devices. The r20 `pickSwitchTarget` tests remain in force (the
  function is retained for the initial-camera rule).

**Honest remainder:** only his device can confirm the real camera
HAL honours the targeted switch in one press; but the multi-press
cycle is now impossible by construction — the capturer is commanded
to an exact camera name, and only two names exist in the call.

## Item 3 — Background audio: in-call audio AND ringback die with the UI

**Investigation (detach path audited line by line).** What leaving
CallActivity actually touched in r20:

- **Ringback — PROVEN, by design.** The outgoing ringback was a
  `ToneGenerator` inside a `LaunchedEffect` in CallActivity; the
  effect is cancelled when the activity is destroyed, and its
  finally stopped/released the generator. The r20 fixlog even
  documented this ("the ringback is a UI sound and stops with the
  UI"). The owner names it a defect: «صوت الرن حتى بيقطع خالص».
- **In-call audio — the unrecovered focus loss.** The WebRTC media
  objects themselves are clean (verified): factory, JavaAudioDevice
  Module and peer connection live on the @Singleton manager with the
  APPLICATION context; `endSession()` — the only place that abandons
  focus or resets the audio mode — is called ONLY from the
  controller's `terminate()`; `CallActivity.onDestroy` touches only
  FLAG_SECURE and the proximity wake lock; the renderers'
  DisposableEffect releases are video-only; WesalApplication's
  process-lifecycle observer writes presence only. BUT the call's
  audio focus was requested ONCE per session with an EMPTY
  focus-change listener, and `requestCallAudioFocus()` early-returned
  forever once a request existed (`if (audioFocusRequest != null)
  return`). So ANY focus loss during the call — another app, a media
  event, or the app's OWN voice-note player
  (`VoicePlayerManager` requests AUDIOFOCUS_GAIN_TRANSIENT on
  STREAM_MUSIC when a voice note plays, exactly what the owner does
  after stepping back into a chat) — was permanent for the rest of
  the call: no re-request, no mode re-assert, no route re-apply,
  while the session/RTP stayed alive. That is precisely his report:
  the call stays connected, the audio is completely dead both ways,
  and nothing brings it back until the call ends.
- **Foreground service — verified, plus one hardening.** The
  controller starts CallForegroundService for EVERY session (voice +
  video, incoming + outgoing) and it posts with the microphone type
  (camera added for video; mediaProjection added while sharing) —
  his own screenshot shows the notification live mid-call. It
  returned START_NOT_STICKY, though: a system kill under background
  pressure would have left the live call with no foreground service
  until the process itself was reclaimed.

**Fixes:**
- **Ringback moved into CallSessionController.** A session job
  combines phase + connection state + session and runs the SAME
  pure `CallRingLogic.shouldPlayRingback` decision (outgoing only,
  not after answer/connect — the hasConnected latch included); the
  cadence loop is the r12 addendum-A behaviour ported verbatim
  (failed startTone recreates the generator within the cycle).
  `collectLatest` cancels the loop the moment the decision flips;
  `terminate()` cancels it with the other session jobs. The UI's
  ToneGenerator effect is deleted — leaving the screen can no longer
  silence the ring, exactly like WhatsApp.
- **Real focus recovery in WebRtcCallManager.** The focus request
  now carries a real `OnAudioFocusChangeListener`: any LOSS /
  LOSS_TRANSIENT / LOSS_TRANSIENT_CAN_DUCK during a live session
  posts `ensureCallAudio()`, which force-re-requests focus (abandon
  + fresh request — a plain re-request over a lost request is a
  no-op), re-asserts MODE_IN_COMMUNICATION and re-applies the
  current audio route. `requestCallAudioFocus(force)` implements
  the abandon-first re-request; the granted state is tracked.
- **Foreground-return re-assert.** The controller registers one
  ProcessLifecycleOwner observer (it is a process-scoped singleton):
  when the process returns to the foreground with a session live it
  calls `webRtcManager.ensureCallAudio()`, so any background-period
  audio damage heals on return at the latest.
- **Service hardening.** CallForegroundService is START_STICKY and
  reuses its last start parameters on a null-intent restart, so a
  system kill restarts it with the same notification and types
  instead of stranding the call; the controller still stops it
  explicitly at terminate.

**Honest remainder:** ColorOS's own background freezer is a device
policy no code can repeal (the battery-exemption card in Settings
remains the owner's lever there); what was ours — a ringback owned
by a disposable UI and a call audio pipeline with no focus recovery
— is fixed. His device test is the verdict.

---

## Verification

- New JVM tests in `R21LogicTest.kt` (camera pinning matrix above).
  Existing R12/R18/R20 call tests unchanged and still in force.
- Invariants: package name, Firebase project, google-services.json
  untouched; no paid dependency; the r20 items (message-delay fixes,
  60 s ring contract, background-call session ownership, welcome-chat
  lock) untouched. Stage 2 NOT activated.

**Publish record:** branch `r21-fixes` commit 80de9e5. Branch CI run
**46160169819 SUCCESS** (verified directly; compile + unit tests +
APK all green). Fast-forward merged to main (80de9e5). Main CI run
**46160611285 SUCCESS**, run number **239 → versionCode 339**.
Release **v1.0.0-r21** published with BOTH asset names (WESAL.apk +
WESAL-Messenger.apk), APK **61,987,573 bytes**, sha256
**3d1f3ac0ba853ba934957a4b6c973ec2cefbdef2fbe5567616f3b55f67d0a778**,
signing cert **d59680f8… MATCH** (791-byte DER cert parsed from the
v2 signing block). tinyurl verified live by direct download (size +
sha256 identical). Downloaded copies deleted. His device test is
the verdict, as always.
