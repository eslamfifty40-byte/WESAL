# RE-CHECK — Round 4, Pass-1 fix pass (agent I) — targeted re-review

Scope: agent I's uncommitted edits on top of the round-4 A–H tree (HEAD still
`751ebfe`, nothing committed). Method: read FIXLOG_R4_I.md, then inspected the
actual working-tree code at every cited site (not the fixlog's word), plus a
string/comment-aware delimiter scan and a secrets scan. No code edited.

## VERDICT: ✅ SAFE TO COMMIT

No blockers. B-1, M-1, M-2, M-3, M-4 and MINOR-1…9 are all genuinely fixed in
the code as written; MINOR-10/11 are accepted-as-is exactly as the pass-1
review itself framed them. CI remains the compile gate (no JDK in this VM) —
the same caveat the fixlog declares.

---

## 1. B-1 / M-2 — timestamp coercion — VERIFIED

- `ChatRepositoryImpl.mapAndDecryptMessage` (:963-965) now reads the RAW
  value: `coerceEpochMillis(doc.get("timestamp")) ?: coerceEpochMillis(doc.get("clientTimestamp")) ?: System.currentTimeMillis()`.
  No typed getter remains in the mapper (the only `getTimestamp` left in the
  file is inside the explanatory comment at :957).
- `editMessage` (:1918-1920) uses the identical chain (fallback `0L` instead
  of now — correct for an edit-window check). M-2 fixed: serverTimestamp
  messages are editable again, legacy Long messages behave as before.
- The two coercion functions are arm-for-arm identical (fixlog re-check
  item 1): `ChatRepositoryImpl.coerceEpochMillis` (:562, private member,
  fully-qualified `com.google.firebase.Timestamp`) vs
  `UserRepositoryImpl.coerceBanEpochMillis` (:104, internal, imported
  `Timestamp`) — Number→toLong, Timestamp→toDate().time, Date→time,
  String→trim().toLongOrNull(), else→null. Same type, same semantics.
- Repo-wide grep: no remaining `getTimestamp(` call and no
  `getLong("timestamp")` in any message read/edit path. The three surviving
  `getLong("timestamp")` reads (UserRepositoryImpl:3311/3347/3384) are
  VerificationAuditLog readers — audit docs whose writers stamp Longs, not
  chat messages — matching the fixlog's audit table.

## 2. M-1 — resumable-upload session — VERIFIED

`sendMediaMessage` (ChatRepositoryImpl:1458-1497):
- First attempt resumes the stored session URI; the result is captured, not
  `getOrThrow()`-ed.
- On failure AND a session was resumed AND a clientMessageId exists: the
  session is cleared and the upload is retried exactly ONCE with
  `resumeSessionUri = null` (a single `if`, not a loop — no infinite retry),
  then `getOrThrow()` surfaces the final result.
- Success path unchanged: session cleared after `getOrThrow()` (:1492), and
  a still-valid session never reaches the retry branch. A session persisted
  by a failed first-ever attempt stays stored and, if dead, is cleared by
  that retry's own M-1 branch — no state can brick a message permanently.
- Progress/session callbacks were hoisted into shared lambdas
  (`uploadProgress`, `uploadSessionSink`) used identically by both attempts.

## 3. M-3 — unpaged consumers — VERIFIED

- `chatsFlow(uid, limit, paged)` (:201) is the shared listener body. Every
  shared-state write is gated on `paged`: `_chatListState` (READY :205,
  LOADING :209, ERROR :261, READY :270) and `_chatsHasMore` (:276). The
  unpaged form applies no `limit` (:252) and cannot disturb the main list's
  sync state or has-more flag. Paged mode reproduces the pre-refactor
  behaviour (cache-first emission, ordered query, FAILED_PRECONDITION →
  plain-form fallback, Room cache writes with hidden-chat purge) — the only
  addition is the additive `_chatsHasMore` write (MINOR-4).
- `observeAllChats()` (:189-190) = auth-uid `flatMapLatest` into
  `chatsFlow(uid, limit = null, paged = false)`.
- `fetchChatMessagesForGallery` (:798-826): document-snapshot cursor
  (`startAfter(lastDoc)`), cursor advances by SNAPSHOT not by mapped count,
  so mapper-dropped docs cannot stall it; breaks on empty page, fetch
  failure, or short page; bounded by `maxMessages` (interface default 2000,
  WesalRepositories.kt:274); returns ascending order.
- All four consumers actually call the new functions:
  ChatDetailViewModel:138 (`sharedChats` → forward picker + chatPreview),
  CameraHubScreen:72 (share targets), UserProfileDetailScreen:117/121
  (directChat / mutualGroups) and :137 (gallery merge — live page +
  full-history fetch, deduped by messageId, sorted by timestamp).
- Interface/impl signatures match (WesalRepositories.kt:255/257/274 vs
  ChatRepositoryImpl); the impl correctly omits the interface's default
  argument. No other `ChatRepository` implementation exists in main or test
  sources (only constructor injections), so the new interface methods break
  no fake/double.

## 4. M-4 — sessions Retry — VERIFIED

SettingsScreen.kt: `sessionsRefreshKey` (:131) is declared before `sessions`
(:134), and `sessions` is now
`sessionsRefreshKey.flatMapLatest { userRepository.observeSessions() }`
with a fully-qualified `@OptIn(kotlinx.coroutines.ExperimentalCoroutinesApi::class)`.
`retrySessionsSync()` (:172-173) increments the same key, and the dialog's
Retry button calls it (:1782). Bumping the key cancels and re-subscribes the
Firestore data listener (which re-drives LOADING → READY/ERROR), instead of
re-collecting the stale state flow. `sessionsSyncState` hangs off the same
key (:168-169). Fixlog re-check item 4 is satisfied at the code level;
observing the live LOADING → READY cycle remains a device-test item.

## 5. Compile-risk scan of the I diff — CLEAN

- Delimiter balance (string/comment-aware, nested block comments, raw
  strings and `${}` templates handled): all 13 Kotlin files edited by this
  pass — ChatRepositoryImpl, WesalRepositories, WesalModels,
  ChatDetailViewModel, ChatsListViewModel, ChatsListScreen, CameraHubScreen,
  UserProfileDetailScreen, SettingsScreen, ContactsViewModel,
  NewChatContactsScreen, WesalQrCodeBox, AuthRepositoryImpl — balance
  0/0/0 with correct nesting order.
- Imports/opt-ins: every `flatMapLatest` user has
  `import kotlinx.coroutines.flow.*` (SettingsScreen:96, ContactsViewModel:19,
  ChatDetailViewModel:39, UserProfileDetailScreen:78) plus an `@OptIn` at
  each call site (fully-qualified in SettingsScreen/ContactsViewModel,
  imported annotation in ChatDetailViewModel/UserProfileDetailScreen).
  `PhoneUtils` is imported in AuthRepositoryImpl (:26) for MINOR-8 (:617).
- `ChatListSyncState.chatId` (WesalModels.kt, defaulted `""`, appended after
  the existing fields): every construction in the tree uses defaults or
  named arguments — no positional breakage. All three `_messageSyncState`
  writes stamp `chatId` (ChatRepositoryImpl:634 LOADING, :644 ERROR, :652
  READY), and ChatDetailViewModel:192 maps foreign-chat states to neutral
  LOADING (MINOR-6 ✓). List-level states keep `chatId = ""` and are
  unaffected.
- MINOR-3: `CHAT_PAGE_MAX = 1000` defined (:65) and enforced in
  `requestMoreChats()` via `coerceAtMost` (:112). MINOR-4:
  ChatsListViewModel:82 exposes `observeChatsHasMore()`; ChatsListScreen:51
  collects it and the footer keys off it (:402). MINOR-5: `markChatAsRead`
  page walk is cursor-based (`startAfter(pageCursor)`, cursor = last doc of
  each snapshot, 20-round ceiling kept, breaks on empty/short page —
  :1870-1890). MINOR-7: merged history passes through a stable
  `sortedBy { it.timestamp }` (ChatDetailViewModel ~:249). MINOR-2:
  ContactsViewModel retry key + exposed sync state + `retryContactLists()`
  (:71-82); NewChatContactsScreen:335-348 renders the ERROR row with the
  repository message and a working Retry button. MINOR-9: ADTS branch
  (`(b1 & 0xF6) == 0xF0` → `audio/aac`) precedes the MP3 branch, which now
  also requires non-zero layer bits (`(b1 & 0x06) != 0`)
  (WesalQrCodeBox.kt ~:350). MINOR-1: FIXLOG_R4_C.md:116 now says 8 tests
  with the grouping explained.

## 6. Rules / functions untouched by agent I; no secrets — VERIFIED

- File mtimes: `WesalAndroid/firestore.rules` last written 03:11 and
  `WesalAndroid/firebase/functions/src/index.ts` 02:53 — both BEFORE every
  agent-I edit (its files are stamped 03:22-03:23, session completed
  03:26:51). Their working-tree diffs are the earlier D/H work that pass 2
  already cleared; agent I did not touch either file. Root-level Sabq
  `firestore.rules`/`storage.rules`/`functions/` remain untouched.
- Secrets scan over the full working-tree diff (patterns: `zv_live_`,
  hardcoded api-key/password/credential assignments, TURN URLs with embedded
  credentials, private-key headers): no hits.

## Non-blocking observations (not defects in this pass)

1. `fetchChatMessagesForGallery`'s loop bound counts MAPPED messages, so a
   chat with >2000 mapper-dropped docs (deleted-for-me / expired
   disappearing) walks further than 2000 fetched docs. It still always
   terminates (cursor strictly advances; short/empty page breaks) — a cost
   note only, worst case one full-history read for the gallery.
2. `chatsFlow` clears the shared user TTL cache on every collection,
   including unpaged consumers — inherited verbatim from the pre-refactor
   `observeChats` body; the cache refetches on demand. No correctness impact.
3. MINOR-8's deferred half (gate `phoneHash` discoverability on
   `phoneVerified`) is phone-phase (Zavu) work, recorded in FIXLOG_R4_I —
   it must land with the phone implementation, as the fixlog states.
