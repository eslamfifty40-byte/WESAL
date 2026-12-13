# FIXLOG — Round 4, CI fix pass 1 (Actions run 45935343072, commit 3248681)

Six one-line fixes, 4 files, no behaviour changes, no test changes.
Nothing committed or pushed — the parent re-pushes.
Verification: string/comment-aware delimiter balance OK on all 4 touched
files; final grep confirms no `.data` read on any HttpsCallableResult
remains (the only `.data` left in the repository layer is
ChatRepositoryImpl:537 `snap.data`, a Firestore DocumentSnapshot — public
API, unrelated).

## 1. HttpsCallableResult `.data` is private in this SDK — use `.getData()`

- `data/repository/AuthRepositoryImpl.kt:381` — `result.data as? Map<*, *>` →
  `result.getData() as? Map<*, *>` (sendPhoneCode channel extraction,
  cast/extraction logic unchanged).
- `data/repository/AuthRepositoryImpl.kt:400` — `verifyResult.data as? Map<*, *>` →
  `verifyResult.getData() as? Map<*, *>` (verifyPhoneCode customToken payload).
- `data/repository/GroupRepositoryImpl.kt:494` — chained `.await().data as? Map<*, *>` →
  `.await().getData() as? Map<*, *>` (changeGroupMembership verdict map).
- Whole-source sweep: all 5 `getHttpsCallable` call sites audited. The other
  two (AuthRepositoryImpl:451 verifyPhoneCodeForCurrentUser,
  UserRepositoryImpl:305 setUserBanState) never read the result payload —
  no change needed. Remaining `.data` hits in UI files are ActivityResult /
  Intent data, not callable results.

## 2. Override may not repeat an interface default value

- `data/repository/ChatRepositoryImpl.kt:1406` — `sendMediaMessage` override:
  `clientMessageId: String? = null` → `clientMessageId: String?`. The default
  stays only in the interface (WesalRepositories.kt:309-321).
- Other round-4 overrides checked: `observeAllChats` (:189) and
  `observeChatsHasMore` (:121) take no parameters; `fetchChatMessagesForGallery`
  (:798) already declares `maxMessages: Int` with no default. No other repeats.

## 3. serverTimestamp() into a too-narrowly inferred map (sendLocationMessage)

- `data/repository/ChatRepositoryImpl.kt:1687` — `val msg = mapOf(...)` →
  `val msg = hashMapOf<String, Any>(...)`. The map's values are all non-null
  String/Long/Double/Boolean, so `mapOf` inferred the value type as
  `Comparable & Serializable`, and `msg.toMutableMap()` at :1718 produced a
  map that rejected `put("timestamp", FieldValue.serverTimestamp())` at :1719.
  Contents unchanged; `msg` uses (SDK copy + REST `messageData = msg`) unaffected.
- Other two serverTimestamp write sites checked, no fix needed:
  - :1336 (sendTextMessage): source `messageData` is already
    `hashMapOf<String, Any?>` (:1289), so `HashMap(messageData)` accepts the
    FieldValue put.
  - :1524 (sendMediaMessage): the FieldValue pair sits directly inside
    `hashMapOf<String, Any?>` (:1501).

## 4. Resumable-upload session URI accessor (firebase-storage 21.0.1)

- `data/repository/ImageEncode.kt:325` — `snap.sessionUri` →
  `snap.uploadSessionUri`. Verified against the actual SDK: BoM 33.6.0 maps
  firebase-storage to 21.0.1, whose `UploadTask.TaskSnapshot` exposes
  `getUploadSessionUri()` (@Nullable Uri, "the session Uri … used to resume
  an upload later by passing this value into putFile(Uri, StorageMetadata,
  Uri)") — there is no `getSessionUri()` in this version. This is the value
  the P1-5 design (FIXLOG_R4_F_child2) intends: the first non-null session
  URI is delivered once via `onSessionUri` (the :328 type error was a
  cascade of the unresolved reference and clears with it).
