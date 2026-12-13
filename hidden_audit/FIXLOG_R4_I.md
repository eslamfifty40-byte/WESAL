# FIXLOG — Round 4, Pass-1 review fixes (REVIEW_R4_PASS1: 1 BLOCKER, 4 MAJOR, 11 MINOR)

Base: HEAD `751ebfe`, all changes uncommitted in the working tree (nothing
committed or pushed by this pass). `firestore.rules` and `firebase/functions`
were NOT touched (Pass 2 territory, already cleared). No test was weakened or
deleted; one fixlog inaccuracy was corrected (MINOR-1).

Verification: string/comment-aware delimiter balance (nested block comments,
raw strings and `${}` templates handled) on **every** edited file — all
0/0/0 with correct nesting order, and zero delta against HEAD (HEAD was
balanced everywhere, my edits are delimiter-neutral). Not compiled locally
(no Java/Android SDK in this VM); CI remains the compile gate.

---

## B-1 (BLOCKER) — message `timestamp` read with typed `getTimestamp()` — FIXED

- **Where:** `data/repository/ChatRepositoryImpl.kt:963` (`mapAndDecryptMessage`).
- **Change:** the `getTimestamp(…, ESTIMATE)` read is replaced by raw-value
  coercion through the existing private `coerceEpochMillis` (same file, :522 —
  Number → toLong, Timestamp → toDate().time, Date → time, String →
  toLongOrNull), falling back to `clientTimestamp` (also coerced) and then to
  `System.currentTimeMillis()`:
  `coerceEpochMillis(doc.get("timestamp")) ?: coerceEpochMillis(doc.get("clientTimestamp")) ?: now`.
  Legacy Long docs, new serverTimestamp docs, and still-pending serverTimestamp
  writes (raw value reads null → clientTimestamp, which every new writer sets)
  all read correctly, and nothing in the snapshot mapping can throw on a
  type mismatch anymore.
- **Full audit of every other typed timestamp read in the message/chat read
  paths** (both directions — old Long docs and new serverTimestamp docs):
  - `ChatRepositoryImpl:1804` editMessage `getLong("timestamp")` — **was the
    M-2 instance, fixed** (below).
  - Chat doc `lastMessageTime` (`mapChatPreview`, getLong) — every writer
    (creation, text/media/location sends, REST fallbacks) writes a Long
    (`System.currentTimeMillis()` / `now`); never serverTimestamp. **Safe.**
  - Message `disappearingExpiresAt` (getLong :765) and
    `liveLocationExpiresAt` (getLong :867) — all writers write computed Longs
    (`now + duration`). **Safe.**
  - Message `mediaSizeBytes` / `mediaDurationMs` (getLong) — Long-only writers. **Safe.**
  - Broadcast lists `lastSentAt` / `createdAt` / `updatedAt` (getLong) — Long-only. **Safe.**
  - `UserRepositoryImpl` audit-log readers (`getLong("timestamp")` ×3) —
    verification/hidden/support audit docs; every writer stamps
    `System.currentTimeMillis()` / `now` Longs. **Safe** (and not message paths).
  - Support-ticket messages `createdAt` (getLong) — Long on both sides,
    separate model. **Safe.**
  - `toWesalUser.lastSeen` — already raw-coerced at HEAD. **Safe.**
  - Query-side (not reads): the live listener's `orderBy("timestamp")` +
    `limitToLast(60)` and `fetchOlderMessages`' Timestamp bound behave
    sanely over the mixed corpus because Firestore orders numbers before
    timestamps, so the newest page is selected correctly and legacy docs
    still match the `< Timestamp` bound. No change.
  - `mapAndDecryptMessage` is the ONLY DocumentSnapshot→WesalMessage mapper
    (call sites: the live listener and `fetchOlderMessages`); call-log
    messages written by `CallRepositoryImpl` carry a Long `timestamp` and no
    `clientTimestamp` — covered by the Number arm of the coercion.
- **Test note:** the review suggested a unit test mirroring BanStateParseTest.
  Not added, deliberately: `ChatRepositoryImpl.coerceEpochMillis` is
  logic-identical to `UserRepositoryImpl.coerceBanEpochMillis` (same five
  arms, verified side by side), which BanStateParseTest already covers
  exhaustively; the mapper itself is DocumentSnapshot-bound and not
  JVM-testable without Firestore mocks. The re-check should confirm the two
  coercion functions are still identical.

## M-2 — `editMessage` edit-window read — FIXED

- **Where:** `data/repository/ChatRepositoryImpl.kt:1918`.
- **Change:** `snap.getLong("timestamp") ?: 0L` → the same coercion as B-1
  (`timestamp` raw, then `clientTimestamp`, then 0L). Edits of
  serverTimestamp-written messages now compute the real 15-minute window;
  legacy messages behave exactly as before.

## M-1 — resumable-upload session bricked a pending message forever — FIXED

- **Where:** `data/repository/ChatRepositoryImpl.kt:1458-1497`
  (`sendMediaMessage`).
- **Change:** the upload result is now captured instead of `getOrThrow()`-ed
  immediately. If the attempt fails AND a stored session URI was resumed AND
  the send carries a client message id, the stored session is cleared and the
  upload is retried ONCE with a fresh session (`resumeSessionUri = null`)
  before the failure surfaces. A still-valid session never reaches the retry
  branch (the resumed upload succeeds); a session persisted by a failed
  first-ever attempt stays stored for the next retry, and if it turns out
  dead, that retry's own M-1 branch clears it — no state can brick a message
  permanently. Progress/session callbacks were hoisted into named lambdas so
  both attempts report identically. Success still clears the session exactly
  as before.

## M-3 — pagination truncated the forward picker, camera targets, profile lookups and gallery — FIXED

Repository (`domain/repository/WesalRepositories.kt`, `data/repository/ChatRepositoryImpl.kt`):

- `observeChats()` body refactored into a shared private
  `chatsFlow(uid, limit, paged)` (:201). The paged form is byte-for-byte the
  old behaviour (limit + shared list state). New
  **`observeAllChats()`** (:189) runs the same listener with no limit and
  does NOT drive the shared list sync state / has-more flag.
- New **`fetchChatMessagesForGallery(chatId, maxMessages = 2000)`** (:798):
  one-shot full-history walk using **document-snapshot cursors**
  (`startAfter(lastDoc)`) — type-exact, so the Long/Timestamp mix in
  `timestamp` cannot break paging the way a value bound could — decrypting
  via the same `mapAndDecryptMessage` + `loadPeerPubKeyCache` as the live
  path, 200 docs per page, ascending order returned.

Consumers rewired (each keeps its existing shape otherwise):

- `chat/ChatDetailViewModel.kt:138` — `sharedChats` (feeds both
  `chatPreview` and `allChatsForForward`) now collects `observeAllChats()`.
- `media/CameraHubScreen.kt:72` — share-target picker now collects
  `observeAllChats()`.
- `profile/UserProfileDetailScreen.kt:117/121` — `directChat` and
  `mutualGroups` now collect `observeAllChats()`.
- `profile/UserProfileDetailScreen.kt:125-145` — `sharedMessages` merges the
  live newest-60 page with `fetchChatMessagesForGallery` (deduped by
  messageId, sorted by timestamp), restoring the full shared-media/links/
  docs gallery.
- The main chats list keeps the paged `observeChats()` untouched.

## M-4 — sessions-dialog Retry could not recover — FIXED

- **Where:** `settings/SettingsScreen.kt` (`SettingsViewModel`).
- **Change:** `sessionsRefreshKey` moved above `sessions`, and `sessions`
  itself is now `sessionsRefreshKey.flatMapLatest { observeSessions() }`
  (dedupe map unchanged). Retry now re-subscribes the data listener — a
  fresh Firestore listener, which also drives LOADING → READY/ERROR into the
  shared sync state — instead of merely re-collecting the state flow that
  replayed the stale ERROR. `retrySessionsSync()` is unchanged (it bumps the
  same key).

---

## MINORs

1. **Fixlog/test count (BanStateParseTest 8, not 10) — CORRECTED (merged,
   not missing).** The 8 test methods assert every case the fixlog lists:
   not-flagged; PERMANENT (incl. past expiry + lowercase); TEMPORARY numeric
   future/past; TEMPORARY missing expiry; TEMPORARY Timestamp future/past;
   TEMPORARY String future/past/garbage/empty; TEMPORARY Date future/past;
   and `coerceBanEpochMillis` across all stored types. The "10" counted
   future/past variants separately; the cases were merged into 8 methods
   with multiple assertions. No coverage was missing, so no tests were
   added; `FIXLOG_R4_C.md` now says 8 and explains the grouping.
2. **`observeContactListsSyncState()` had no UI consumer — FIXED.**
   `contacts/ContactsViewModel.kt`: `contactLists` is keyed on a new
   `contactListsRetryKey` (so retry actually re-subscribes the listener),
   `contactListsSyncState` is exposed, and `retryContactLists()` added.
   `contacts/NewChatContactsScreen.kt`: the Custom Lists section renders an
   error row (repository message + Retry button) when the state is ERROR.
3. **`_chatLimit` uncapped — FIXED.** `requestMoreChats()` now coerces to
   `CHAT_PAGE_MAX = 1000` (`ChatRepositoryImpl.kt:65,112`), making
   FIXLOG_R4_F's claim true.
4. **Load-more footer keyed off the filtered list — FIXED.** Repository
   tracks `_chatsHasMore` (set on each paged snapshot: full ordered page ⇒
   true; unordered fallback ⇒ false), exposed as
   `ChatRepository.observeChatsHasMore()` (:121). `ChatsListViewModel`
   exposes `hasMoreChats`; `ChatsListScreen` shows the footer on
   `hasMoreChats` instead of `chats.size >= 100`.
5. **`markChatAsRead` early-break — FIXED.** The 450-doc page walk is now
   cursor-based (`startAfter(lastDoc)`, `ChatRepositoryImpl.kt:1870-1890`):
   a full page of only my own (never updatable) messages no longer stalls
   the walk; the cursor steps over them and later pages with the peer's
   unread messages are reached. Same 20-round ceiling, same batching.
6. **Shared `_messageSyncState` could replay the previous chat's state —
   FIXED.** `ChatListSyncState` gains a defaulted `chatId: String = ""`
   field (`domain/model/WesalModels.kt`); all three writes in
   `observeMessages` stamp the owning chatId (:634/644/652);
   `ChatDetailViewModel.messageSyncState` maps any state stamped for a
   different chat to the neutral LOADING state. List-level states
   (chats/sessions/contact lists) keep `chatId = ""` and are unaffected.
7. **Chat history merge not re-sorted — FIXED.**
   `ChatDetailViewModel` (`chat/ChatDetailViewModel.kt:249`): the merged
   list (older pages + live window + local echoes) is now passed through a
   stable `sortedBy { it.timestamp }`, so a skewed-clock older page can no
   longer render out of order at the seam; ties keep input order.
8. **Phone-hash hash-space disagreement — FIXED (the named site).**
   `AuthRepositoryImpl.kt:815`: the batched sign-in re-stamp now stamps
   `phoneHash` only when `PhoneUtils.normalizeToE164` succeeds — the same
   canonical normalize→sha256 space as `healMissingPhoneHash` (which skips
   un-normalizable numbers) and as the contacts lookup. The skeleton-create
   site (:659) was audited and left alone: its hash is computed only for
   provider-verified numbers (Firebase phone-auth numbers are E.164 and
   always normalize), so the raw fallback there is unreachable in practice.
   The review's forward note (gate discoverability on `phoneVerified` per
   the owner's hardened rule) is **phone-phase work** (Zavu verify flow),
   explicitly out of this pass's scope, and is recorded here so it is not
   lost.
9. **Saver MP3 sniff matched ADTS/AAC — FIXED.**
   `presentation/components/WesalQrCodeBox.kt:350`: an ADTS branch
   (`0xFF` + `(b1 & 0xF6) == 0xF0` — 12-bit syncword, layer bits zero) now
   precedes the MP3 branch and yields `audio/aac` (already present in both
   extension maps), and the MP3 branch additionally requires non-zero layer
   bits (`(b1 & 0x06) != 0`). An `.aac` voice file is no longer saved as
   `.mp3`; real MP3 (incl. ID3-tagged) detection is unchanged.
10. **E2EE legacy-key migration — ACCEPTED AS-IS.** Per the review itself:
    the first-account-claims-the-key behaviour is documented and by design,
    and the `uid == null` legacy read is pre-existing behaviour unchanged by
    the round-4 diff. Changing either is a product decision, not a defect
    fix; left for the re-check/owner to schedule if desired.
11. **Avatar verdict-gate aggressiveness — ACCEPTED AS-IS (QA item, not a
    defect).** The review confirms the gate is deliberate per FIXLOG_R4_A.
    No code change; flagged for the pre-delivery visual QA pass with a
    rounded-corner photo, as the review recommends.

---

## Files changed by this pass

- `data/repository/ChatRepositoryImpl.kt` — B-1, M-1, M-2, M-3 (chatsFlow /
  observeAllChats / fetchChatMessagesForGallery), MINOR-3, MINOR-4 (has-more),
  MINOR-5, MINOR-6 (chatId stamps).
- `domain/repository/WesalRepositories.kt` — interface: `observeAllChats()`,
  `observeChatsHasMore()`, `fetchChatMessagesForGallery(...)`.
- `domain/model/WesalModels.kt` — `ChatListSyncState.chatId` (defaulted).
- `chat/ChatDetailViewModel.kt` — M-3 (sharedChats), MINOR-6 (stale-state
  filter), MINOR-7 (stable sort).
- `chat/ChatsListViewModel.kt`, `chat/ChatsListScreen.kt` — MINOR-4.
- `media/CameraHubScreen.kt` — M-3.
- `profile/UserProfileDetailScreen.kt` — M-3 (lookups + gallery merge).
- `settings/SettingsScreen.kt` — M-4.
- `contacts/ContactsViewModel.kt`, `contacts/NewChatContactsScreen.kt` — MINOR-2.
- `presentation/components/WesalQrCodeBox.kt` — MINOR-9.
- `data/repository/AuthRepositoryImpl.kt` — MINOR-8.
- `hidden_audit/FIXLOG_R4_C.md` — MINOR-1 correction (10 → 8 tests).

## For the re-check to verify

1. The two coercion functions (`ChatRepositoryImpl.coerceEpochMillis`,
   `UserRepositoryImpl.coerceBanEpochMillis`) are still logic-identical.
2. `chatsFlow` paged mode reproduces the pre-refactor `observeChats`
   exactly (query, fallback, cache writes, state writes) — diff the region
   against the review-time tree.
3. `fetchChatMessagesForGallery` terminates on chats whose mapper drops
   documents (cursor advances by snapshot, not by mapped count — by design).
4. Sessions retry: with the dialog open and the listener errored, Retry
   produces a fresh LOADING → READY cycle in both `sessions` and
   `sessionsSyncState`.
5. MINOR-8's deferred item: the phone phase must gate `phoneHash`
   discoverability on `phoneVerified` (owner's hardened rule, 2026-11-27).
