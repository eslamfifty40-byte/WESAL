# FIXLOG R6-A — Calls broken («حدثت مشكلة في الاتصال بالخادم…», no ring) + Messages sent twice

Date: 2026-11-27 · Scope: ITEM 1 (calls) and ITEM 2 (double-sent messages) only.
Verification: static only (no Android SDK on this machine) — brace/paren/bracket balance
checked on every edited file, all call sites cross-checked against the edited signatures.
No existing test was modified; one test file was added. Nothing staged or committed.
Other files visible in `git diff` belong to parallel R6 agents, not this fix.

Console context supplied by the parent: named DB last 24h = 40k reads / 41k writes /
rules evaluations 7.6k allows / **1.2k DENIES** / 282 errors; "AI SHARED QUOTA" model
with **no exhaustion indicator**. Neither defect below is attributable to quota — both
are fully explained by code, and Item 1 maps directly onto the rules-deny lead.

---

## ITEM 1 — CALLS BROKEN

### Root cause (one defect, three symptoms)

The incoming-calls **list query** is unprovable under the deployed `calls` read rule,
so Firestore rejects the whole listener with PERMISSION_DENIED — permanently, for
every signed-in user.

- Rule (repo `WesalAndroid/firestore.rules`, `match /calls/{callId}`, same in the
  deployed fallback variant): `allow read: if isSignedIn() && !isCurrentlyBanned() &&
  request.auth.uid in resource.data.participants;`
- Old query (`CallRepositoryImpl.observeIncomingCalls`, pre-fix):
  `whereEqualTo("calleeId", uid).whereIn("status", [CONNECTING, RINGING])`.
  Firestore evaluates LIST rules against the query's constraints: `calleeId == uid`
  does not prove `uid in participants`, so the listener is denied. (Contrast with the
  listeners that DO work in production: `observeChats` and `observeCallHistory` both
  constrain `participantIds`/`participants` with `whereArrayContains(..., uid)` —
  exactly the constraint the rules can prove — and single-doc reads like
  `observeCall` evaluate the rule concretely and pass.)
- The identical query existed in `notifications/WesalListenerService.kt`
  (`bindListeners`), where the error was silently swallowed
  (`if (err != null || snap == null) return@addSnapshotListener`).

How that one dead listener produces every reported symptom:

1. **«حدثت مشكلة في الاتصال بالخادم…» on outgoing calls.** That string is
   `CallSignalingErrors.SERVER_ERROR_MESSAGE` (`CallRepositoryImpl.kt:41`). It is
   emitted ONLY by `onListenerError(...)` (any call listener failure) and by
   CallActivity's incoming-offer timeout (`CallActivity.kt:279`). It is **not**
   emitted by `initiateCall` failing (that path shows «تعذر بدء المكالمة» instead).
   `CallSignalingErrors` is a process-wide sticky `StateFlow`, and
   `MainViewModel.incomingCall` (`MainViewModel.kt:68`, `WhileSubscribed(5000)`)
   collects the denied listener app-wide — so its PERMISSION_DENIED is posted into
   the global flow and `CallActivity`'s `LaunchedEffect(signalingError)` paints it
   over the outgoing call screen, even though the outgoing writes themselves succeed.
2. **No incoming ring.** In-app detection (`MainViewModel.incomingCall` →
   MainActivity → `IncomingCallActivity`) and background detection
   (`WesalListenerService`) both hung off the denied query, so
   `IncomingCallActivity` never launched. Its own ringtone code
   (`startRingingAndVibration`, user tone via `callRingtoneUri`, looping +
   vibration) is sound — it was simply never reached.
3. **No outgoing ringback.** `CallActivity` plays the ringback `ToneGenerator`
   only while `callStatusLabel == strings.ringingCall`, which is set only when the
   call doc shows `status == RINGING || calleeRingingAck` — which is written only by
   `acknowledgeIncomingRing()`, called only from `IncomingCallActivity.onCreate`.
   Dead listener → no ack → status stays CONNECTING → ringback gate never opens.

### Outgoing initiate path — traced and cleared

`CallActivity` (createOffer → `initiateCall`) → `CallRepositoryImpl.initiateCall`:
- `users/{callerUid}` get — single-doc read, fine.
- `calls/{callId}` `set(...)` with fields `callId, participants=[caller, callee],
  callerId, callerName, callerAvatarUrl, callerVerified, calleeId, calleeName,
  calleeAvatarUrl, calleeVerified, isVideo, status=CONNECTING, calleeRingingAck,
  ringingAt, offerSdp, answerSdp, iceRestartGeneration, iceRestartRequestedAt,
  deletedForUsers, startedAt, endedAt, durationSeconds` vs the create arm
  (`callerId == request.auth.uid && uid in participants && !isCurrentlyBanned()`):
  **match — the write is allowed.** `isCurrentlyBanned()` is the hardened
  positive-ban-only version (`.get(..., default)` + `is number` guards), so it does
  not error-deny for ordinary docs.
- `upsertChatCallLog` (call-log seed): writes `chats/dm_…/messages/call_{callId}`
  (create arm: `isChatParticipant(chatId)` via `get()` on the chat doc — path-known,
  provable — and `senderId == uid` ✓) and a merge `set` on the chat doc (update arm:
  participant ✓). It is additionally wrapped in its own `runCatching`, so even a
  failure there cannot fail `initiateCall`.
- ICE candidates: subcollection arm uses `get()` on the parent call doc ✓.
- Conclusion: **no rules arm is missing for the initiate/ring/answer writes, and no
  rules change is needed or staged.** The failure was never in the writes; it was
  the read-side listener above. (Side observation: the composite index for the old
  query shape exists only in `firestore.indexes.proposed.json`, and `firebase.json`
  has no `indexes` key at all, so it was never deployed — moot after this fix,
  because the new query needs only the automatic single-field array-contains index.)

### Fix

- `CallRepositoryImpl.observeIncomingCalls`: query is now
  `whereArrayContains("participants", uid)` (provable under the read rule); the
  callee/status/freshness/self-call conditions are applied client-side via the new
  pure predicate `isActionableIncomingCall(...)` (+ `INCOMING_CALL_WINDOW_MS`,
  same 90 s window as before). Mapping, `maxByOrNull(startedAt)` selection and the
  error reporting are unchanged.
- `WesalListenerService.bindListeners` + `handleCallsSnapshot`: same query change;
  `calleeId == uid` and `status ∈ {CONNECTING, RINGING}` are now filtered per-doc
  client-side; a listener error is now logged (`Log.e`) instead of silently
  swallowed, so a future rules/index problem is diagnosable.
- **No `firestore.rules` change.** ⚠️ FLAG for the coordinator: do NOT deploy the
  repo `firestore.rules` as part of this fix — this fix works against the currently
  deployed fallback rules as-is, and the repo file still carries unrelated staged
  arms (notably the `groupMemberAdditionsAllowed` hardening, which per R5 §D-5 must
  only go live AFTER the Cloud Functions exist).

### Resulting ring behaviour

Callee (foreground): `MainViewModel.incomingCall` now emits → `IncomingCallActivity`
launches → ringtone + vibration play and `acknowledgeIncomingRing` flips the doc to
RINGING. Callee (background): `WesalListenerService` now receives the snapshot →
full-screen-intent / audible-channel notification (existing R5 machinery, unchanged).
Caller: the ack flips the status → `CallActivity` shows «جارٍ الرنين…» and the
existing ringback `ToneGenerator` loop starts; it stops on CONNECT as before.

---

## ITEM 2 — MESSAGES SENT TWICE (one error copy + one delivered copy)

### What was ruled out (with evidence)

- **Double invocation:** `ChatDetailScreen` has exactly one text-send entry (the
  send FAB, `ChatDetailScreen.kt:1188`); there is no IME-action send. One tap =
  one `sendOrEditText` = one UUID.
- **Two server writes / two ids:** `ChatRepositoryImpl.sendTextMessage` performs a
  single atomic batch `set()` on `document(clientMessageId)`; the REST fallback
  (`FirestoreRest.commitTextMessage`) writes the **same fixed document id**. The
  ViewModel echo, the outbox entry (`PendingOutboxMessage`), the app-start flush
  (`WesalApplication.flushOutboxOnce`) and in-chat retry all reuse that one id, and
  sends are serialized by `OutboxSendGuard`. Server-side there is exactly one
  document per send.
- **Id mismatch in mapping:** the snapshot mapper uses `messageId = doc.id`
  (`ChatRepositoryImpl.kt`, `mapAndDecryptMessage`), which equals the client id.

### Actual mechanism

The duplicate is a **rendering/verdict defect**, in two cooperating parts:

1. **Unsound failure verdict in the send path (primary).** `sendTextMessage`
   bounds the SDK batch commit with `withTimeoutOrNull(15_000)`. A timeout does
   **not** cancel a Firestore SDK batch: with persistent cache enabled the mutation
   stays in the SDK's write queue and commits asynchronously. The old code then
   probed existence via REST (`FirestoreRest.documentExists` → true / false /
   **null = inconclusive**), and on `null` it *failed the send*
   (`check(alreadyLanded != null) { … }`). The ViewModel duly marked the optimistic
   echo `FAILED` and kept it in the persistent outbox — while the queued batch
   landed the message document moments later. Delivered copy + error copy of the
   same send. The identical pattern existed in `sendLocationMessage`.
   For media, the same shape existed without any timeout: `sendMediaMessage`
   writes the message document with `set(...).await()` and *then* the chat-summary
   with a separate `update(...).await()`; a failure of the second (transient
   network/rules hiccup) failed the whole flow, leaving the delivered message in
   the list **and** an error-state pending-upload bubble next to it.
2. **Echo dedupe consulted only the live window.** The `messages` combine in
   `ChatDetailViewModel` dropped a local echo only if its id appeared in the live
   listener window (`remoteIds`). A delivered copy known to the UI only through a
   fetched older page (`_olderMessages`) — e.g. while the snapshot listener was
   re-subscribing after an error (`_messagesRetryKey`), or at the page seam — did
   not suppress its FAILED echo, so both bubbles rendered together persistently
   (and the retained outbox entry re-seeded the echo on every chat open via
   `restoreOutboxForThisChat`).

### Fix

- `ChatRepositoryImpl.sendTextMessage` + `sendLocationMessage`: the existence
  probe is re-run once when inconclusive; if still inconclusive, the code now
  falls through to the REST commit exactly like the `false` case instead of
  failing the send. This cannot create a second document (REST `update` targets
  the same fixed doc id, full set); the worst case is the pre-existing one shared
  with the old `false` branch — a double unread-count increment if the queued SDK
  batch also lands. If the REST commit itself fails, the send honestly fails:
  exactly one FAILED echo with working retry (same id) remains.
- `ChatRepositoryImpl.sendMediaMessage`: the chat-summary `update` after the
  message document is written is now best-effort (`runCatching`); the send reports
  success once the message document is durable, so no error bubble can coexist
  with the delivered media message. (Trade-off, accepted: if the summary update
  fails, the chat-list preview/unread bump for that one message can lag until the
  next message in the chat refreshes it; the message itself is delivered.)
- `ChatDetailViewModel`: the list merge is extracted to the pure function
  `mergeChatMessages(remote, older, localEchoes)` (same ordering semantics,
  MINOR-7 stable sort preserved) and echoes/older pages are now deduped against
  the **union** of all server-side ids (live ∪ older). A genuinely failed send —
  its id exists in neither — still renders exactly one FAILED bubble with the
  existing retry/dismiss actions.

Preserved, as required: disappearing messages (expiry stamping/filtering
untouched), reply/forward/edit (unchanged paths), media sends (same flow, same
§1.4 stable-id/resumable-upload behaviour), the contact-request gate
(`getOrCreateDirectChat` untouched), and all round-5 message snapshot fields
(no field added, removed or renamed in any write).

---

## Files changed

| File | Change |
|---|---|
| `app/src/main/java/com/wesal/messenger/data/repository/CallRepositoryImpl.kt` | `observeIncomingCalls` query → `participants` array-contains + client-side filter; new pure `isActionableIncomingCall` + `INCOMING_CALL_WINDOW_MS` |
| `app/src/main/java/com/wesal/messenger/notifications/WesalListenerService.kt` | Same query fix for the background calls listener; per-doc callee/status filter; listener errors logged |
| `app/src/main/java/com/wesal/messenger/data/repository/ChatRepositoryImpl.kt` | Inconclusive-probe verdict fixed in `sendTextMessage` + `sendLocationMessage`; media chat-summary update made best-effort after the message doc lands |
| `app/src/main/java/com/wesal/messenger/chat/ChatDetailViewModel.kt` | Merge extracted to pure `mergeChatMessages`; echo dedupe against live ∪ older ids |
| `app/src/test/java/com/wesal/messenger/R6CallsMessagesTest.kt` | **NEW** — 9 JVM tests (see below) |

No changes to `firestore.rules` (deliberately — see the Item 1 flag), and none to
any file owned by the parallel R6 agents.

## Tests

New `R6CallsMessagesTest` (JUnit 4, same style as `ToneChannelsTest` /
`GlowStopsTest`; the tested helpers are `internal`, which the test source set can
see — the established pattern in this repo):
- Incoming-call predicate: fresh CONNECTING/RINGING addressed to me → actionable;
  outgoing call (I am caller) → not; self-call / blank caller → not; ENDED/ACTIVE
  → not; stale (> 90 s) → not; exactly at the window edge → actionable.
- Message merge: echo dropped when the delivered copy is in the live window;
  **echo dropped when the delivered copy is only in an older page (the R6
  regression)**; genuinely failed send keeps exactly one FAILED echo; older/live
  overlap renders once; output sorted by timestamp.

Existing tests: none modified. Gradle could not be run (no Android SDK in this
VM), so the suite is verified statically only — the coordinator's CI run should
confirm `R6CallsMessagesTest` along with the rest.

## Unfixed / open flags

1. **`CallSignalingErrors` is still a global singleton.** Any *future* call-listener
   error anywhere in the process can still paint the server-error message over an
   otherwise healthy `CallActivity`. The chronic error source is removed by this
   fix; properly scoping the flow per-call would mean touching
   `MainViewModel`/`CallActivity` contracts and was left out of this item's scope.
2. **Double unread increment (pre-existing, unchanged in kind):** when a timed-out
   SDK batch and the REST commit both land, `unreadCounts` increments twice for one
   message. It predates R6 (the old `alreadyLanded == false` branch had the same
   exposure); the message document itself is never duplicated. Fixing it properly
   needs a server-side idempotency marker/transaction and was not attempted here.
3. **282 rules ERRORS in the console** were not traced to these two items (the
   gated helpers use `.get(..., default)` guards); they remain a general
   observation for the rules owner, not a cause of either defect.
4. **Quota:** nothing in either trace is explained by Spark quota exhaustion, and
   the console shows no exhaustion indicator — both defects reproduce from code
   alone (a permanently denied listener; a timeout-based failure verdict). If the
   daily write quota *were* hit on a given day, sends would fail honestly through
   the same paths and surface as single FAILED bubbles with outbox retry, not as
   duplicates.
5. `CallRepositoryImpl.updateCallStatus` still swallows failures into
   `runCatching` without reporting (pre-existing, noted in R5 §D-8) — unchanged.
