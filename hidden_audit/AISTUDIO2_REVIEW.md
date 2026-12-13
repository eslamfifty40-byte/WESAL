# AISTUDIO2_REVIEW — AI Studio account-2 output vs current main

- **ZIP reviewed:** `~/workspace/user/files/wesal-nov-27-2026-9-27-08-pm_2_04xh.zip`, extracted fresh to `/tmp/aistudio2/` (its repo tree lives at `/tmp/aistudio2/WESAL/WesalAndroid`).
- **Repo HEAD verified:** `c25ed0a` ("Scaling pass: gate presence/typing/receipts/contacts writes, clean call signaling") — release v1.0.0-r14. ✅
- **ZIP base:** ffd355f (r13), confirmed by diffing the ZIP against a pristine `git archive ffd355f` checkout: Studio-2's own edits are exactly the 25 files below (22 modified + 3 new). Every verdict below is judged against **current main (c25ed0a)**, not against r13.
- **Read-only review:** nothing in the repo was modified, branched, merged, or pushed.
- Excluded as noise: `.gradle/` cache lock files inside the ZIP, and repo-only files the ZIP predates (r14's `PresenceWriteGate.kt`, `TypingSignalGate.kt`, `ReadReceiptBatcher.kt`, `ContactsSyncGuard.kt`, `ScalingPassLogicTest.kt`, `supabase/.temp`).

---

## 0. Forbidden files — NONE changed (automatic-REJECT check)

Every protected file in the ZIP is **byte-identical** to current main:

| File | Result |
|---|---|
| `WesalAndroid/firestore.rules` | ✅ IDENTICAL |
| `WesalAndroid/storage.rules` (and both `.proposed` variants) | ✅ IDENTICAL |
| `core/util/Constants.kt` — package, `APK_DOWNLOAD_URL`/tinyurl, `ADMIN_NUMERIC_IDS` 10001/10002, Supabase URL + anon key | ✅ IDENTICAL |
| `app/google-services.json` | ✅ IDENTICAL |
| Package name / `applicationId = "com.wesal.messenger"` | ✅ UNCHANGED |
| `settings.gradle.kts`, root `build.gradle.kts`, `gradle.properties`, `firebase.json` | ✅ IDENTICAL |
| Outer Sabq web-app `firestore.rules` / `storage.rules` / `firebase.json` (repo root) | ✅ IDENTICAL |

No automatic REJECTs. Studio-2 respected the forbidden list.

---

## 1. `app/build.gradle.kts` — ⚠️ REJECT (as packaged; the change is one line)

The **entire** diff is a single added line (line ~189, in the Coil comment block):

```diff
     implementation("io.coil-kt:coil-gif:2.7.0")
+    implementation("com.squareup.okhttp3:okhttp:4.12.0")
```

- No version/SDK/packaging/`applicationId` changes anywhere in the file.
- **Purpose:** OkHttp is used by exactly **one** file in the ZIP — the new `SupabaseTypingPresenceClient.kt` (WebSocket to Supabase Realtime). Nothing else in the ZIP references `okhttp3`.
- **Risk:** OkHttp 4.12.0 itself is a mainstream, safe library (and almost certainly already present transitively), so the dependency alone is low-risk. But it exists only to serve the Supabase-Realtime typing replacement, which is REJECTED on its own merits (§ Typing cluster below). Taking the dependency without the client is dead weight; taking it with the client imports the rejected design. **Verdict: REJECT — do not take unless/until the typing client is ever adopted as a separate, deliberate experiment.**

## 2. `supabase/functions/ai-assistant/index.ts` — ✅ TAKE (source only; deploy still token-blocked)

It implements the FIXLOG_R13 Item I spec **exactly**. The whole diff:

```ts
 const MODELS = ["gemini-3.5-flash", "gemini-3.8-flash", "gemini-flash-latest"];
+const MODEL_TIMEOUT_MS = 12_000;
+const TOTAL_DEADLINE_MS = 40_000;
```

```ts
+  const deadline = Date.now() + TOTAL_DEADLINE_MS;
   let sawQuota = false;
   for (const model of MODELS) {
+    const remainingMs = deadline - Date.now();
+    if (remainingMs <= 1_500) break;
     try {
       const res = await fetch(
         `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
         {
           ...
           body: payload,
+          signal: AbortSignal.timeout(Math.min(MODEL_TIMEOUT_MS, remainingMs)),
         },
       );
```

- ✅ Per-attempt timeout: `AbortSignal.timeout(12_000)` (clamped to remaining budget).
- ✅ Total budget: 40 s deadline, loop breaks when ≤1.5 s remains.
- ✅ Model order unchanged — `gemini-3.5-flash` first (the verified working chain), fastest-first as deployed today.
- ✅ Quota semantics preserved (`sawQuota` → `{ quota: true }` only when every model said 429); the only other change is a comment.
- Nothing else in the function changed (auth, `ai_usage` cap, payload all untouched).
- **Verdict: TAKE the source verbatim.** Deploying remains blocked on the `wesal-deploy` Supabase token (owner action) — that is a deploy step, not a source defect.

---

## 3. Per-file verdicts — the remaining 23 files

### The framed-photo plumbing cluster — ✅ TAKE (extracted, not whole-file)

Studio-2 found a **real gap in main**: `WesalAvatar` has an `isUserFramed` parameter (WesalComponents.kt:256) and r13's unified geometry keys off it, and most surfaces pass it — but the **chat list, chat header, and camera-share picker do not**, because the `ChatPreview` model never carried the peer's `photoUserFramed` flag. At those sites a user-framed peer photo falls into the `framedOpaqueZoom` path (`activeFrame != null && !isUserFramed`) instead of the unified bounds geometry. Studio-2 plumbs the flag end-to-end. The extractable, sound pieces:

| File | Verdict | Detail |
|---|---|---|
| `domain/model/WesalModels.kt` | ✅ **TAKE** | Adds two defaulted fields to `ChatPreview`: `peerNameplateColor: String = ""` and `peerPhotoUserFramed: Boolean = false`. Backward-compatible, no stored-format change (in-memory model). |
| `chat/ChatsListScreen.kt` | ✅ **TAKE** | Only change: passes `isUserFramed = … && reqChat.peerPhotoUserFramed` (message-request row) and `isUserFramed = !chat.isGroup && chat.peerPhotoUserFramed` (main row) to `WesalAvatar`. Exactly the missing wiring. |
| `media/CameraHubScreen.kt` | ✅ **TAKE** | The chat-picker avatar previously rendered with **no frame at all**; ZIP passes `frameId`, `frameExpiresAt`, `isCutout`, `isUserFramed` from the chat preview. Peers' frames now show in the camera share list, consistent with every other list. |
| `data/repository/ChatRepositoryImpl.kt` | ⚠️ **TAKE 3 hunks only** (file as a whole: REJECT, see below) | The plumbing hunks: `peerNameplateColor`/`peerPhotoUserFramed` locals in the preview mapper, populated from the peer user doc **and** from the official-owner identity (`OwnerAdminIdentity` gains `photoUserFramed`, read from the owner doc's `photoUserFramed` field), and passed into the `ChatPreview` constructor. These hunks are clean and self-contained. |
| `chat/ChatDetailViewModel.kt` | ⚠️ **TAKE 1 hunk only** (file as a whole: REJECT, see below) | The preview-enrichment hunk adding `peerNameplateColor = peer.nameplateColor, peerPhotoUserFramed = peer.photoUserFramed`. |
| `chat/ChatDetailScreen.kt` | ⚠️ **TAKE 1 line only** (file as a whole: REJECT, see below) | Header avatar gains `isUserFramed = !isOfficialReadOnly && chat?.isGroup == false && (chat?.peerPhotoUserFramed == true)`. |
| `admin/AdminVerificationScreen.kt` | ⚠️ **TAKE 1 line only** (file as a whole: REJECT, see below) | The subscription-grant preview avatar gains `isUserFramed = user.photoUserFramed` (line ~4515) — the admin preview then matches the subscription-dialog reference rendering. |

### The presence cluster — ❌ REJECT / ALREADY-HAVE (reverts the r14 gate)

| File | Verdict | Detail |
|---|---|---|
| `core/util/PresenceThrottlePolicy.kt` (NEW) | **ALREADY-HAVE** | A clean-room duplicate of r14's `PresenceWriteGate`: write only on state/activity change or after a 5-min window. Main's gate additionally is a shared singleton consulted by **both** presence writers and pairs with the widened freshness window. Nothing to gain. |
| `presentation/MainViewModel.kt` | **ALREADY-HAVE** | Replaces `Constants.PRESENCE_HEARTBEAT_INTERVAL_MS` (25 s loop tick) with a local `PRESENCE_LOOP_INTERVAL_MS = 300_000`. In main the 25 s tick is harmless because `PresenceWriteGate` suppresses the actual writes; hard-coding a 5-min loop duplicates the gate's job in a second place and removes the gate's ability to stamp transitions promptly. |
| `WesalApplication.kt` | ❌ **REJECT** | Replaces the shared `PresenceWriteGate` with private `@Volatile` last-write fields that (a) are **not shared** with the repository heartbeat writer — the two writers can double-write again, which is precisely what r14 fixed; (b) record the timestamp **before** the async `update()` completes, so a failed write still suppresses presence for 5 min; (c) **reinstates the `presence/{uid}` document write** — the write-only collection r14 proved nothing reads and deleted. |
| `data/repository/UserRepositoryImpl.kt` (presence parts) | ❌ **REJECT** | Same pattern: swaps `PresenceWriteGate` for a per-instance `PresenceThrottlePolicy`, calls `recordWritten()` **before** attempting the write (failure still throttles), **reinstates the second `presence/{uid}` write on every heartbeat** (doubling presence writes back), drops main's offline activity-clearing stamps, and reverts the read-side freshness window from the gate's 360 s (`maxOf(TTL, FRESHNESS_WINDOW_MS)`) to the raw `PRESENCE_ONLINE_TTL_MS` = 75 s — with 5-min heartbeats, users would flicker offline between refreshes, the exact defect r14's window widening fixed. |
| `admin/AdminVerificationScreen.kt` (presence parts) | ❌ **REJECT** | Admin "online" computations (filter + ONLINE_NOW section) revert from `PresenceWriteGate.isWithinFreshnessWindow` (360 s) to the raw 75 s TTL — admins would see foregrounded users as offline most of the time. (Its `AdminUserFilter` restructure — early `if (isDeleted) return false` for all non-DELETED tabs — is semantically equal-or-marginally-better than main's per-branch `!isDeleted`, but it is inseparable from the TTL regression in this file and main already excludes deleted accounts from ALL/ONLINE/OFFLINE/VERIFIED/HIDDEN.) |

### The typing cluster (Supabase Realtime) — ❌ REJECT

| File | Verdict | Detail |
|---|---|---|
| `data/remote/SupabaseTypingPresenceClient.kt` (NEW, 401 lines) | ❌ **REJECT** | Competently written (fail-open, refcounted per-chat sessions, 25 s Phoenix heartbeat, a pure testable protocol object) — but the wrong design for this app, for four concrete reasons: **(1)** It **replaces** the Firestore `typingUsers` write path wholesale; r14 deliberately did *not* adopt Supabase Realtime (no WebSocket dependency in the build; Supabase here is hand-rolled REST) and instead shipped `TypingSignalGate` on the proven Firestore path. If Realtime presence is not enabled/authorized on the free Supabase project, typing indicators die entirely — there is no fallback. **(2)** No reconnect: `onFailure`/`onClosed` only flip `joined=false`; the dead socket stays in the session map and is never re-established, so typing silently stops working for that chat after the first network drop. **(3)** Privacy: channels are public (`realtime:typing:<chatId>`) authenticated only by the anon key shipped in the app — anyone holding the key can join any chat's typing channel and observe Firebase uids + typing activity. No Realtime authorization/RLS exists in this project. **(4)** It is the sole reason for the new OkHttp dependency. Defer as a possible future experiment behind a fallback; do not ship as the only typing path. |
| `domain/repository/WesalRepositories.kt` | ❌ **REJECT** | Adds `observeTypingUsers()` (default `flowOf(emptyList())`) for the rejected client; adds a default `markStoriesViewedBatch()` (tied to the rejected stories change); and **changes `refreshSubscriptionRequests()` from main's `suspend fun …: List<SubscriptionRequest>` (Studio-1 merge, used by main's admin screen merge logic) to `Result<Unit>` with a default no-op** — a signature regression that breaks main's call sites. |
| `chat/ChatDetailViewModel.kt` (typing/receipt parts) | ❌ **REJECT** | **Deletes both r14 gates** (`TypingSignalGate`, `ReadReceiptBatcher`). `onInputTextChanged` now fires `setTyping` on effectively every keystroke (each keystroke cancels and relaunches the debounce job, whose first action is the `setTyping` call). `markRead` is replaced by a crude 10-s timestamp check; `onCleared` no longer flushes pending receipts and **cancels the typing debounce job without sending typing=false** (in its own design the presence track can strand). `updatePresenceActivity()` is gutted to a no-op — in-chat presence activity ("GROUP"/"CHAT" states) is a feature regression. The `typingUsers` combine merges the rejected Realtime flow with the Firestore field. Only the peer-plumbing hunk (above) is worth extracting. |
| `chat/ChatDetailScreen.kt` (rest of file) | ❌ **REJECT** | Rewrites the chat-header nameplate: main's rich treatment (full edge→mid→center gradient box, border, and the **CRIMSON exception that lets protected admins 10001/10002 show a CRIMSON nameplate**) is replaced by a flat `Surface` at 0.24 alpha that hides CRIMSON for everyone, admins included. The "يكتب الآن" glow loses the verification-glow path and real intensities, forcing the peer's neon or a hard-coded `"CYAN"` at fixed 0.85. This is a visual regression of a surface the owner has repeatedly reviewed. (Typing subtitle now reads the rejected VM flow; the `markRead` call-site guard duplicates logic the VM already owns.) |

### The REST / subscription cluster — ALREADY-HAVE (main's Studio-1 merge is equal or better)

| File | Verdict | Detail |
|---|---|---|
| `data/repository/FirestoreRest.kt` | **ALREADY-HAVE** | ZIP renames `private fun fieldValue` → `internal fun buildFieldValue` (only to make it testable) and re-implements `setDocument` / `deleteDocument` / `listDocumentIds` / `commitBatchDeletes` with **different signatures** (Boolean instead of main's Int HTTP codes; a separate `patchDocument` instead of main's `setDocument(merge = true)`). Main already has all four verbs from the Studio-1 merge, integrated with its call sites; ZIP's versions would break them. ZIP's only genuine extras are pagination inside `listDocumentIds` (main caps at one 300-doc page) and chunking inside `commitBatchDeletes` — both marginal, neither worth a signature-breaking swap. Float→`doubleValue` serialization is identical in both (already in main). |
| `data/repository/UserRepositoryImpl.kt` (REST/subscription parts) | ❌ **REJECT** | Deletes main's `setDocWithRestFallback` / `deleteDocWithRestFallback` helpers (which correctly rethrow `PERMISSION_DENIED` instead of masking it with a REST retry) and re-inlines ad-hoc SDK-then-REST fallbacks at each site against ZIP's incompatible `FirestoreRest` signatures. `refreshSubscriptionRequests()` returns `Result<Unit>`, **drops the admin-permission guard** (`hasAnyAccess()`/`isSuperAdmin()` check present in main), drops the cache fallback, and pushes results into a `_manualSubscriptionRequests` flow whose merge rule ("manual wins if its size ≥ live size") can resurrect stale/deleted requests over the live listener. The audit-log cleanup rewrite caps its loop at 25 rounds and falls back to REST only once. Every one of these is a step back from the merged Studio-1 implementation. |
| `admin/AdminVerificationScreen.kt` (subscription parts) | ❌ **REJECT** | Removes main's `_refreshedSubscriptionRequests` merge (refreshed list merged by requestId under the live list) and calls the regressed `Result<Unit>` refresh instead — inseparable from the two REJECTs above. |

### Stories cluster — ❌ REJECT (a design r14 explicitly decided against)

| File | Verdict | Detail |
|---|---|---|
| `stories/StoriesScreen.kt` | ❌ **REJECT** | `markViewed` now only queues the story id in a `pendingViewedStoryIds` set; the write happens on viewer dispose / `onCleared` via a detached `batchFlushScope`. r14 deliberately rejected deferring story views to screen-close: it delays the owner's **live** viewer list and loses views entirely if the process dies before the flush. |
| `data/repository/StoryRepositoryImpl.kt` | ❌ **REJECT** | `markStoriesViewedBatch` adds a session-level viewed-set and a 5-min viewer-meta cache and batches commits — but introduces a correctness regression: if the uid is already in `viewerIds` it `continue`s and **never creates a missing `viewers/{uid}` doc**, whereas main heals exactly that partial state (array entry present, viewer doc missing → owner's viewer list loses the entry). The viewer-meta cache idea is extractable, but not at the cost of the heal. |

### Contacts cluster — ALREADY-HAVE / one small TAKE

| File | Verdict | Detail |
|---|---|---|
| `contacts/ContactsViewModel.kt` | **ALREADY-HAVE** | Replaces r14's `ContactsSyncGuard` (hash fingerprint + 60 s freshness) with an inline sorted-hash signature and a **15-minute** skip window — *longer* staleness than main, against the owner's live-contacts requirement. Its skip-path re-derives matches from cache (main's guard path just clears the spinner; the live listeners cover freshness) and its `force = true` at mutation sites are cosmetic equivalents. Nothing to take. |
| `contacts/NewChatContactsScreen.kt` | **ALREADY-HAVE** | Renames `pendingAddContact` → `pendingOpenAddContact` (main already auto-opens the add dialog after the WRITE_CONTACTS grant — Studio-1 merge). Its permission effect now syncs only on a not-granted→granted *transition* and would miss the already-granted-on-open case main handles. The phone-field placeholder (`01012345678 / +201012345678`) is a nicer hint but trivial. |
| `contacts/PhoneContactsHelper.kt` | ✅ **TAKE (small)** | Two genuine micro-fixes to the writable-account fallback for contact inserts: `findWritableAccount()` now scans **all** existing raw-contact accounts and **skips WhatsApp accounts** (inserting into a WhatsApp account is a real failure mode) before falling back to `AccountManager`, where main takes only the first account found; and the stored-number verification gains a `wantedDigits.length >= 9` guard before the `endsWith(takeLast(9))` match, preventing false-positive "landed" verdicts for very short numbers. Self-contained, low-risk. (It also drops a round-6 comment block — cosmetic.) |

### Calls — ALREADY-HAVE

| File | Verdict | Detail |
|---|---|---|
| `data/repository/CallRepositoryImpl.kt` | **ALREADY-HAVE** | Pure refactor of r14's own work: terminal-status SDP scrub (`offerSdp`/`answerSdp` cleared in the same write, call doc kept as history) and the candidates-subcollection batch-delete loop extracted into `cleanupCallCandidates()`. Behavior identical to main. |
| `calls/WebRtcCallManager.kt` | **ALREADY-HAVE** | Main already contains Studio-1's audio ordering (focus + `MODE_IN_COMMUNICATION` before the audio track) and the route re-pin after ICE connects. ZIP goes one step further (route selection before track creation; a `reassertActiveAudioRouting()` that also syncs mic-mute) — self-consistent (`setAudioRoute` internally requests focus and sets the mode, ZIP lines 827–828), but voice calls are **device-confirmed working** in main and this path cannot be verified here. Marginal, unverifiable, highest-sensitivity file in the app: not worth the risk. |

### Avatar backing — ❌ REJECT

| File | Verdict | Detail |
|---|---|---|
| `presentation/components/WesalComponents.kt` | ❌ **REJECT** | The entire diff is one line in the **unframed**-cutout backing gradient: final stop `palette.surface` → `palette.surface.copy(alpha = 0.96f)`. The spec requires an **opaque** backing; 0.96 alpha is a small but gratuitous step away from it with no stated benefit. The framed branch (frame-coloured glow disc) is untouched — no framed-geometry regression, but also nothing to take. |

---

## 4. `R14UpgradesTest.kt` (NEW test file, 229 lines) — ⚠️ PARTIALLY VALID; take only in reduced form

Four sections:

1. **FirestoreRest Float→`doubleValue`** (incl. nested maps/lists) — ✅ **Valid against current main.** Main's `FirestoreRest` already serializes `Float` as `doubleValue` (line 75) — but the function is `private fun fieldValue` in main, so the test as written (`FirestoreRest.buildFieldValue(...)`) **does not compile against main** without ZIP's rename. The assertions themselves are correct and worth having if the rename is ever taken.
2. **PresenceThrottlePolicy** — ❌ Tests a class main does not have (main: `PresenceWriteGate`, already covered by `ScalingPassLogicTest`). Assertions are correct *for the ZIP class*; invalid against main.
3. **SupabaseTypingPresenceProtocol** — ❌ Tests the rejected typing client. The reducer assertions (presence_state/diff, self-exclusion, topic mismatch → null) are internally correct, but the class must not land.
4. **AdminUserFilter deleted-exclusion** — ✅ **Valid against current main.** `AdminUserFilter.matches(u, now)` exists in main with the same deleted-exclusion semantics for the tabs asserted (DELETED includes soft/permanent-deleted; ALL/ONLINE/VERIFIED exclude them). This section compiles and passes against main as-is and covers behavior that currently has no test. (Note: main's `NEW_*`/`BANNED` branches do not exclude deleted accounts while ZIP's filter does — the test only asserts exclusion across all non-DELETED filters via `entries.forEach`, which would **fail against main** for BANNED/NEW_TODAY/etc. if a deleted user also matched those predicates; in the test's fixtures the deleted users have `isBanned = true` for softDeleted — so the BANNED assertion `assertFalse` would fail against main's filter. Take this section only after aligning that one expectation, or after adopting ZIP's early-return filter shape without its TTL regression.)

Also note: the test's use of `org.json` on the JVM is fine — main's `app/build.gradle.kts` already has `testImplementation("org.json:json:20240303")` (round 11).

**Verdict: do not take as-is.** Worth salvaging: section 4 (with the BANNED/NEW_* expectation aligned) and section 1 (only if the `buildFieldValue` rename is taken for testability).

---

## 5. Framed-photo spec — what main still lacks (call-out)

The one place Studio-2 genuinely advanced the framed-photo spec is the **plumbing gap** described in §3: main's `ChatPreview` never carried the peer's `photoUserFramed` flag, so at the chat-list rows, the chat-detail header, and the camera-share picker, a user-framed peer photo could not be rendered through the unified `isUserFramed` geometry (and in CameraHub the frame didn't render at all). Studio-2's fix — model fields + repository plumbing (including the official-owner identity) + the three call sites + the admin grant-preview line — is exactly shaped to close that gap and touches **no** geometry code (`WesalComponents` framed branch, `FrameGlowDisc`, clearance 0.03 all untouched). This is the highest-value take in the ZIP. Nothing else in the ZIP bears on the framed-photo spec; its one `WesalComponents` line (§ Avatar backing) is a slight move *away* from the opaque-backing spec and is rejected.

## 6. Invariant audit (r13/r14)

- **ErrorCopy as sole error surface:** no ZIP hunk surfaces raw exception text to the UI. ✅ held.
- **SubscriptionGrantLogic grant-first ordering:** untouched by the ZIP. ✅ held. (The subscription *request* regressions in §3 are a different code path.)
- **Framed-avatar geometry:** geometry code untouched; plumbing improves conformance (§5). ✅ held / improved.
- **r14 scaling gates:** ❌ **violated by design** — ZIP removes/replaces all four gates (`PresenceWriteGate` → duplicate policy + reinstated `presence` writes; `TypingSignalGate` → per-keystroke sends over a new channel; `ReadReceiptBatcher` → 10-s timestamp check with no exit flush; `ContactsSyncGuard` → 15-min inline signature). This is the single largest reason the ZIP cannot be taken wholesale: it is an r13-based re-implementation of the scaling pass that r14 already shipped in stronger form.
- **Phone-gate contract:** no phone-verification files differ; Supabase `verified_phones` authority and `phoneHash = sha256(E.164)` untouched. ✅ held.

---

## 7. Bottom line — what is worth taking, in priority order

1. **`supabase/functions/ai-assistant/index.ts`** — take the source verbatim (12 s per-model `AbortSignal.timeout`, 40 s total budget, chain order preserved). Deploy stays blocked on the owner's Supabase token.
2. **The framed-photo plumbing cluster (extracted hunks only):** `WesalModels.kt` (2 fields) → `ChatRepositoryImpl.kt` plumbing hunks (mapper locals + `OwnerAdminIdentity.photoUserFramed`) → `ChatsListScreen.kt` (whole file) → `CameraHubScreen.kt` (whole file) → `ChatDetailViewModel.kt` plumbing hunk → `ChatDetailScreen.kt` single `isUserFramed` line → `AdminVerificationScreen.kt` single `isUserFramed` line. Do **not** take the host files wholesale.
3. **`ChatRepositoryImpl.kt` batched delivery acks (optional, careful extraction):** ZIP replaces main's per-message `doc.reference.update("status", DELIVERED)` inside the message mapper with one throttled, chunked (400) batch per snapshot that also stamps `lastMessageStatus` once. This is a real further write reduction beyond r14 — but it must be ported *without* removing r14's `lastMessageStatusThrottleMs` semantics blindly and *without* the typing-client constructor parameter. Worth a deliberate follow-up, not a copy-paste.
4. **`PhoneContactsHelper.kt`** — take the `findWritableAccount()` WhatsApp-skip scan + the `length >= 9` match guard.
5. **`R14UpgradesTest.kt` section 4 only** (AdminUserFilter), after aligning the BANNED/NEW_* deleted-exclusion expectation with main's filter (or adopting ZIP's early-return filter shape separately from its TTL regression).

**Everything else: ALREADY-HAVE (main's r14/Studio-1 versions are equal or better) or REJECT (presence-write reinstatement, 75 s freshness revert, Supabase-Realtime typing replacement, story-view deferral, subscription-refresh signature/guard regressions, header nameplate simplification, 0.96-alpha backing). The ZIP must not be merged wholesale — it is an r13-based parallel implementation of work r14 already shipped.**
