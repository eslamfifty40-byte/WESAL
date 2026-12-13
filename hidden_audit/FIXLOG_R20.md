# FIXLOG R20 — owner r19 device verdict of 2026-11-28 16:21

Branch: `r20-fixes` (from main d94f329, release v1.0.0-r19 / versionCode 332).
Owner verdict context: voice calls + sound WORK; contacts order fixed.
Four items below. His device test remains the only verdict on every item.

---

## Item 1 — Messages are delayed in the app

**Investigation (send + receive paths read end to end).** The receive
path is a plain Firestore snapshot listener (real-time; no polling or
batching in front of it). The delay lives in the SEND path — three
concrete defects, all ours:

1. **Head-of-line blocking on one global mutex.** `ChatDetailViewModel`
   (fresh send + retry) and `WesalApplication` (app-start outbox
   replay) each wrapped the ENTIRE `sendTextMessage` call in
   `OutboxSendGuard.mutex.withLock { … }`. That call includes the
   batch commit's ACK window of up to **15 s**
   (`SEND_WRITE_TIMEOUT_MS`). On a degraded link, one send stalled in
   its ACK window blocked EVERY later send — any chat, plus the whole
   replay queue — for up to 15 s apiece, serially. A burst of messages
   therefore arrived in slow lockstep: «الرسالة بتتأخر».
2. **Two sequential server round trips before the commit was even
   enqueued, per send.** `sendTextMessage` first ran
   `isSelfClearlyBanned()` → `users/{uid}.get()` with the DEFAULT
   (server-first) source, then `chatRef.get().await()` the same way.
   Each waits for a full server round trip (far longer on a cold or
   stalled stream), and only then did the batch commit start.
   `sendMediaMessage` and `sendLocationMessage` paid the same toll.
   (A third read, `fetchUserCached`, is in-memory with a 20 s TTL and
   was not the problem.)
3. **The delivered-ack throttle DROPPED refs.**
   `markMessageRefsDeliveredBatched` returned early whenever the last
   run was < 5 s ago and discarded the refs it had been handed. The
   delivered tick (✓✓) for the last message(s) of a burst then waited
   for some unrelated future snapshot — or a chat reopen — which
   reads exactly like late delivery on the sender's side.

**Fixes (code terms — what wait was removed):**
- The two pre-send server round trips are now **cache-first**
  (`getDocCachedFirst` in ChatRepositoryImpl): `Source.CACHE` first,
  the identical server read as fallback on a miss. The documents are
  already in the local cache, kept fresh by the chat screen's live
  listeners. Existence guard, official-chat gate and the ban
  pre-check keep their exact semantics (the ban check remains a
  pre-check; enforcement is still the write + rules). Applied to
  text, media and location sends. **Removed wait: 2 × server RTT per
  send (unbounded on a stalled stream) → ~0 in the common case.**
- The `OutboxSendGuard` lock moved INSIDE `sendTextMessage` /
  `sendLocationMessage` and now covers ONLY the synchronous batch
  build + `commit()` invocation; the ACK await happens after the
  lock is released. Ordering is preserved by the Firestore SDK
  itself, which applies one client's mutation batches in commit()
  call order on its single write stream — so chat-summary and
  unread-increment updates still land in send order, for every
  caller (several callers — admin welcome, stories, forwards — never
  held the lock at all; they are covered now too). The caller-side
  wrappers in ChatDetailViewModel (×2) and WesalApplication (×1) are
  removed. **Removed wait: up to 15 s of serial head-of-line blocking
  per queued-behind send → 0; each send keeps only its own ACK
  window, and a slow write is still QUEUED (durable SDK queue +
  outbox), never failed.**
- Delivered acks now **accumulate** refs per chat and flush via a
  trailing run at the window edge (`flushPendingDelivered`), instead
  of dropping them. The 5 s coalescing (a scaling-pass quota
  measure) is unchanged — at most one flush per window still runs.
  **Removed wait: delivered tick from "whenever the next snapshot
  happens" → ≤ 5 s after arrival, guaranteed.**

**Honest remainder:** the commit itself still costs one server round
trip, and Firestore's free-tier stream latency on a bad link is not
ours to remove. What was ours — the two extra round trips, the 15 s
serial lock, and the dropped acks — is gone. The ReadReceiptBatcher
(10 s trailing sweep for READ ticks during an active conversation,
first flush immediate) is a deliberate quota trade from the scaling
pass and was left as-is; it affects blue ticks, not message arrival.

---

## Item 2 — Camera switch: rear→front still hangs (~4 presses)

**Root cause (proven from the shipped library's own source).** The
app called the capturer's UNTARGETED `switchCamera(handler)`
overload. In the exact build the app ships (stream-webrtc-android
1.2.2, sources jar inspected), `CameraCapturer.switchCamera` does
NOT choose the opposite-facing camera — it selects
`deviceNames[(indexOf(current) + 1) % deviceNames.size()]`: the NEXT
camera id in `CameraManager.getCameraIdList()` order. On the owner's
multi-camera device class (front + main rear + wide rear + tele/macro
rear ids) the cycle is: front → main rear (looks like a successful
flip ✓) → wide rear (still rear — "didn't switch") → tele rear
(still rear) → … → front only after ~4 presses. Every intermediate
step faithfully reports `isFrontCamera=false`, so the app state
stayed "rear", and slow auxiliary cameras added the stall. The r12
serialization and r18 watchdog were treating a symptom: the flight
machinery was fine, the DESTINATION was wrong. This also explains
why front→rear always "worked" (one step in the cycle) and only the
return hung.

**Fix:** the switch now computes its target explicitly and calls the
TARGETED overload `switchCamera(handler, cameraName)`:
- New pure `CameraSwitchTarget` (core/util/CameraSwitchLogic.kt):
  a switch targets the FIRST camera of the OPPOSITE facing — the same
  rule `createCameraCapturer` uses for the initial camera, which now
  also goes through `pickInitialCamera`. Auxiliary cameras are never
  visited; the toggle is symmetric by construction.
- `WebRtcCallManager` tracks `currentCameraName` (set at capturer
  creation and on every confirmed switch) and resolves the target
  from a fresh enumeration at press time; a device with no
  opposite-facing camera yields the existing Arabic failure message
  instead of a phantom flight.
- Untouched: the r12 state machine, the r18 two-stage watchdog
  (~12 s), background recovery, the spinner/disabled flip button.

**Tests:** `R20LogicTest` pins both directions on a 2-camera device,
front/main-rear/wide/tele behaviour on a 4-camera device (from ANY
rear id → front in ONE switch; from front → first rear), the
unknown-current-name fallback, and the no-opposite-facing null.

**Honest remainder:** only his device can confirm the real camera
HAL's switch latency; if a single targeted switch on his OPPO still
takes > ~12 s the r18 recovery remains the outcome — but the
multi-press cycle is eliminated by construction.

---

## Item 3 — Screen sharing in 1:1 video calls (new feature)

- **Button:** «مشاركة الشاشة» in the video-call control row
  (ScreenShare / StopScreenShare icons, active state while sharing).
  Flip and camera on/off are disabled while sharing.
- **Permission:** the system MediaProjection prompt via
  ActivityResultLauncher. BEFORE the prompt, CallForegroundService is
  re-started with the `mediaProjection` type (manifest now declares
  `camera|microphone|mediaProjection` +
  `FOREGROUND_SERVICE_MEDIA_PROJECTION`), satisfying Android 14's
  rule that such a service must be running before a projection is
  created. **Denial:** an Arabic toast («مشاركة الشاشة تحتاج إذنك
  أولاً»), the call continues on camera untouched — the manager is
  never called.
- **Mechanism:** `WebRtcCallManager.startScreenShare()` builds a
  `ScreenCapturerAndroid` feeding the SAME `localVideoSource` the
  camera feeds — the existing local video track (and the remote side)
  simply sees the screen; no renegotiation. The camera capturer is
  stopped, NOT disposed, and restarted by `stopScreenShare()`. A
  failed start resumes the camera and returns false (toast shown).
  If the user kills the projection from the system UI, the
  MediaProjection callback ends the share and returns to camera.
  Capture size = display size capped at 1920 long edge, even-floored,
  15 fps (pure `ScreenShareLogic`, unit-tested). The local preview
  shows the shared screen and is never mirrored while sharing.
  (An encoder content-hint for sharper text was considered and
  dropped: this WebRTC fork's `VideoTrack` exposes no such API —
  CI caught the reference; screen frames encode normally without it.)
- **Scope:** 1:1 calls only (the app's only call kind); one sharer
  (the local user) at a time; the remote side needs no changes — it
  already renders whatever the video track carries.
- **Teardown:** `endSession()` disposes the screen capturer without
  returning to camera.

**Honest remainder:** rotation mid-share keeps the capture geometry
chosen at share start (frames continue; the picture may letterbox
until the share is restarted) — only his device test can show
whether that matters in practice.

---

## Item 4 — Pressing Back must not end the call

**Before:** the entire session — WebRTC start, signaling listeners,
ICE-candidate routing, the setup/no-answer deadlines, the
media-failure watchdog — lived in CallActivity's `lifecycleScope`,
and `onDestroy()` unconditionally called `endSession()` +
`stopService(...)`. `BackHandler { hangupCall() }` stamped ENDED.
ANY exit from the screen ended the call.

**Now — new `CallSessionController` (@Singleton, process-scoped):**
- Owns the session end to end: session metadata (`CallSessionInfo`),
  `phase` (CONNECTING/RINGING/ANSWERED), `answeredAtMs`, the
  offer/answer flow, both signaling listeners (call doc + remote ICE
  candidates, with the ICE-restart generation machinery ported
  verbatim), the outgoing deadlines and the media-failure watchdog
  (all decisions still via the unchanged `CallTimeoutLogic` — the
  60 s ring contract is untouched), the session-error watcher, and
  the foreground-service start.
- `terminate()` is the ONLY teardown path (endSession + FGS stop +
  state clear), invoked by: `endCall()` (the explicit button — stamps
  ENDED with the answered duration), a terminal doc status
  (ENDED/REJECTED/MISSED observed), the deadlines, the watchdog, or a
  session error. Terminations are published as
  `CallTermination(generation, reason)` so an attached UI shows the
  same farewell labels with the same delays as before (rejected/
  missed 1.2 s, setup-failed 1.5 s, offer-timeout 1.8 s, media
  failure 2.2 s, session error 1.8 s, peer-ended/local hangup
  immediate) and then closes; with no UI attached, cleanup is silent
  and complete.
- **CallActivity is a view:** Back = `finish()` (detach only);
  `onDestroy` releases only UI resources (proximity lock, FLAG_SECURE).
  Opening the activity while a session is live ATTACHES to it (peer
  identity, phase, duration all resume from the controller — the
  minutes count derives from the controller's answered timestamp, so
  a re-attached UI shows the true elapsed time). Starting a second
  session is refused by the controller, so re-entry can never create
  a duplicate. The ringback tone stays a UI sound (stops when the UI
  detaches; the callee's phone keeps ringing via the listener
  service, and the media of an established call is unaffected).
- **Return path:** the CallForegroundService notification now has a
  content intent → `CallActivity.createRejoinIntent()`; a rejoin with
  no live session closes immediately instead of showing a ghost UI.
- **No zombies:** a SharedPreferences marker (`wesal_active_call`)
  records the live callId at start and is cleared at terminate.
  `WesalApplication.onCreate` calls `reconcileStaleMarker()`: a
  marker found by a fresh process can only belong to a call whose
  process died — it is reconciled with a best-effort ENDED stamp for
  the other side and cleared; no session is ever resurrected from it.
- Voice AND video calls both go through the controller (it is the
  only session path now). Audio keeps flowing while detached because
  the WebRTC session lives on the singleton manager, untouched by
  activity lifecycle; the proximity lock still applies whenever the
  UI is attached (acquired/released with the activity as before).

**Files:** `calls/CallSessionController.kt` (new),
`calls/CallActivity.kt` (rewritten as the view),
`calls/CallForegroundService.kt` (content intent + mediaProjection
type), `WesalApplication.kt` (marker reconciliation),
`AndroidManifest.xml` (mediaProjection FGS type + permission).

---

## Verification

- New JVM tests in `R20LogicTest.kt`: camera-switch target matrix
  (2- and 4-camera devices, both directions, fallbacks) +
  screen-share sizing (cap, proportional scale, even floor, invalid
  input). Existing R12/R18 camera-machine and timeout tests unchanged
  and still in force.
- Invariants: package name, Firebase project, google-services.json
  untouched; no paid dependency; ringing (60 s), the welcome-chat
  lock, and the r18/r19 work untouched. Stage 2 NOT activated.

**Publish record:** branch `r20-fixes` commits 2ca9136 + 06cb9b1
(the second drops `VideoTrack.setContentHint` — not exposed by the
shipped stream-webrtc fork; first branch CI run 46155359752 failed
on exactly that reference, nothing else). Branch CI run
**46155776533 SUCCESS** (verified directly; compile + unit tests +
APK all green). Fast-forward merged to main (06cb9b1). Main CI run
**46156702290 SUCCESS**, run number **236 → versionCode 336**.
Release **v1.0.0-r20** published with BOTH asset names (WESAL.apk +
WESAL-Messenger.apk), APK **61,983,805 bytes**, sha256
**83d37b1e3e5cad9c65d3e15703db57d3298c61ddee26564e4225b37bd99e8971**,
signing cert **d59680f8… MATCH** (791-byte DER cert parsed from the
v2 signing block). tinyurl verified live by direct download (size +
sha256 identical). Downloaded copies deleted. His device test is
the verdict, as always.
