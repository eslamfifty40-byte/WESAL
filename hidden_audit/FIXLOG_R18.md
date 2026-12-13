# FIXLOG R18 — owner orders of 2026-11-28 12:22 + 12:28

Branch: `r18-fixes` (from main 87fddf1, release v1.0.0-r17 / versionCode 320).
Commits: 80e7859 (Task 1), b17b5f3 (Task 2), 5814913 (Tasks 5+6), b7b6396 (Task 3).
NOT merged to main, NO release published — per instructions. The owner's device
test remains the only verdict on every item below.

---

## Task 1 — Lock the official «WESAL Messenger» welcome chat

**Owner order:** regular users must not be able to send into the pinned official
welcome conversation; one-way/read-only for them. The separate «تواصل مع إدارة
WESAL» support chat must stay messageable. Admins (10001/10002) keep full access.

**What already existed on main (found by code reading, kept):** a UI lock in
ChatDetailScreen (composer swapped for a notice) and a repository gate —
`sendTextMessage` / `sendMediaMessage` / `sendLocationMessage` in
ChatRepositoryImpl all `require(verifyIsOwnerSuperAdmin(myUid))` for official
chats (flag OR `wesal_official_` id prefix). Welcome delivery never passes
through those send functions (batch writes), so locking sends cannot break it.

**Gaps found (the actual work):**
1. **Loading window:** the UI lock read only the chat-preview flag, which is
   false while the preview loads — the composer rendered (and was usable) on
   the first frames of every open. The repo gate stopped the write, but with a
   generic FAILED toast and a stuck FAILED echo.
2. **No ViewModel guard:** `ChatDetailViewModel` never checked the official
   flag. A blocked send created an optimistic echo + a persistent outbox entry,
   flipped to FAILED with generic copy, and outbox restore/retry kept replaying
   it on every open.
3. The media-draft overlay path (`MediaDraftPreviewScreen` onSend →
   `sendMediaDraft`) sat entirely before the lock computation.
4. The UI's admin test was super-admin identity only; the owner's definition
   is the numeric IDs in `Constants.ADMIN_NUMERIC_IDS`.

**Fix:**
- New pure `core/util/OfficialChatLockLogic.kt` (unit-tested): official =
  flag OR id prefix; admin = super-admin identity OR numericId ∈
  ADMIN_NUMERIC_IDS; notice text = the owner's wording
  «محادثة رسمية من فريق وِصال — لا يمكن الرد عليها» (+ EN).
- `ChatDetailScreen`: the lock is now computed from the chatId at the first
  frame (prefix-aware), before every send surface; the bottom bar branches on
  `officialSendLocked`; a `LaunchedEffect` drops any pending media draft the
  moment the lock is known, so the send preview can never open in this chat.
- `ChatDetailViewModel`: guards at the TOP of `sendOrEditText` (text + edit),
  the `enqueueUpload` funnel (media drafts, picked media, voice notes,
  upload retries) and `retryFailedMessage` — a blocked send creates NO echo
  and NO outbox entry, only the lock notice as a toast. `restoreOutboxForThisChat`
  waits (bounded, 3 s) for the admin identity before replaying in official
  chats so an admin's queued send is not misjudged at init.
- The support chat is provably untouched: it is a deterministic direct chat
  (`dm_<uidA>_<uidB>`, `isSupportChat=true`, `isOfficialWesalChat=false`,
  created by `openSupportChatByNumericId`) — it matches neither the flag nor
  the prefix, and a unit test pins exactly that id shape.

**Files:** `core/util/OfficialChatLockLogic.kt` (new),
`chat/ChatDetailScreen.kt`, `chat/ChatDetailViewModel.kt`,
`app/src/test/.../R18LogicTest.kt`.

**⚠️ RULES FOLLOW-UP FOR THE PARENT (flagged, NOT deployed):** client +
repository gates stop the shipped app, but full server-side enforcement needs
a Firestore rules arm. In `WesalAndroid/firestore.rules`,
`match /chats/{chatId}/messages/{messageId}` `allow create` currently permits
`(isChatParticipant(chatId) && request.resource.data.senderId == request.auth.uid)`;
the official chat's only participant is the user himself, so a MODIFIED client
can still post into his own official chat. Needed arm: deny message creates in
a chat whose doc has `isOfficialWesalChat == true` (or whose id matches
`wesal_official_.*`) unless `senderId` is `WESAL_SYSTEM`/`wesal_system` or
`isAdminOrMod()` — mirroring the existing system-writer arm. Deploy is a
console step for the parent/owner; nothing was deployed from this batch.

**Not fixed / unchanged:** `UserRepositoryImpl.observeIsSuperAdmin` fails OPEN
on listener error (only reachable after the caller's email/uid already matched
an admin identity, and the repository gate independently re-verifies) — noted,
not changed; out of this task's scope.

---

## Task 2 — «نشر حالة رسمية» moves from Settings into the admin panel ONLY

**Owner order:** remove the entry from Settings completely; the same entry,
same composer, same isOfficial flow, inside the admin panel. Relocation, not a
weakening — every existing gate stays.

**Fix:**
- `SettingsScreen`: the row AND the `onPublishOfficialStory` parameter are
  deleted (zero references remain anywhere). A comment marks the move.
- `AdminVerificationScreen`: new `AdminSection.OFFICIAL_STORY` (24,
  «نشر حالة رسمية», Campaign icon). Section visibility uses the announcements
  permission family (`canBroadcastAnnouncements`; full super admins see all).
  The section body offers the composer button ONLY when the signed-in
  numericId ∈ ADMIN_NUMERIC_IDS; anyone else sees the restriction note
  («نشر الحالات الرسمية مقصور على حسابات المالك (10001 / 10002)»).
- Hand-off: new `core/util/OfficialStoryRequestBus.kt` (one-shot counter,
  unit-tested). The panel bumps it and navigates home
  (`WesalNavHost.onNavigateHome` → Routes.HOME, popUpTo inclusive +
  launchSingleTop); `HomeScreen` consumes each request exactly once —
  switches to the Status tab and bumps the token `StoriesScreen` already
  used. A consumed request can never replay on a later Home recreation.
- **Publish path untouched:** `officialMode` in StoriesScreen can still be
  armed ONLY by that request token (verified by grep — every other use reads
  or resets it), `OfficialStoryLogic.canPublishOfficial` still gates the
  publish in StoriesViewModel, and `StoryRepositoryImpl` still stamps via
  `effectiveIsOfficial`. CameraHubScreen has no official path (verified).

**Files:** `core/util/OfficialStoryRequestBus.kt` (new),
`admin/AdminVerificationScreen.kt`, `settings/SettingsScreen.kt`,
`presentation/HomeScreen.kt`, `presentation/WesalNavHost.kt`,
`stories/StoriesScreen.kt` (comments), `core/util/OfficialStoryLogic.kt`
(comment), tests.

**Placement note:** the admin panel is a separate NavHost destination, so the
hand-off could not reuse the old in-Home callback; the bus is the minimal
bridge and carries no authority by itself.

---

## Task 3 — Video-call camera switching still freezes (owner's r17 verdict)

**Investigation (actual switch path read end to end):** `CallActivity` flip
button → `WebRtcCallManager.switchCamera()` → r12 `CameraSwitchStateMachine`
(one flight at a time, facing flips only on confirmed done) →
`capturer.switchCamera(handler)` → 5 s watchdog on the main handler →
`recoverCameraCapturer()` rebuild on timeout/error.

**Root cause (three compounding defects + one latent):**
1. **The 5 s watchdog is shorter than a slow-but-healthy camera2 session
   reconfiguration** on the owner's device class (OPPO/ColorOS, 720×1280@30).
   When it fired mid-switch: `onTimeout()` closed the flight →
   `recoverCameraCapturer()` DESTROYED the capturer that was mid-switch and
   rebuilt it on the OLD camera → the real switch's done callback arrived and
   was discarded as stale. User-visible: freeze → still on the same camera →
   press again → the same abort could repeat. This is why the r12
   serialization (which fixed tap-queue wedging) did not cure his symptom.
2. **Recovery ran synchronously on the main thread** (the watchdog posts to
   `mainHandler`): enumerator queries + capturer construction + stop/dispose —
   a visible UI freeze layered on top of the frozen preview, every recovery.
3. **Zero in-flight feedback:** the flip button looked identical while
   switching; refused taps were silent (Log.d only) — inviting the repeated
   pressing he reported.
4. **Latent:** `endSession()` never closed an open flight. The state machine
   lives on the singleton manager across calls, so a call ending mid-switch
   would make `tryBegin()` refuse the first switch of EVERY later call until
   an app restart.

**Fix:**
- `CameraSwitchStateMachine.onWatchdogTick()` (pure, unit-tested): first tick
  → EXTEND_ONCE (flight stays open, watchdog re-armed once); second tick →
  EXPIRED (caller closes via the unchanged `onTimeout()` and recovers).
  Allowance resets on every begin/resolution; the r12 contracts are untouched
  (R12LogicTest semantics preserved).
- Watchdog window 5 s → 6 s per stage: a healthy switch now gets ~12 s
  before any recovery; recovery still exists for a genuinely wedged capturer.
- `recoverCameraCapturer()` moved to a dedicated single-thread background
  executor, with the stale capturer detached synchronously at entry and a
  session-generation guard (source/helper identity captured at entry must
  still be live) so a queued recovery can never resurrect a capturer after
  the call ended or a new session began.
- `endSession()` force-closes any open flight + clears the switching state.
- New `WebRtcCallManager.isCameraSwitching` flow → CallActivity flip button
  shows a spinner, disables itself, and relabels «جاري التبديل» while a
  switch is in flight (`CallControlBtn` gained optional enabled/progress
  params; other call sites unchanged).

**Files:** `core/util/CameraSwitchLogic.kt`, `calls/WebRtcCallManager.kt`,
`calls/CallActivity.kt`, tests (4 new watchdog tests).

**What remains device-dependent (honest):** the camera HAL's actual switch
latency cannot be changed from the app. If a switch on his device genuinely
takes longer than ~12 s or the capturer truly wedges, the recovery path is
still the outcome — it is now later, off the main thread, and visibly
signposted, but only his device test can confirm the real-world latency.

---

## Task 4 — Static verification pass (no code changes)

**(a) 1:1 message send path — VERIFIED SOUND.** Persistent outbox written
BEFORE the network attempt with a stable client messageId (retries rewrite
the same doc — idempotent); `OutboxSendGuard` mutex serializes sends; the
repo batch (message + chat summary) commits atomically inside a 15 s ACK
window (`SEND_WRITE_TIMEOUT_MS`) — ACK → committed, throw → permanent
failure, window elapse → `MessageQueuedException` (queued ≠ failure: echo +
outbox stay, Arabic-only copy, raw exception text never shown);
`SendInFlightGuard` (20 s) suppresses identical re-submits while SENDING;
`mergeChatMessages` dedupes echoes against the union of live-window +
older-page server ids (the r6 double-copy fix); Stage-1 replay checks
`isOutboxMessageLanded` before re-sending; delivery acks batched (chunks of
400, ≤1 run/chat/5 s); media path uses the pending-upload id as the message
id (stable storage path), resumable Storage session with dead-session drop +
one fresh retry, and the message doc is awaited BEFORE the best-effort chat
summary (a summary failure never fails the send — r6 fix).

- **Finding (not fixed):** `sendMediaMessage`'s message-doc `set().await()`
  has no ACK-window timeout, unlike text. On a stalled gRPC stream the
  pending-upload bubble can spin indefinitely. Restructuring its completion
  semantics is not a small/clear fix — left as a finding for a future round.

**(b) Ringing path — VERIFIED SOUND.** `WesalListenerService` acks on FIRST
SIGHT of an actionable call (before foreground/settings checks) via
`CallRepositoryImpl.acknowledgeIncomingRing` (transaction, callee-only,
CONNECTING→RINGING only, stamps `calleeRingingAck`/`ringingAt`; idempotent
against IncomingCallActivity's ack). Ringback decision is the pure
`CallRingLogic.shouldPlayRingback` (outgoing only, from placement through
both honest states, hasConnected latch). No-FSI path: audible per-tone
channel + FLAG_INSISTENT (listener service and FCM service) +
`setTimeoutAfter(50_000)`; FSI path: silent channel + full-screen intent,
IncomingCallActivity plays the ringtone. Ended calls' notifications are
cancelled (seenCallIds diff). Listener query uses the rules-provable
`whereArrayContains("participants", uid)` + client-side callee/status
filter (the r6 PERMISSION_DENIED fix); 90 s ring freshness window.

- **Finding (not fixed):** the FSI-branch notification carries no
  `setTimeoutAfter` — it relies on the ended-call cancellation when the call
  doc leaves CONNECTING/RINGING, which does fire. Observation only.

**Failover Stage 2 was NOT started in this batch** (separate parent track,
authorized separately). Framed-avatar geometry was NOT touched.

---

## Task 5 — Contacts order: unregistered phone contacts FIRST

**Owner order (2026-11-28 12:28):** the «جهات اتصال الهاتف غير المسجلة»
section (890 contacts on his phone) sat at the BOTTOM of the contacts tab;
he had to scroll/search through everything to invite. It goes to the TOP,
before the registered-on-WESAL names.

**Fix:** in `NewChatContactsScreen` (contacts tab LazyColumn) the whole
unregistered section block — header with count + «دعوات مرسلة» + تحديد
toggle, the selection-controls row (تحديد الكل / إلغاء التحديد / selected
count), and the contact rows (checkbox in selection mode, avatar, name,
LTR-pinned number, «تمت دعوته ✓», per-contact WhatsApp invite button,
edit/delete icons) — moved VERBATIM to directly after the consent card.
New order: consent card → **unregistered phone contacts** → incoming
requests → «سجّلوا من خلالي» → registered on WESAL → global search results
(while searching) → sent requests → my-ID card → support card. No behavior
changed; only the order. Brace/paren balance verified after the move.

**Placement choice (as requested):** «سجّلوا من خلالي» was NOT moved up
with the invite section — it lists people who REGISTERED through the user,
so it stays grouped directly above the registered-on-WESAL section it
belongs with. Incoming requests stay above it (few, time-sensitive).

**Files:** `contacts/NewChatContactsScreen.kt`.

---

## Task 6 — Red «حدث خطأ غير متوقع — حاول مرة أخرى» during a name search

**Root cause (presentation defect, proven by code reading):** the contacts
screen has ONE screen-wide error field (`ContactsUiState.error`), rendered
as a red banner above every section. Typing in the search box runs
`ContactsViewModel.search()` → `UserRepositoryImpl.searchUsers()` (the
GLOBAL account search). ANY failure of that call was written into the
screen-wide field with `ErrorCopy.friendly(err)` and NO domain fallback —
so an unmapped failure collapses to the generic «حدث خطأ غير متوقع — حاول
مرة أخرى». Meanwhile the other branches — registered contacts, phone
contacts, referrals — are filtered ON-DEVICE from already-loaded state and
rendered normally underneath, and the my-ID/support cards always render:
exactly the owner's screenshot (red line on top, results below).

Inside `searchUsers` itself, every individual lookup is already
failure-isolated (cache-or-server helpers swallow errors to null) and the
function throws only when EVERY lookup failed — that all-or-nothing design
is deliberate (a failed search must not masquerade as "no results"). The
exact runtime exception on the owner's device at that moment is NOT
statically provable (no device logs; the screenshots were taken minutes
after the 10:00 quota reset during heavy re-sync) — the defect fixed here
is the one that IS proven: a branch-scoped failure presented as a
screen-wide failure, in the scariest copy the app owns.

**Fix:**
- `ContactsViewModel`: search failures now write to a dedicated
  `ContactsUiState.searchError` (screen-wide `error` untouched), and stale
  results from a previous query are cleared on failure so the branch
  honestly shows as empty.
- `NewChatContactsScreen`: the global-search section renders the failure
  ONLY inside itself — small, muted (`textSecondary`, bodySmall), never
  red, never a banner. When any on-device branch produced results, the
  global section stays completely silent (no header, no note). When
  nothing matched anywhere, the muted note carries the honest failure
  text (never a false «لم يتم العثور» verdict — the round-13 M1 doctrine,
  whose `SearchStateLogic` gate is preserved).

**Files:** `contacts/ContactsViewModel.kt`, `contacts/NewChatContactsScreen.kt`.

**Not changed:** the other `searchUsers` callers (CallHistoryScreen,
GroupsScreen) keep their existing error handling — out of this task's
scope; noted for a possible future consistency pass.

---

## Verification

- 4 commits on `r18-fixes`, staging ONLY `WesalAndroid/` paths
  (hidden_audit/ and preview_royal_frame_1536.png never staged).
- New JVM tests in `R18LogicTest.kt`: official-lock matrix (prefix/flag,
  admin numericIds 10001/10002, super-admin, support-chat id shape never
  locked), story-bus consume-once, 4 camera-watchdog tests.
- CI: GitHub Actions run **46135888193** for head b7b6396 — verified
  DIRECTLY with `gh run view`: status completed, conclusion **success**
  (Compile Debug Kotlin ✓, Run Debug Unit Tests ✓, Build Debug APK ✓,
  APK signing-certificate verification ✓).
- Invariants: package name, Firebase project, google-services.json
  untouched; no paid dependency; nothing removed except the Settings
  entry of Task 2 (the order itself).

## Follow-ups flagged for the parent

1. **Firestore rules arm for official chats** (Task 1) — precise text above;
   console deploy only, do NOT deploy the repo rules file wholesale.
2. Task 4 findings: media-send ACK-window timeout; FSI notification
   timeout — future-round candidates, deliberately untouched here.
3. Stage 2 failover remains a separate track — not started, not implied
   by anything in this batch.

---

## Task 7 — Ring-sustain fix (owner complaint 2026-11-28 12:49, on r17)

**Complaint:** an outgoing call sat at «جاري الاتصال» and disconnected
"right away" — it never sustained the ring. Required: WhatsApp-like
behaviour — the call keeps connecting/ringing (ringback playing) until
the callee answers, rejects, or a proper long no-answer timeout
expires; never an early drop.

**Audit of the outgoing lifecycle (CallActivity / CallRepositoryImpl /
WesalListenerService / IncomingCallActivity):**

- The ring ack path is sound: the listener service acks on first sight
  of the call doc (`acknowledgeIncomingRing`, CONNECTING → RINGING +
  `calleeRingingAck`), IncomingCallActivity acks again on open, and the
  caller flips «جاري الاتصال» → «يرن» on RINGING/ack. Ringback plays
  from placement via CallRingLogic. No change needed there.
- The callee side has no early local cut: IncomingCallActivity rings
  until the doc turns terminal; the listener's incoming-eligibility
  window is 90s. One mismatch: the no-FSI notification backstop was
  50s — shorter than the new caller window (below).

**Root causes (both caller side, both r13-era):**

1. **The no-answer deadline (45s total) was keyed ONLY on the WebRTC
   PeerConnection state.** It fired whenever media had not reached
   CONNECTED by 45s — including when the callee had already ANSWERED
   (doc ACTIVE) but ICE was still CHECKING, stamping MISSED over a
   live answered call. And because the 45s budget ran from placement,
   the callee's wake/ack latency (listener service seeing the doc,
   phone waking) ate into the ring itself: a slow-waking callee was
   cut just as — or before — its phone started ringing.
2. **The media-failure watchdog had no progress gate.** 25s of
   continuous ICE DISCONNECTED/FAILED ended the call with
   «تعذر إتمام الاتصال». During the setup/ring phase ICE can report
   DISCONNECTED/FAILED before the answer has landed (or while it is
   still travelling through the caller's snapshot listener), so a
   still-ringing call could be torn down at ~25s — the "يفصل على طول"
   the owner described.

**Fix (decisions extracted pure into `core/util/CallTimeoutLogic.kt`,
unit-tested in `R18CallTimeoutLogicTest.kt`):**

- `NO_ANSWER_TIMEOUT_MS` 45s → **60s** from placement; the deadline
  re-checks progress at fire time via `shouldEndForNoAnswer()` and can
  NEVER fire once the callee has answered (doc ACTIVE → `callAnswered`)
  or media has connected. «لم يتم الرد» + MISSED stamp happen only on
  a truly unanswered full window.
- The setup deadline (20s, doc must exist) now goes through
  `shouldEndSetup()`: it fires only on a total absence of progress
  (no doc AND not answered AND not connected). The `initiateCall`
  write bound uses the same constant.
- The media-failure watchdog is armed only for ESTABLISHED calls
  (`mediaFailureWatchdogArmed(hasConnected || answered)`; effect keyed
  on iceState + both latches). Its 25s grace is unchanged once armed.
- Callee backstop aligned: `INCOMING_CALL_RING_TIMEOUT_MS` in
  WesalListenerService is now `CallTimeoutLogic.NO_ANSWER_TIMEOUT_MS
  + 5s` = 65s, so the callee's ring is never cut before the caller's
  window ends (the caller's MISSED stamp remains the real terminator).
- Honest labels preserved: «جاري الاتصال» until the ack, then «يرن»,
  then «لم يتم الرد» only after the full 60s. The r18 camera-watchdog
  fix is untouched.

**Honest remainder:** if the callee's device never surfaces the call
at all (app killed + listener service dead + quota stall), the caller
now rings the full 60s and then reports «لم يتم الرد» instead of
dropping early — that is the requested behaviour; making a dead
callee's phone ring is not something the caller side can do. His
device test is the verdict, as always.

**Publish record (Task 7 delivery):** commit f0e2569 on r18-fixes,
CI run **46137241655 SUCCESS** (verified directly). Merged to main:
r18-fixes fast-forward + dedupe-accounts merge (d9ae97a; dedupe was
pushed dddd54e, CI 46136815463 SUCCESS, zero file overlap — included
per the rule). Main CI run **46137923995 SUCCESS**, run number 229 →
**versionCode 329**. Release **v1.0.0-r18** published with BOTH asset
names (WESAL.apk + WESAL-Messenger.apk), APK **61,963,761 bytes**,
sha256 **c946c6f94b54d0acc406ddaddcf575639a7585525d3d5b2223277408e10be4f6**,
signing cert **d59680f8… MATCH**. tinyurl verified live by direct
download (size + sha256 identical). Downloaded copies deleted.

---

## Hotfix r19 — contacts order revert (owner decision 2026-11-28 13:20)

**Problem (owner's first r18 device report, 13:15–13:19):** on r18 the
registered-on-WESAL contacts («جهات اتصالك المسجلة على WESAL» — his 4
people) no longer appeared on the contacts screen. Investigation
verdict: NOT a rendering/data bug — layout burial. The section exists,
is correctly gated and fed (top bar prints «4 على وصال»; one
deriveMatches pass produces both lists, and the unregistered list
showing proved the sync ran), but the Task 5 invite-first move placed
it below all ~890 unregistered rows inside the single LazyColumn
(~55,000dp of scrolling) — practically invisible. Direct side effect
of the order he requested at 12:28.

**Owner decision (13:20):** rejected the cap-at-30 and collapsible
remedies; ordered the plain revert — registered back ON TOP,
unregistered directly below.

**Change (branch fix-contacts-order, commit d94f329, file
NewChatContactsScreen.kt only):** the registered section block and
the unregistered section block were swapped by verbatim block move —
verified by a line-multiset diff: every code line is byte-identical,
only the two order-describing comments were updated. New order inside
the contacts tab's LazyColumn: consent card → registered
(«جهات اتصالك المسجلة على WESAL») → unregistered («جهات اتصال الهاتف
غير المسجلة», header + selection controls + rows) → incoming requests
→ «سجّلوا من خلالي» → global search → sent requests → ID/support
cards (all other sections keep their previous relative order). Gates,
keys, multi-select, select-all, per-contact WhatsApp invite and
edit/delete are untouched.

**Publish record:** branch CI run **46139549266 SUCCESS** (verified
directly). Fast-forward merged to main (d9ae97a → d94f329). Main CI
run **46140243297 SUCCESS**, run number 232 → **versionCode 332**.
Release **v1.0.0-r19** published with BOTH asset names (WESAL.apk +
WESAL-Messenger.apk), APK **61,963,317 bytes**, sha256
**f0718beb8fdaa8a848840411b4c1fb1dc52641cf14e82e7cde798a5b488f9498**,
signing cert **d59680f8… MATCH** (791-byte DER cert in the v2 block).
tinyurl verified live by direct download (size + sha256 identical).
Downloaded copies deleted. His device test is the verdict, as always.
