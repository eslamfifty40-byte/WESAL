# STUDIO2_TAKES_REVIEW — cherry-pick of AI Studio account-2 "TAKE" items

- **Branch:** `studio2-takes`, from main `c25ed0a` (release v1.0.0-r14). NOT merged to main; no release published.
- **Source:** `~/workspace/user/files/wesal-nov-27-2026-9-27-08-pm_2_04xh.zip`, extracted at `/tmp/aistudio2/WESAL/WesalAndroid`.
- **Basis:** per-file verdicts in `hidden_audit/AISTUDIO2_REVIEW.md`. Only its TAKE items were ported; every hunk below was extracted surgically (the ZIP is r13-based, so host files were never copied wholesale except where the diff vs main proved the file differed by the take hunks and nothing else).
- **Branch diff vs main:** 9 files modified + 1 new test file (+115/−36 before this doc; see `git diff --stat main`).

---

## A. Framed-photo plumbing cluster — TAKEN (extracted hunks only; geometry untouched)

The gap (from AISTUDIO2_REVIEW §5): main's `ChatPreview` never carried the peer's `photoUserFramed` flag, so chat-list rows, the chat header and the camera-share picker rendered a user-framed peer photo through the wrong (`framedOpaqueZoom`) path — and CameraHub rendered no frame at all. The flag is now plumbed end-to-end. No geometry code (`WesalComponents` framed branch, `FrameGlowDisc`, head clearance 0.03) was touched — `WesalComponents.kt` has **zero diff** vs main.

| File | Hunk | Evidence |
|---|---|---|
| `domain/model/WesalModels.kt` | `ChatPreview` gains `peerNameplateColor: String = ""` and `peerPhotoUserFramed: Boolean = false` (defaulted, in-memory model only). | ZIP-vs-main diff for this file was exactly this hunk; file copied. |
| `data/repository/ChatRepositoryImpl.kt` | Preview mapper: two new locals; official-chat branch populates `peerPhotoUserFramed` from `OwnerAdminIdentity`; 1:1 branch populates both from the peer `WesalUser` (`peer.nameplateColor`, `peer.photoUserFramed`); both passed into the `ChatPreview` constructor. `OwnerAdminIdentity` gains `photoUserFramed: Boolean = false`, read from the owner doc's `photoUserFramed` field in `fetchOwnerAdminIdentity()`. | 5 small hunks, applied by hand; see branch diff. |
| `chat/ChatsListScreen.kt` | Message-request row: `isUserFramed = !isGroup && !isOfficialWesalChat && peerPhotoUserFramed`; main row: `isUserFramed = !chat.isGroup && chat.peerPhotoUserFramed`. | ZIP-vs-main diff was exactly these 2 lines; file copied. |
| `media/CameraHubScreen.kt` | Chat-picker avatar gains `frameId`, `frameExpiresAt`, `isCutout`, `isUserFramed` from the chat preview (previously no frame at all). | ZIP-vs-main diff was exactly this hunk; file copied. |
| `chat/ChatDetailViewModel.kt` | The one review-named hunk: preview enrichment adds `peerNameplateColor = peer.nameplateColor, peerPhotoUserFramed = peer.photoUserFramed`. | Single hunk; the ZIP's gate-deleting changes to this file were NOT taken (see REJECT confirmations). |
| `chat/ChatDetailScreen.kt` | The one review-named line: header avatar gains `isUserFramed = !isOfficialReadOnly && chat?.isGroup == false && (chat?.peerPhotoUserFramed == true)`. | +1 line; header nameplate/CRIMSON treatment untouched. |
| `admin/AdminVerificationScreen.kt` | The one review-named line: subscription-grant preview avatar gains `isUserFramed = user.photoUserFramed`. | +1 line; presence/online computations and the subscription-refresh merge untouched. |

## B. ChatRepositoryImpl batched delivery acks — TAKEN (careful port)

- **Before (main):** `mapAndDecryptMessage` fired a per-document `doc.reference.update("status", DELIVERED)` for every SENT incoming message it mapped, plus a 5 s-throttled chat-doc `lastMessageStatus = DELIVERED` stamp.
- **After (branch):** the mapper's per-document block is gone (replaced by an explanatory comment; the `rawStatus` val it shared with message construction is retained). `observeMessages` now collects the snapshot's pending refs once (sender ≠ me, ≠ `wesal_system`, status == SENT — the mapper's exact old condition) and calls the new `markMessageRefsDeliveredBatched(chatId, refs)` on IO: throttled to one run per 5 s per chat via the existing `deliveredThrottleMs` map, chunked at 400 updates per batch, with the `lastMessageStatus = DELIVERED` stamp riding the first chunk only.
- **r14 semantics preserved:** the 5 s throttle window that gated r14's identical `lastMessageStatus` stamps is the same window (same map, shared with the pre-existing `markIncomingMessagesDelivered`, which is unchanged); the stamp now fires only when a real SENT→DELIVERED transition exists in the snapshot — strictly fewer writes, same visible outcome. `ReadReceiptBatcher` (mark-as-READ batching in `ChatDetailViewModel`) is untouched, as are `TypingSignalGate` and `setTyping` (still the Firestore `typingUsers` update).
- **Cleanup:** the now-dead `lastMessageStatusThrottleMs` field and its `chatsFlow` clear() were removed (they existed only for the replaced mapper block).
- **NOT taken from the ZIP's version of this file:** the `typingClient` constructor parameter, `setTyping`/`observeTypingUsers` rerouting to Supabase Realtime, the `markChatAsRead` signature-guarded rewrite (`readAckSignatureByChat`), the `userCacheTtlMs` 20 s→120 s change, and the `observeAllChats` shareIn/caches rework — none are in the TAKE list.

## C. PhoneContactsHelper micro-fixes — TAKEN (ported into main's structure)

- `findWritableAccount(context)` added: scans **all** existing raw-contact accounts, **skips WhatsApp accounts** (`type.contains("whatsapp", ignoreCase = true)`), then falls back to `AccountManager`; the insert fallback now calls it instead of taking the first account found. `android.accounts.AccountManager` import added.
- Stored-number verification gains the `wantedDigits.length >= 9` guard before the `endsWith(takeLast(9))` match.
- **Deliberate deviations from the ZIP file (safer, behavior-equal):** main keeps its `insertIntoAccount` name and its internal `runCatching` around `applyBatch` (ZIP renamed it and moved the catch to call sites), keeps its `PhoneUtils.normalizeAsciiDigits(cleanPhone)` computation of `wantedDigits` (ZIP's `cleanPhone.filter` is equivalent because `cleanPhone` is already normalized), and keeps the round-6 comment block ZIP dropped.

## D. ai-assistant timeout — TAKEN verbatim (source only)

- `WesalAndroid/supabase/functions/ai-assistant/index.ts` replaced with Studio-2's version. The full diff vs main is exactly: `MODEL_TIMEOUT_MS = 12_000`, `TOTAL_DEADLINE_MS = 40_000`, a deadline loop that breaks when ≤1.5 s remains, `signal: AbortSignal.timeout(Math.min(MODEL_TIMEOUT_MS, remainingMs))` per attempt, model chain order unchanged (`gemini-3.5-flash` first), quota semantics preserved, plus one comment wording change.
- **Nothing was deployed.** Deploying remains blocked on the owner's `wesal-deploy` Supabase token.

## E. AdminUserFilter test — TAKEN in reduced, aligned form

- New file `app/src/test/java/com/wesal/messenger/AdminUserFilterTest.kt` — section 4 of the ZIP's `R14UpgradesTest.kt` only. (Filename deviation: a dedicated test class instead of the ZIP's `R14UpgradesTest` name, since the other three sections were not taken.)
- **Alignment (the one the review demanded):** the ZIP asserted deleted-exclusion across *every* non-DELETED filter via `entries.forEach`. Against main that fails: main's `BANNED` branch is `u.isBanned` only, and `NEW_*`/`ACTIVE_*` key off `createdAt`/`lastSeen` only — the ZIP's soft-deleted fixture (banned, created 60 s ago, seen 10 s ago) matches all of them in main. The ported test asserts exclusion exactly where main implements it (ALL / ONLINE / OFFLINE / VERIFIED / HIDDEN), DELETED inclusion/exclusion, and main's actual predicate-only behavior for BANNED / NEW_* / ACTIVE_* (documented in the test's KDoc).
- **Not taken:** section 1 (calls `FirestoreRest.buildFieldValue`, which is `private fun fieldValue` in main — would not compile), section 2 (tests `PresenceThrottlePolicy`, a class main does not have), section 3 (tests the rejected `SupabaseTypingPresenceProtocol`).

---

## REJECT list — confirmation that every item stayed out

Verified against the branch tree and `git diff main` after applying:

| Reject item | Status |
|---|---|
| `app/build.gradle.kts` changes (OkHttp dep, any version/SDK/packaging change) | ✅ **Byte-identical to main** (`git diff --quiet` clean; zero `okhttp` matches in either build file). Root `build.gradle.kts` also identical. |
| Supabase Realtime typing client (`SupabaseTypingPresenceClient.kt`, protocol, `observeTypingUsers`, VM/Screen typing reroutes) | ✅ No such file exists on the branch; `WesalRepositories.kt` zero diff; `setTyping` unchanged; `ChatDetailViewModel` keeps `TypingSignalGate` + `ReadReceiptBatcher` imports and logic. |
| Presence changes / gate reverts | ✅ `PresenceWriteGate.kt`, `TypingSignalGate.kt`, `ReadReceiptBatcher.kt`, `ContactsSyncGuard.kt` — **zero diff**. `WesalApplication.kt`, `UserRepositoryImpl.kt`, `MainViewModel.kt` — zero diff. No `presence/{uid}` writes reinstated; freshness window stays 360 s (AdminVerificationScreen's online computations untouched — its only change is the +1 `isUserFramed` line). No `PresenceThrottlePolicy.kt` file. |
| Story-view deferral to screen-close | ✅ `StoriesScreen.kt` and `StoryRepositoryImpl.kt` — zero diff; no `markStoriesViewedBatch`. |
| `refreshSubscriptionRequests()` signature change / admin-guard removal | ✅ `WesalRepositories.kt` and `UserRepositoryImpl.kt` — zero diff. |
| Chat-header nameplate simplification (CRIMSON exception) | ✅ `ChatDetailScreen.kt` diff is exactly +1 line (the `isUserFramed` header-avatar line); nameplate code untouched. |
| ErrorCopy / SubscriptionGrantLogic | ✅ Zero diff (neither file appears in the branch diff). |
| Constants.kt, firestore.rules, storage.rules, google-services.json, package name | ✅ Zero diff on all; `applicationId` untouched. |
| Phone-gate contract | ✅ No phone-verification files in the diff; Supabase `verified_phones` authority and `phoneHash = sha256(E.164)` untouched. |
| WesalComponents 0.96-alpha unframed backing | ✅ `WesalComponents.kt` — zero diff; opaque backing spec preserved. |
| ContactsViewModel 15-min sync guard / NewChatContactsScreen rename | ✅ Both files zero diff; r14 `ContactsSyncGuard` behavior intact. |
| WebRtcCallManager / CallRepositoryImpl refactors | ✅ Zero diff (device-confirmed call path untouched). |
| FirestoreRest signature swap (`buildFieldValue` rename etc.) | ✅ `FirestoreRest.kt` zero diff. |

## Deviations from the TAKE list (all deliberate, all listed)

1. **PhoneContactsHelper** was ported into main's existing structure rather than taking ZIP hunks literally (kept `insertIntoAccount`, its internal `runCatching`, the normalized `wantedDigits` computation, and the round-6 comment). The two approved behaviors — WhatsApp-skip account scan with AccountManager fallback, and the `length >= 9` guard — are identical.
2. **Test file name**: `AdminUserFilterTest.kt` instead of `R14UpgradesTest.kt` (only section 4 was taken; the ZIP name would imply the rejected sections exist).
3. **ChatRepositoryImpl**: removed the dead `lastMessageStatusThrottleMs` field + its `chatsFlow` clear() — required cleanup once the mapper block it served was replaced by the batched acks; no behavior change beyond item B itself.
