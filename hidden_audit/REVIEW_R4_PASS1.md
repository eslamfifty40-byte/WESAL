# REVIEW — Round 4, Pass 1 (client / Kotlin code)

- **Scope:** `git diff 751ebfe` (48 files, +3527/−595) + untracked files, client side only
  (`WesalAndroid/app/src/main/**`, tests, manifest, Gradle catalog). Rules/functions = Pass 2.
- **Method:** full diff read, line-level verification against FIXLOG_R4_A/B/C/E/F(+child1/2/3)/G,
  cross-checks of every new interface method against its implementation and call sites, Hilt
  constructor wiring, Room schema/migration consistency, and test-content inspection.
- **Result:** 1 BLOCKER, 4 MAJOR, 11 MINOR. Verdict at the end.

---

## BLOCKER

### B-1. `mapAndDecryptMessage` reads `timestamp` with the typed `getTimestamp()` getter, but the entire pre-round-4 message corpus stores it as a `Long`
- **Where:** `data/repository/ChatRepositoryImpl.kt:879` (mapper), called from the messages
  snapshot listener at `:617` (`observeMessages`) and from `fetchOlderMessages` at `:719`.
- **Evidence:** Every writer at HEAD (and therefore every message already in production) wrote
  `timestamp` as client millis (`System.currentTimeMillis()`, a Firestore **number**). Round 4
  changed the writers (`ChatRepositoryImpl.kt:~1055` and siblings) to
  `FieldValue.serverTimestamp()` plus a new `clientTimestamp` Long — but the reader now does:
  ```kotlin
  timestamp = doc.getTimestamp("timestamp", DocumentSnapshot.ServerTimestampBehavior.ESTIMATE)
      ?.toDate()?.time
      ?: doc.getLong("clientTimestamp")
      ?: System.currentTimeMillis()
  ```
  Firestore's typed getters do **not** coerce across stored types: `getTimestamp()` on a
  number-typed field goes through the SDK conversion layer, which raises
  `RuntimeException("Failed to convert a value of type …")` for mismatched types (the same
  conversion path that makes `getLong()` on a Timestamp field fail). Two failure shapes, both bad:
  - **If it throws:** the throw happens inside `observeMessages`' snapshot mapping, which runs in
    an unguarded `launch(Dispatchers.Default)` inside the `callbackFlow` (`:617`) — no
    `runCatching` around it. The collector chain lives in `viewModelScope` (a supervisor), so the
    exception reaches the default uncaught-exception handler → **crash / dead chat screen for
    every existing chat with legacy messages** — i.e. all of them. `fetchOlderMessages` is
    `runCatching`-wrapped in the VM, so there it degrades to "no older pages, ever".
  - **If a given SDK build returns null instead:** the fallback chain finds no `clientTimestamp`
    on legacy docs and stamps **every historical message with `System.currentTimeMillis()`** —
    history collapses to "now", ordering and the `fetchOlderMessages` backfill bound
    (`timestamp < oldest`) are corrupted.
- **Fix (small, known pattern):** read the raw value and coerce, exactly like
  `coerceBanEpochMillis` already does for ban fields in `UserRepositoryImpl.kt:104`:
  `when (val raw = doc.get("timestamp")) { is Number -> raw.toLong(); is Timestamp -> raw.toDate().time; is Date -> raw.time; else -> doc.getLong("clientTimestamp") ?: … }`.
  Add a unit test mirroring `BanStateParseTest` for the coercion.
- **Note:** the three other `getLong("timestamp")` sites (UserRepositoryImpl audit-log readers)
  parse audit docs, not messages — unaffected.

---

## MAJOR

### M-1. Resumable-upload session URI is cleared only on success — a failed send bricks that pending message forever
- **Where:** `data/repository/ChatRepositoryImpl.kt:119/124/134` (session store helpers),
  used in `sendMediaMessage` at `:1375` (read), `:1384` (persist), `:1388` (clear — success path only).
- **Evidence:** The failure path of `sendMediaMessage` emits `Result.failure` without calling
  `clearUploadSession`. Storage resumable-session URIs expire and are invalid once an upload
  completes/fails server-side; on the outbox retry the code re-reads the stale URI and calls
  `putFile(uri, metadata, sessionUri)`, which fails again — permanently. There is no
  "session rejected → fall back to a fresh upload" branch. Net effect: one interrupted media
  send can never be retried successfully; the user must delete and re-send the message.
- **Fix:** on failure, clear the stored session (or retry once with a null session URI before
  surfacing the failure).

### M-2. `editMessage` still reads the message doc with `getLong("timestamp")` — every edit of a NEW message is rejected as "window expired"
- **Where:** `data/repository/ChatRepositoryImpl.kt:1804`.
- **Evidence:** Round 4 changed message writes to `FieldValue.serverTimestamp()`, so new message
  docs store `timestamp` as a Firestore **Timestamp**, not a number. `editMessage` computes the
  15-minute edit window from `doc.getLong("timestamp")`, which cannot read a Timestamp-typed
  field (same conversion mismatch as B-1) → null/exception inside `runCatching` → treated as
  `ts = 0` → "انتهت مهلة التعديل" for **every message sent after this update**. Legacy messages
  still edit fine, which makes the regression easy to miss in testing.
- **Fix:** use the same raw-value coercion as B-1 (or read `clientTimestamp` first, which new
  docs always carry).

### M-3. Repository-level pagination silently truncates four other surfaces that consume the shared flows
- **Where:** `observeChats()` is now hard-paged by `_chatLimit` (starts at 100,
  `ChatRepositoryImpl.kt:103-107` + query `limit`), and `observeMessages()` is now
  `limitToLast(60)`. Both flows have consumers beyond the two screens the pagination was built for:
  - `chat/ChatDetailViewModel.kt:135` `sharedChats` — the **forward-target picker** and the open
    chat's preview lookup only see the newest 100 chats; a chat ranked 101+ cannot be forwarded
    to and may lose its preview data.
  - `media/CameraHubScreen.kt:70` — camera **share-target picker**, same 100-chat truncation.
  - `profile/UserProfileDetailScreen.kt:114-127` — `directChat` / `mutualGroups` derived from
    `observeChats()` (misses when the chat is outside the page), and `sharedMessages` (the
    profile **shared-media gallery**) now only ever covers the **newest 60 messages** of the
    chat — older shared media silently disappears from the profile.
- **Fix:** give these consumers an unpaged path (e.g. a dedicated one-shot query or a separate
  unpaged flow), or page the shared-media surface explicitly. At minimum, document the
  truncation as accepted — currently it is an unrecorded side effect of FIXLOG_R4_F child 2.

### M-4. Sessions-dialog "Retry" cannot recover: it restarts only the sync-state flow, never the dead data listener
- **Where:** `settings/SettingsScreen.kt:157-165` (`sessionsRefreshKey` / `retrySessionsSync`)
  vs the data flow at `settings/SettingsScreen.kt:126` (`sessions`, collected independently);
  listener in `data/repository/UserRepositoryImpl.kt:~1455` (`observeSessions`).
- **Evidence:** When the Firestore sessions listener errors, Firestore removes it and
  `sessionsSyncState` stays `ERROR` in the singleton repository. The dialog's Retry button bumps
  `sessionsRefreshKey`, which only re-collects `observeSessionsSyncState()` — the same StateFlow
  replaying the same ERROR. Nothing re-subscribes `observeSessions()`, so neither the list nor
  the error state can recover until the screen is recreated. (The chats-list and chat-detail
  retries were wired correctly — their keys restart the data flow itself; sessions is the odd
  one out.)
- **Fix:** key the `sessions` StateFlow on the same refresh counter (flatMapLatest), like
  `ChatDetailViewModel.retryMessageSync` does.

---

## MINOR

1. **Fixlog/test count mismatch:** `BanStateParseTest.kt` contains **8** tests, not the 10
   claimed in FIXLOG_R4_C. The 8 present are real and assert the claimed coercion semantics.
2. **`observeContactListsSyncState()` has no UI consumer** (`ContactsViewModel` collects only
   `observeContactLists`) — the P1-10 contact-lists error state is wired repository-side only.
3. **`_chatLimit` grows without the cap** FIXLOG_R4_F claims (1000): `requestMoreChats()`
   (`ChatRepositoryImpl.kt:105-107`) just adds 100 per tap. Low risk, but the log is inaccurate.
4. **Chats load-more footer keys off the filtered list** (`ChatsListScreen`): with a search
   filter active, `chats.size >= 100` no longer reflects the repository page state, so the
   footer can appear/disappear incorrectly.
5. **`markChatAsRead` early-break:** the 450-doc page walk stops when a whole page is the
   sender's own messages; unread docs beyond that page can be left unread in edge cases.
6. **`_messageSyncState` is a single shared flow on the singleton repository** — navigating
   quickly between chats can briefly show the previous chat's sync state (incl. a stale READY)
   in the newly opened chat.
7. **Chat history merge is not re-sorted:** `ChatDetailViewModel` concatenates
   `(olderOnly + remote)`; correctness depends on both parts already being perfectly ordered —
   any out-of-order older page renders out of order.
8. **Inconsistent phone-hash edge:** the batched phone re-stamp writes `sha256(raw)` when
   `normalizeToE164` returns null, while `healMissingPhoneHash` skips such numbers — the two
   paths disagree on the hash space for un-normalizable numbers.
   **Forward note for the phone phase:** per the owner's hardened rule recorded 2026-11-27,
   discoverability requires a *verified* number — the round-4 heal as implemented stamps
   `phoneHash` for any non-blank phone and is **not** gated on `phoneVerified`. This must be
   reconciled when the Zavu verify-flow lands (the heal predates the hardened rule).
9. **Saver format sniffing:** the MP3 frame-sync check (`0xFF` + `0xE0` mask) also matches
   ADTS/AAC headers, so an `.aac` voice file can be saved mislabelled as `.mp3`. Cosmetic.
10. **E2EE legacy-key migration:** the first account to run the new build on a device claims the
    legacy shared key pair (documented, by design); the `uid == null` path still reads the
    unscoped legacy key names (pre-existing behaviour, unchanged by this diff).
11. **Avatar gate aggressiveness (QA caution, not a defect):** the new verdict gate
    (`transparentFraction ≥ 0.02` AND a bounds dimension `≤ 0.97`) will treat an ordinary photo
    with a small transparent border (e.g. rounded-corner export, ~3–10% transparent) as a
    cutout and apply the pop-out strip. Deliberate per FIXLOG_R4_A, but worth one visual QA
    pass with a rounded-corner photo before delivery.

---

## Verified OK (checked, no findings)

- **View-once protection holds on every new save path:** image viewer `canSave` excludes
  others' view-once (`ChatDetailScreen.kt:~300`), video likewise (`:~306`), action-sheet save
  entries gated on `!msg.isViewOnce` (`:1540/:1551`); owner-only story save; bubble audio/doc
  save buttons are pre-existing HEAD behaviour and view-once placeholders only cover IMAGE/VIDEO.
- **Avatar math:** `AlphaBounds` gate, `FramedCutoutLayout` dynamic strip (0.30 × person height,
  caps, chin fallback, crown margin) and their tests assert real invariants (ring-behind-neck,
  guard values). The one changed `AlphaBoundsTest` assertion is the deliberate, documented gate
  change — not a weakening. No test was deleted or made trivial; `GlowStopsTest` untouched.
- **Saver:** `saveMediaToGallery` is byte-exact (stream copy, no re-encode), IS_PENDING set on
  insert and cleared on success, partial insert deleted on failure, permission gate present;
  manifest `WRITE_EXTERNAL_STORAGE` correctly capped at `maxSdkVersion=28`.
- **Room migration:** `MIGRATION_1_2` adds `ownerUid TEXT NOT NULL DEFAULT ''` to both tables,
  DAO queries filter by it, migration registered before the destructive fallback; hidden-chat
  cache purge present. No data loss path found.
- **Hilt / signatures:** all repository constructors remain `@Inject`-satisfiable
  (`ChatRepositoryImpl`'s new `UserPreferencesDataStore` param included); every new
  `WesalRepositories` interface method has exactly one implementation with matching signature
  (incl. `updateOfficialChatIdentity(photoUrl: String)` ↔ `AdminVerificationScreen.kt:910`);
  `sendMediaMessage` interface/impl/callers agree (new `clientMessageId` has a default).
  `provideFirebaseFunctions()` + `firebase-functions-ktx` catalog entry are consistent.
- **Admin busyOps** genuinely wired (33 ops disable their buttons); `runOp`/`return@runOp`
  labels valid; official-identity editor honoured by the `avatarSetByOfficialEditor` carve-out
  in `ChannelRepositoryImpl`.
- **Auth/contacts heals:** login de-stack (bounded awaits all exist), `healMissingFrameStamp`,
  `healMissingPhoneHash` (canonical normalize→sha256, merge-only write, uniqueness-lock mirror,
  once-per-session, respects `hidePhoneNumber`), tolerant ban helpers mirror the rules semantics.
- **Settings cover** renders `Fit` over a blurred backdrop as specified; battery-exemption card
  fails closed (hidden until the dismissal flag loads); PerfTrace/StrictMode additions are clean.

---

## Verdict

**NOT safe to commit yet.** One blocker must be fixed first:

- **B-1** breaks chat loading for the entire existing message corpus (crash or history-wide
  timestamp corruption). The fix is small and follows an existing in-repo pattern.

Strongly recommend fixing **M-1** and **M-2** in the same pass — both are one-function fixes in
`ChatRepositoryImpl.kt`, and M-2 is a direct sibling of B-1 (same type-mismatch root cause).
**M-3** and **M-4** should be fixed or explicitly accepted as known limitations before delivery.
All MINORs are safe to defer.
