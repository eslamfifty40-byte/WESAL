# Scaling pass — quota reduction review (branch `ai-studio-r13-merge`, on top of r13 + AI Studio 9-file merge + CI fix 578d1e7)

Goal: cut Firestore reads/writes per user/day with ZERO visible behavior change.
Method note: all counts below are **code-level call-site accounting** (what the code
issues per event), not runtime measurements — no runtime numbers are claimed.

## BEFORE — hotspot audit (call sites as found)

### 1. Presence / heartbeat — THE dominant writer
- `MainViewModel.setAppForeground(true)` runs a loop calling
  `UserRepositoryImpl.updatePresenceHeartbeat(isOnline = true)` every
  `PRESENCE_HEARTBEAT_INTERVAL_MS` = **25 s** for as long as the app is foregrounded.
- Each `updatePresenceHeartbeat` call issues **2 document writes**:
  `users/{uid}` (set/merge) **and** `presence/{uid}` (set/merge).
  → **≈ 4.8 writes/min ≈ 288 writes/hour of foreground time, per user**, before any
  other feature writes anything. A handful of testers with the app open for hours
  lands exactly in the observed ~43k writes/day range.
- The `presence` collection is **write-only**: grepping the whole codebase shows
  writes in `WesalApplication` + `UserRepositoryImpl` and one delete in the
  account-delete path — **no read/listener anywhere**. Every one of those writes
  is pure waste.
- Duplicated transitions: `WesalApplication` (ProcessLifecycleOwner onStart/onStop)
  writes presence directly (users update + presence set = 2 writes) AND
  `MainActivity` onStart/onStop drives `MainViewModel.setAppForeground`, whose
  heartbeat loop writes immediately (2 more writes). Every foreground/background
  transition costs up to **4 writes**, 2 of them to the unread collection.
- `ChatDetailViewModel.updatePresenceActivity` (chat enter/exit) also routes
  through `updatePresenceHeartbeat` — a full 2-doc write per call, and its
  LaunchedEffect key (chatId + participant count) can re-fire it.
- Read side: `toWesalUser` computes effective online with
  `PRESENCE_ONLINE_TTL_MS` = 75 s; the admin screen repeats the same 75 s window
  in two places. Any heartbeat slower than ~75 s therefore REQUIRES a matching
  read-window change, or everyone flickers offline between heartbeats.

### 2. Typing indicators — per-keystroke writes
- `ChatDetailViewModel.onInputTextChanged` cancels/restarts a job on **every
  keystroke**; the job's first action is an unconditional
  `ChatRepositoryImpl.setTyping(chatId, …)` → 1 Firestore update of
  `typingUsers.{uid}` **per keystroke**, even when the value is already `true`.
  A 30-character message ≈ 30 writes + 1 clearing write.
- No Supabase Realtime option exists in this build: Supabase access is
  hand-rolled REST over `HttpURLConnection` (`SupabasePhoneClient` /
  `SupabaseAssistantClient`); there is **no websocket/Realtime dependency** in
  the build at all. Adding one for typing alone is out of scope for a
  zero-behavior-change pass → typing stays on Firestore, transition-gated.

### 3. Read receipts — full sweep per message-count change
- `ChatDetailScreen` calls `viewModel.markRead()` from
  `LaunchedEffect(messages.size)` — i.e. **every time the message count changes**
  while a chat is open — plus once from the ViewModel `init`.
- Each `markChatAsRead` issues: 1 chat-doc GET + **1 unconditional
  `unreadCounts.{uid} = 0` update (billed even when already 0)** + a paged
  `whereIn(status, [SENT, DELIVERED])` query + one batch update per unread
  message + a conditional `lastMessageStatus` update (condition checks only
  the sender, not whether the value is already READ).
- Related: `mapAndDecryptMessage` fires, per incoming SENT message it maps,
  an individual status update **plus an identical
  `chats/{id}.lastMessageStatus = DELIVERED` update per message** — N messages
  in one snapshot = N identical chat-doc writes. (`markIncomingMessagesDelivered`,
  the chats-list-side sweep, is already throttled to 1 run / 5 s / chat.)

### 4. Chats list — verified, no change needed
- `observeChats()` is a **single paged listener** (`participantIds`
  array-contains + `lastMessageTime` order, page size capped), with **Room
  cache-first emission** before the first remote snapshot. One collector
  (`ChatsListViewModel`). `ChatDetailViewModel` already shares ONE
  `observeAllChats()` StateFlow between its two consumers (fixed in an
  earlier round). Peer-profile fetches inside the snapshot handler are
  TTL-gated (20 s/user). Room upserts are local (unbilled). ✔ Leave alone.

### 5. Contacts sync — zero Firestore writes, but full re-lookup per resume
- Discovery is **read-only**: `findUsersByPhoneHashes` (chunked ×30:
  Supabase registry first — not Firestore-billed — then Firestore `whereIn`
  fallbacks) + chunked live listeners while the screen is resumed. Matches
  are derived on-device and cached in a local DataStore. There is **no
  per-contact Firestore write to make differential** — writes are already 0.
- The waste is repetition: `NewChatContactsScreen` triggers a **full sync on
  every ON_RESUME** (plus permission-grant and ViewModel init paths). The
  bulk-invite flow bounces the user between WESAL and WhatsApp per contact,
  so every return re-runs the whole hash lookup (all chunks, all fallbacks).

### 6. Story views — one write set per view, plus a redundant write on re-view
- `StoriesViewModel.markViewed` guards on the locally observed `viewerIds`,
  but `StoryRepositoryImpl.markStoryViewed` unconditionally ends with
  `storyRef.update("viewerIds", arrayUnion(uid))` — a **billed write even
  when the uid is already listed** (repeat views, stale local list), on top
  of the story GET + viewer-doc GET it already performed.

### 7. Call signaling — history docs must stay; ICE candidates never cleaned
- `calls/{callId}` documents **are** the call history (`observeCallHistory`
  reads the same collection; per-user hiding is `deletedForUsers`). Deleting
  them at call end would erase history — a visible behavior change. They stay.
- The genuine gap: the **`candidates` subcollection** (pure ICE signaling,
  one doc per candidate, read only during the live call) is **never deleted**,
  and the bulky `offerSdp`/`answerSdp` blobs stay in the history doc forever,
  inflating every history-listener payload.

### Not hotspots (checked, left alone)
- Admin soft/permanent delete paths stamp `isOnline=false` once per admin
  action. FCM token write: once per app start / token refresh.
  `WesalListenerService`: no periodic writes. Delivered-marking batch path:
  already throttled (5 s/chat).

## AFTER — what was implemented (commit c25ed0a on `ai-studio-r13-merge`)

### 1. Presence — gated at one choke point (`PresenceWriteGate`, new pure logic)
- `UserRepositoryImpl.updatePresenceHeartbeat` consults the gate before
  writing and records only landed writes. Transitions (online↔offline) and
  activity changes write immediately; steady-state heartbeats land at most
  once per **5 min** (the ViewModel's 25 s loop still ticks; the gate
  absorbs 11 of 12 ticks).
- The `presence/{uid}` write is **deleted** from both writers — the
  collection has no reader anywhere in the app (verified by grep). (The
  account-delete path still deletes a legacy doc if one exists.)
- `WesalApplication.updateUserPresence` consults and records into the
  same process-wide gate: a transition is now stamped by whichever writer
  runs first instead of both. To keep the two payloads equivalent, the
  repository's offline write now also stamps the activity clearing
  (`lastActivityType=NONE`, chat id "", count 0) that the Application
  path has always written — its only readers are admin-panel displays.
- Read side: `toWesalUser`'s effective-online check and the admin
  screen's two online computations now use
  `PresenceWriteGate.isWithinFreshnessWindow` (max of the historical
  75 s TTL and refresh+60 s = 360 s), so a foregrounded user no longer
  flickers offline between gated heartbeats.
- **After, per foreground hour: ≤ 12 users-doc writes** (was ≈ 288
  writes across 2 docs), plus one write per real transition/activity
  change.

### 2. Typing — transition-gated (`TypingSignalGate`, new pure logic)
- `ChatDetailViewModel` owns one gate per chat: `true` is written once
  when typing starts (plus a refresh at most every 10 s during
  continuous typing, so one lost write cannot mute a long message),
  `false` once when the text empties, the existing 2.5 s idle timer
  fires, the message is sent, or the chat is left (new: exit now clears
  a live signal instead of leaving it stuck, via a detached IO launch in
  `onCleared`). The send path's unconditional `setTyping(false)` is
  gated the same way.
- **After: a typed message costs 2 writes** (start + stop) regardless of
  length (was ≈ 1 per keystroke + 1).
- Supabase Realtime was **not** adopted: the build has no websocket /
  Realtime dependency at all (Supabase access is hand-rolled REST), and
  adding a dependency + presence-channel plumbing for typing alone is
  not a zero-behavior-change move. Documented here per the brief.

### 3. Read receipts — batched (`ReadReceiptBatcher`, new pure logic)
- `ChatDetailViewModel.markRead()` (called on chat open and on every
  message-count change): first request flushes immediately; requests
  inside a 10 s window coalesce into ONE trailing sweep; `onCleared`
  flushes anything pending. Init now routes through the same path.
- `ChatRepositoryImpl.markChatAsRead` no longer issues no-op writes:
  the `unreadCounts.{uid} = 0` update is skipped when the just-fetched
  snapshot already shows 0, and `lastMessageStatus = READ` is skipped
  when it already reads READ (previously only the sender was checked).
- `mapAndDecryptMessage`: the per-message `lastMessageStatus = DELIVERED`
  chat-doc stamp is throttled to one per 5 s per chat (the per-message
  status updates — the actual delivery ticks — are untouched).
- **After: an active conversation runs at most one full sweep per 10 s**
  (was one per message-count change), and a sweep with nothing unread
  issues **0 writes** (was ≥ 1).

### 4. Chats list — verified, deliberately unchanged
Single paged listener + Room cache-first emission + one collector;
chat-detail consumers already share one StateFlow. No edit made.

### 5. Contacts — fingerprint guard (`ContactsSyncGuard`, new pure logic)
- `ContactsViewModel.syncDeviceContacts` computes an order-independent
  fingerprint of the phone book's candidate hashes; a non-forced sync is
  skipped when the fingerprint equals the last **successful** sync's and
  that sync finished < 60 s ago. Failed syncs never record a fingerprint,
  so retries always run; account switches reset it; any phone-book
  mutation changes the fingerprint (save/delete paths re-read the book),
  so post-mutation syncs always run; the forced zero-registered recovery
  sync is exempt. Live listeners still keep the open screen current.
- **After: resume-bouncing (e.g. the WhatsApp invite round-trip) costs
  zero lookups inside the window** (was a full multi-chunk lookup per
  ON_RESUME). Writes were and remain 0.

### 6. Stories — repeat views are free
- `StoryRepositoryImpl.markStoryViewed` now checks the already-fetched
  story snapshot: if the uid is already in `viewerIds`, the arrayUnion
  write is skipped (viewer-doc creation path unchanged). First view of
  a story: unchanged cost, exactly one write set.
- Deliberately **not** moved to "accumulate and write on screen close":
  the owner's viewer list is a live signal during the story's life —
  deferring it would be a visible behaviour change and a process death
  before close would lose views outright. The actual defect (billed
  writes on REPEAT views) is eliminated instead.

### 7. Calls — signaling cleanup, history preserved
- `CallRepositoryImpl.updateCallStatus`: on a terminal status
  (ENDED/REJECTED/MISSED) the same update now also clears `offerSdp` /
  `answerSdp`, and afterwards the `candidates` subcollection is
  batch-deleted in pages of 400 (whichever side stamps the terminal
  status runs it; a second run finds nothing and writes nothing).
- The `calls/{callId}` document itself is **not** deleted — it is the
  call-history record (`observeCallHistory`, `deletedForUsers` hiding).
  Deleting it would erase user-visible history. Call setup, ring-ack,
  ringback, camera switching, and the merged WebRtcCallManager audio
  order are untouched.

## Files changed (13: 8 modified, 5 new)
- NEW `core/util/PresenceWriteGate.kt`, `core/util/TypingSignalGate.kt`,
  `core/util/ReadReceiptBatcher.kt`, `core/util/ContactsSyncGuard.kt`
- NEW `app/src/test/.../ScalingPassLogicTest.kt` — 18 tests pinning the
  four gates' contracts (suppression windows, transitions, coalescing,
  fingerprint rules).
- `data/repository/UserRepositoryImpl.kt` (gate + drop presence-doc
  write + offline activity clearing + freshness window)
- `WesalApplication.kt` (shared gate + drop presence-doc write)
- `admin/AdminVerificationScreen.kt` (freshness window ×2; the info line
  still displays the raw TTL constant, untouched)
- `chat/ChatDetailViewModel.kt` (typing gate, receipt batcher, exit flush)
- `data/repository/ChatRepositoryImpl.kt` (no-op receipt writes removed,
  mapper stamp throttle)
- `contacts/ContactsViewModel.kt` (sync fingerprint guard)
- `data/repository/StoryRepositoryImpl.kt` (repeat-view write removed)
- `data/repository/CallRepositoryImpl.kt` (terminal signaling cleanup)

## Invariants held
No changes to firestore.rules / storage.rules, Constants, package name,
or Firebase config (Constants is only *read* by the new gate). Framed-
avatar geometry untouched. ErrorCopy remains the only error surface —
no new user-facing strings at all. SubscriptionGrantLogic untouched.
Message send semantics (outbox, ACK window, idempotent ids) untouched.
Phone gate / Supabase contract untouched. No secrets. Only
`WesalAndroid/` was staged; hidden_audit/ and the preview PNG remain
untracked, as required.

## Accepted trade-offs (bounded, deliberate)
- After an UNCLEAN exit (crash / force-kill, where no offline stamp
  lands), a user can now appear "online" for up to ~6 minutes instead
  of ~75 s. Clean exits still go offline instantly. This is the direct,
  bounded cost of the mandated 5-minute heartbeat.
- The phone-gate registry recheck that rides own-doc emissions
  (MainViewModel) now ticks at heartbeat cadence (≤ 5 min) instead of
  ~25 s while an unverified account sits at the gate; the start-up
  registry check is unchanged, and verification on the same device
  stamps the doc directly, so the common path is unaffected.
- Receipt sweeps during an active conversation land at most 10 s apart
  instead of per message; opening a chat and leaving it still flush
  immediately.

## CI
- Commit `c25ed0a` on `ai-studio-r13-merge` (pushed).
- CI run **46055258185** — verified directly via
  `gh run view 46055258185 --json status,conclusion`:
  **status=completed, conclusion=success** (unit tests + debug APK job),
  run number 207. No fix-forward iterations were needed.
- Not merged to main; no release published (per brief — the parent
  agent merges and publishes the single combined release).
