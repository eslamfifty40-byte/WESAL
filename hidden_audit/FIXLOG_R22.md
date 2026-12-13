# FIXLOG R22 — owner r21 device verdict of 2026-11-28 19:14

Branch: `r22-fixes` (from main 80de9e5, release v1.0.0-r21 / versionCode 339).
Owner verdict context: everything else in r21 tested fine (pinned camera
pair, background audio/ringback, stop-share from the notification). Two
items reported: (1) starting screen sharing produces a BLACK SCREEN;
(2) a new request — a WhatsApp-style floating mini call window
(picture-in-picture) for a background video call, draggable, tap to
return. His device test remains the only verdict on both items.

---

## Item 1 — Screen share shows a black screen

**Root cause (proven from the shipped library's own sources —
stream-webrtc-android 1.2.2 sources jar, downloaded and read for this
round).** The r20/r21 wiring initialized `ScreenCapturerAndroid`
against the CAMERA's `VideoSource` and the CAMERA's
`SurfaceTextureHelper`. Both are single-owner resources:

- **One listener slot.** `SurfaceTextureHelper` holds exactly one
  frame listener: `startListening()` *throws*
  `IllegalStateException("SurfaceTextureHelper listener has already
  been set")` when a listener (or pending listener) exists, and
  `stopListening()` unconditionally nulls the slot.
  `ScreenCapturerAndroid.startCapture()` registers itself via
  `surfaceTextureHelper.startListening(this)` and creates its virtual
  display on that helper's SurfaceTexture.
- **The parked camera severs the share.** `startScreenShare()` parked
  the camera with `videoCapturer.stopCapture()`.
  `CameraCapturer.stopCapture()` posts the session stop to the camera
  thread and returns immediately; `Camera2Session.stopInternal()`
  then runs *asynchronously* and calls
  `surfaceTextureHelper.stopListening()` — with no regard for who the
  current listener is. In the normal interleaving it lands **after**
  the screen capturer registered itself, so the screen capturer's
  frame delivery is severed moments after it started: the virtual
  display keeps rendering into a SurfaceTexture nobody drains,
  `onFrame()` is never invoked, the video source receives **zero
  frames**, and the encoder/renderer pipeline shows black — on the
  peer's side (nothing is sent) and in the local preview (nothing to
  render). The reverse interleaving (camera listener still set when
  the screen capturer starts) throws inside `startListening` and the
  share "fails to start" instead. Which black the owner saw — his
  preview or the peer's view — therefore does not matter: both are
  starved by the same mechanism, and the fix below feeds both.
- **One observer, one state.** The same source also received
  interleaved `onCapturerStarted/onCapturerStopped` from two
  capturers (the camera's `onCapturerStopped` fires synchronously
  inside `stopCapture()`), and the source had been created with
  `isScreencast=false`, so even surviving frames would have been
  adapted as camera frames. The screen capturer additionally reset
  the shared helper's texture size to the screen's dimensions under
  the camera capturer.

In short: two capturers can never share one source + one helper in
this library. The r20 design assumption ("the existing track simply
sees the screen") is not a mechanism the library supports.

**Fix — the library's supported mechanism, verified in the same
sources jar:**
- `PeerConnectionFactory.createVideoSource(boolean isScreencast)`,
  `createVideoTrack(String, VideoSource)`,
  `PeerConnection.addTrack(track, streamIds): RtpSender`, and
  `RtpSender.setTrack(@Nullable MediaStreamTrack, boolean
  takeOwnership)` all exist in 1.2.2 with exactly these signatures.
- The screen now gets a **dedicated pipeline**: a `VideoSource`
  created with `isScreencast=true`, its **own**
  `SurfaceTextureHelper` ("WesalScreenCaptureThread"), and its own
  `VideoTrack` ("WESAL_SCREEN"). `ScreenCapturerAndroid` initializes
  against that source's observer and that helper — nothing is shared
  with the camera.
- Sharing is a **track swap on the call's existing video sender**:
  the `RtpSender` returned by `addTrack` at session setup is kept
  (`localVideoSender`, with a `getSenders()` fallback lookup);
  `startScreenShare` builds the screen pipeline, starts the
  capturer, then calls `sender.setTrack(screenTrack, false)`. A
  same-kind (video→video) replacement needs no renegotiation — the
  m= section, SSRC and the peer's receiver track are unchanged; the
  peer simply starts receiving screen frames on the track it already
  renders. Only *after* the swap succeeds is the camera capturer
  parked — and its asynchronous stop now only touches the camera's
  own helper. A failure at any step disposes the screen pipeline and
  returns false with the call bit-for-bit untouched (the camera was
  never stopped), preserving the r20/r21 denial/failure behaviour.
- `stopScreenShare` swaps the sender back to the camera track
  **first** (the peer never passes through a trackless sender), then
  disposes capturer → track → source → helper and restarts the
  parked camera capturer, which is still initialized against the
  camera source/helper. The system-revoke path
  (`MediaProjection.Callback.onStop` → `stopScreenShare`) rides the
  same code; the r21 notification «إيقاف المشاركة» action calls the
  same function. `endSession` disposes the whole screen pipeline.
- The **local preview follows the sender**: `_localVideoTrackFlow`
  now publishes the screen track while sharing (used by the PiP
  window's fallback content), so the track the peer receives is the
  one any self-view renders; on stop it publishes the camera track
  again. Preview mirroring stays off while sharing (existing rule).
- **Owner clarification (19:24, while this round was in flight):**
  the black screen he saw is on HIS side — he has not tested with a
  peer yet. Two consequences, both handled:
  - The starved-source mechanism above blackened his side too (the
    preview rendered the same zero-frame track), and the rebuilt
    pipeline removes it.
  - But a self-view of the capture can never be the right local UI
    on the call screen itself: the call window is FLAG_SECURE, so
    inside the captured screen that window is black **by design** —
    a preview rendering the screen track while he looks at the call
    screen would show a black box and read as the same bug. (The
    owner himself suspected exactly this — his fuller account,
    19:24: he stays in the app, the preview is black. He is right
    about the mechanism; FLAG_SECURE is NOT weakened — it is his
    standing screenshot-protection rule, and WESAL's own window
    appearing black inside a capture is it working as intended.)
    So while sharing, the full call UI does NOT render the screen
    track in the preview slot at all. The remote video full-screen
    is untouched by share start/stop, and nothing in the share path
    can blacken the activity. (The PiP fallback self-view still
    uses the screen track — there the captured screen is the *rest*
    of his screen, which is real content.)
  - **Stop affordance (his explicit ask):** while sharing, a
    prominent red banner sits at the top of the call UI —
    «أنت تشارك شاشتك» with a tappable **«إيقاف المشاركة»** —
    WhatsApp-style and always reachable from inside the call. It is
    the third stop route, alongside the controls-row toggle (which
    also flips to «إيقاف المشاركة» while sharing) and the r21
    notification action; all three call the same
    `stopScreenShare()`.
- `FLAG_SECURE` note: CallActivity keeps FLAG_SECURE (the owner's
  screenshot-protection rule). Its consequence inside a share is
  per-window and expected: the call window *itself* renders black
  **inside the captured screen** (the peer sees the rest of the
  screen — other apps, home screen — normally), exactly like other
  secure windows. It cannot blacken anything else, and it is not
  the defect fixed above (which starved the track of frames
  entirely).

**What only his device can confirm:** that real screen frames now
reach the peer on his OPPO (the pipeline is correct by construction
and by the library's API contract; frame flow through ColorOS's
MediaProjection is a device behaviour), that his own call screen
stays alive with the «أنت تشارك شاشتك» state while sharing, and the
FLAG_SECURE nuance above when the peer watches while he is looking
at the call screen itself. His peer-side test is still to come —
the sender-swap mechanism is the part this round proves from the
library; his next round confirms it with a second device.

## Item 2 — Picture-in-picture mini call (WhatsApp-style)

**Design (native Android PiP, no overlay permissions, no custom
floating window):**
- Manifest: `CallActivity` gains
  `android:supportsPictureInPicture="true"` (and `layoutDirection`
  in configChanges, so PiP transitions never recreate the activity).
- Entry points, both gated by the pure `CallPipLogic.shouldEnterPip`
  (live session + video call + not already in PiP):
  - `onUserLeaveHint()` (Home / recents) → `tryEnterPip()`;
  - **Back** during a video call → `tryEnterPip()` first, falling
    back to the r20 detach (`finish()`) when PiP does not apply or
    the platform refuses. Voice calls keep exactly the r20
    behaviour (Back detaches; notification only).
  - Android 12+ gesture navigation: the params are kept fresh via
    `setPictureInPictureParams(...)` whenever a video session is
    live, with `setAutoEnterEnabled(true)`, so swipe-home minimizes
    straight into PiP without waiting for `onUserLeaveHint`.
- Parameters: aspect from the device display, reduced and clamped
  into the platform's legal [100/239, 239/100] range by the pure,
  tested `CallPipLogic.clampedAspect` (an out-of-range aspect makes
  the builder throw — a silent "PiP never appears"); one remote
  action — **end call** (material call-end icon, new
  `ic_pip_end_call` drawable) — broadcast to `CallActionReceiver
  .ACTION_END_CALL`, which calls `CallSessionController.endCall()`:
  the same single teardown path as the in-call end button. (The
  stop-share action stays on the ongoing-call notification, as
  shipped in r21.)
- Content: in PiP the composition renders **only** the video,
  full-bleed — the remote track, or, before the peer's picture
  arrives / while sharing with no peer picture yet, the outgoing
  track (which during a share *is* the shared screen, per item 1's
  preview-follows-sender rule). No controls, no name chip, no nested
  preview (the full-UI renderers and control row are not composed
  in PiP, so no track ever gets a second sink). The system window
  is draggable by the platform (including pulling it down), and
  tapping it expands back to the full call UI — both are platform
  behaviours of the PiP window itself.
- Interaction with the r20 detach design: PiP is a **mode of the
  same activity**, not a new owner of anything. The session still
  lives in `CallSessionController`; entering PiP keeps the share
  running (MediaProjection is independent of the activity window),
  leaving PiP restores the identical UI state (all state is
  flow-driven), closing the PiP window destroys the activity —
  which, per r20, only detaches — and a call that ends while in PiP
  finishes the activity through the existing termination path.
- One trap found and disarmed during implementation: launching the
  screen-share **consent prompt** also fires `onUserLeaveHint`
  (the system dialog takes the foreground) — without a guard, the
  call would minimize itself into PiP in the middle of the share
  request. `shareConsentInFlight` is set just before the prompt
  launches and cleared by its activity-level result (r21), and
  `tryEnterPip()` refuses while it is set.
- Fallbacks: PiP denied/unavailable (API < 26 impossible — minSdk
  is 26 — but OEM-disabled PiP or a platform refusal) →
  `tryEnterPip()` returns false inside `runCatching` and every
  entry point silently keeps the r20 detach + notification
  behaviour. No new permission is requested for PiP.

**Tests:** new `R22LogicTest` — aspect reduction (16:9, 9:16, 1:1,
tall-phone 9:20 left unchanged), clamping at both boundaries
(239:100 / 100:239, just-outside input), the zero/negative fallback
to the 9:16 default, and the full `shouldEnterPip` matrix. The
track-swap plumbing itself is Android/WebRTC-bound and not
JVM-testable; what only his device can confirm: PiP entry/exit on
ColorOS (its PiP support is OEM-gated), dragging behaviour, and the
share continuing visibly inside PiP.

## Invariants / regressions held

Package name, Firebase project, google-services.json untouched; no
paid dependency; only WesalAndroid/ paths staged. Untouched: the
r20 message-delay fixes, the r21 pinned camera pair (the untargeted
switch overload is still called nowhere), controller-owned audio +
ringback and the focus recovery, the «إيقاف المشاركة» notification
action, the 60 s ring contract, and the detach-on-Back behaviour
for voice calls. Stage 2 NOT activated.

## Verification

- New JVM tests in `R22LogicTest.kt` (PiP aspect + entry matrix
  above). Existing R12/R18/R20/R21 call tests unchanged and still in
  force.
- Invariants: package name, Firebase project, google-services.json
  untouched; no paid dependency; the r20/r21 items (message-delay
  fixes, pinned camera pair, controller-owned audio/ringback,
  stop-share notification action, 60 s ring contract) untouched.
  Stage 2 NOT activated.

**Publish record:** branch `r22-fixes` commits 3aa7b15 + 2c52eb6 +
1e90590 (the two follow-ups fold in the owner's 19:24 clarification
and fuller account). Branch CI runs 46170034266 / 46170345014 /
**46170442062** (final head) — all SUCCESS, verified directly.
Fast-forward merged to main (1e90590). Main CI run **46171345012
SUCCESS**, run number **244 → versionCode 344**. Release
**v1.0.0-r22** published with BOTH asset names (WESAL.apk +
WESAL-Messenger.apk), APK **61,997,679 bytes**, sha256
**b6f99b0b9664cf52aba7d169134334afcf339b32cd29725cbe9047a7c872f5de**,
signing cert **d59680f8… MATCH** (791-byte DER cert parsed from the
v2 signing block). tinyurl verified live by direct download (size +
sha256 identical). Downloaded copies deleted. His device test is
the verdict, as always.
