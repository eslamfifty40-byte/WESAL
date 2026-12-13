# WESAL — Final Review (pre-delivery)

Date: 2026-11-27. Scope: every uncommitted change in the working tree (34 modified files + 2 new files) vs git HEAD, cross-checked against the spec (~/workspace/user/files/_____________0_ok03.md), AUDIT.md, FIXLOG_P0.md and FIXLOG_P2.md. Method: three parallel read-only reviewers (calls/messaging/auth; admin/profile/settings; resources/rules) + coordinator checks (brace/paren balance for all changed .kt files, XML parsing, PNG inspection, identity-file diff check). No Gradle run (no Java/Android SDK in this VM) — compile verification must come from GitHub Actions `build-apk.yml` after the push.

## Verdict: READY TO PUSH — with the conditions below

The review found **1 compile blocker and 3 significant defects; all were fixed during this review** (see "Fixes applied during review"). After those fixes, no known compile blockers remain at static-review level.

Conditions / non-negotiables for the push and delivery:
1. The final commit MUST include the two new files (`wesal_frame_royal_admin_1536.png`, `values-v31/themes.xml`) — the code references the drawable; without it CI fails on an unresolved `R.drawable`.
2. `hidden_audit/` and `preview_royal_frame_1536.png` MUST be excluded from the commit (not app files).
3. "Ready to push" ≠ "ready for users": delivery still requires (owner steps, already logged) — GitHub Actions build actually passing, Firebase console deployment + Rules Playground compile check of `WesalAndroid/firestore.rules` and `storage.rules`, TURN credential rotation/secrets, and real-device acceptance tests (spec §§14–15).

## Fixes applied during this review (small, obvious defects only)

1. **COMPILE BLOCKER — `admin/AdminVerificationScreen.kt`:** duplicate `@Composable` annotation on `AdminSupportTicketsSection` (Composable is not repeatable → compile error). Removed one.
2. **MAJOR (Compose runtime) — same function:** `remember` calls were conditional (list branch vs thread branch), risking slot-table corruption when switching list ↔ thread. Hoisted `statusFilter` and `replyText` state unconditionally to the top of the function (reply keyed on `selectedTicketId`); the filtered list is now a plain computation.
3. **MAJOR (logic) — `data/repository/ChatRepositoryImpl.kt`:** the REST send fallback only triggered on timeout, not on a commit exception (`withTimeoutOrNull` doesn't convert exceptions). Both `sendTextMessage` and `sendLocationMessage` now treat a throwing commit as not-committed so the fallback runs. (FIXLOG_P0 B4's "timeout/failure" wording is accurate only after this fix.)
4. **MAJOR (logic) — same file, both functions:** the idempotency guard treated `documentExists() == null` (inconclusive) as "not landed", so a landed-but-unconfirmable batch could be re-committed via REST, double-incrementing unread counts. Now an inconclusive check fails the send (message stays in the outbox and retries with the same message id) instead of risking a double commit.
5. **MINOR — `calls/WebRtcCallManager.kt`:** `startSession()` never reset `_iceConnectionState` (stale CLOSED from the previous call could trigger a spurious restart). Now reset to NEW alongside `_connectionState`.
6. **MINOR — `profile/ProfileScreen.kt`:** removed the now-unused `WesalNameplateColorPreset` import left behind by the customization-card removal.

## Per-file results (34 modified + 2 new)

### OK — no issues
- `calls/CallActivity.kt`, `calls/IncomingCallActivity.kt` — ICE-restart wiring, generation-based offer/answer handling, notification cancel before ring; all references resolve.
- `authentication/AuthViewModel.kt` — `authCall{}` 45s ceiling applied at all five claimed sites; timeout path clears `isLoading`.
- `data/repository/AuthRepositoryImpl.kt` — `awaitBounded()` and all FIXLOG C1 bounds verified; read-back fallback type-checks against `WesalUser`.
- `data/repository/FirestoreRest.kt` — `documentExists()` sound (200/404/other→true/false/null).
- `chat/ChatDetailViewModel.kt` — outbox enqueue-before-send, echo dedup by messageId, SENDING/FAILED states as logged. Minor UX note: a sent message can briefly vanish between echo removal and the server snapshot arriving.
- `chat/ChatsListViewModel.kt`, `chat/ChatsListScreen.kt` — single shared chats source + retry; LOADING/ERROR/READY empty-state branches; FLAG_SECURE only while hidden view is unlocked.
- `contacts/ContactsViewModel.kt` — device contacts render with an error banner when the WESAL lookup fails; matches FIXLOG D2.
- `core/util/Constants.kt` (`CHANNEL_CALLS_AUDIBLE`), `core/util/WesalIdUtils.kt` (`isSpecSearchNumericId`, additive, one call site).
- `data/local/UserPreferencesDataStore.kt` — outbox API builds on the existing per-uid JSON pattern; `OutboxSendGuard` mutex consistent at both call sites.
- `domain/model/WesalModels.kt` — `PendingOutboxMessage` (@Serializable, all defaults), `CallRecord` ICE fields additive, `ChatListSyncState` consistent.
- `domain/repository/WesalRepositories.kt` — every new/changed interface member has exactly one implementation; no test fakes implement these interfaces, so no test-source break.
- `notifications/WesalFirebaseMessagingService.kt` — exactly-one-ringing-source logic as logged; `canUseFullScreenIntent()` (API 34) guarded for compileSdk 35 / older SDKs.
- `presentation/WesalNavHost.kt` — uid→uid back-stack reset compiles and excludes login/add-account routes.
- `presentation/components/WesalComponents.kt` — framed-avatar 1.14 zoom removal; branch types still unify to `Modifier`.
- `presentation/components/WesalVerifiedMark.kt` — `when (sealType.shape)` exhaustive over all 6 shapes; geometry legal.
- `core/util/WesalFrameCatalog.kt` — seal-shape assignments match FIXLOG §6.1; `shape` is a defaulted last enum param so older entries compile. (Asset-commit caveat under Conditions.)
- `core/util/WesalFrameLibrary.kt` — admin frame resolve now uses the same 1536 asset + measured aperture (0.396 / 0.496) as the default customer frame.
- `profile/AccountShareScreen.kt` — QR scanner wired (`WesalQrScannerDialog`, save/share helpers resolve exactly). Minor: a non-WESAL QR without `id=` is routed to invite landing (shows not-found) instead of the "not a WESAL account" toast — misleading path, no crash.
- `settings/SettingsScreen.kt` — no customization surface remains; switch/sign-out timeouts type-correct.
- `groups/GroupsScreen.kt` — search wrapped in `runCatching` for the new throwing `searchUsers`.
- `data/repository/UserRepositoryImpl.kt` — `setAccountNameplateColor` follows the `setAccountIcon` pattern (permission check, protected-admin guard, audit log); `updateSelfCustomization` repo guard requires numeric ID ∈ {10001, 10002} for nameplate/icon changes; search rework matches FIXLOG §4. Minors: colour key not validated against preset entries (falls back to CRIMSON at render; follows house pattern); "reset" writes "" which maps back to CRIMSON — same as default grant.
- `data/repository/CallRepositoryImpl.kt` — restart-offer transactions correct. Minor: they return `Result.success` even when they no-op (missing/finished call), and use unbounded `.await()` — CallActivity can believe a restart was signalled when nothing was written.
- `WesalApplication.kt` — `clearPersistence()` removal complete (no remaining callers); audible channel; uid-change cache clearing; outbox flush. Minor: flush is marked done before it runs, so a mid-flush failure isn't retried until a chat is opened (per-chat restore covers it).
- `AndroidManifest.xml` — only adds legacy `BLUETOOTH`/`BLUETOOTH_ADMIN` (maxSdk 30); XML parses; no package/theme change.
- `firebase/functions/src/index.ts` — dead `hiddenChatIds` branch removed cleanly, no dangling references; local `tsc` shows only missing-`node_modules` errors (no syntax/type errors in changed code). Documented trade-off: hidden-chat push payloads carry title/body; suppression is client-side, as FIXLOG §8 chose deliberately.
- `firestore.rules` — braces 85/85, parens balanced. `isCurrentlyBanned()`: missing doc/field ⇒ NOT banned (no lock-out of legacy users); `users` collection intentionally ungated so a banned user can read their own status; super admins exempt (moderators are not — a banned moderator loses gated paths). Gated: chats, messages, groups, stories (delete not gated), calls + candidates. NOT gated (deliberate per diff comment, confirm against §10.3 intent): channels, contact_requests, events, scheduled_calls, broadcast_lists, stories/viewers.
- `storage.rules` — braces 63/63. New paths (`images|videos|voices|audios|documents/{chatId}`, `stories_audio/{userId}`, `chat_wallpapers`) verified to match the exact paths the code writes. Low note (pre-existing pattern, not a regression): chat-media paths have no participant check and any signed-in user can delete — mirrors existing `chat_media` style; Storage rules cannot check the named Firestore DB.
- NEW `res/values-v31/themes.xml` — parses; platform splash attributes correct (transparent icon + icon background, background = app background, duration 0, same post-splash theme).
- NEW `res/drawable-nodpi/wesal_frame_royal_admin_1536.png` — 1536×1536 RGBA with real transparency (alpha extrema 0–255), 2.6 MB.

### Fixed during review (were ISSUE)
- `admin/AdminVerificationScreen.kt` — blocker + major above. Everything else in the file verified: support-tickets section/VM/router, nameplate grant tab and dialog signature, §11 draft-theme live preview.
- `data/repository/ChatRepositoryImpl.kt` — majors above. Compile side clean; `clientMessageId` default keeps all existing call sites valid.
- `calls/WebRtcCallManager.kt` — minor above. DI constructor param safe (no manual instantiation); FIXLOG A1/A3 claims match code.
- `profile/ProfileScreen.kt` — minor above. Admin-only rule verified: self-service card and its ViewModel helper fully deleted, zero remaining callers; read-only note only.

### Programmatic sanity (coordinator)
- Brace/paren/bracket balance: **0/0 for every changed .kt file** (before and after review fixes). No duplicate imports found.
- XML: AndroidManifest.xml and values-v31/themes.xml parse. No .json files changed.
- Every R.* reference added by the diff resolves to an existing resource (`wesal_frame_royal_admin_1536`, `channel_calls_name`, plus pre-existing ones re-checked).

## Spec cross-check (§§1–13 + owner extras)

| Spec item | Status | Note |
|---|---|---|
| §1 Messaging, delivery states, sync | Done in code | Atomic batch + timeout + REST fallback (corrected in review), SENDING echo, persisted outbox. §1.5 camera was already implemented (audit). |
| §2 Calls, audio routing, ringing, notifications | Done in code | Real ICE restart, single-source ringing + audible fallback, tone channels. **Partial at deployment level:** TURN depends on owner-supplied CI secrets; without them builds are STUN-only (now surfaced in UI/logs, not silent). |
| §3 Accounts, switching, sessions | Done in code | Bounded auth path, in-place switch, NavHost uid→uid reset, cache separation. Remainder: `deleteAccountPermanently` still has unbounded reads (not a login path; noted in FIXLOG P0). |
| §4 Contacts & search | Done in code | Registered-first sections were already correct; lookup bounded + errors surfaced; search exact-only 10000–100000, 5×120 pagination. Deliberate exception: invite/QR resolvers keep the wider range so existing IDs up to 1,000,000 are not stranded (lose-nothing). |
| §5 Profile, cover, frames | Done in code | Cover/avatar upload→Storage→DB→server read-back verified. Remainder (deliberate): small base64 fallback if Storage upload fails, kept until deployed storage rules are owner-verified. |
| §6 Badge shapes, neon, ID | Done in code | Per-type seal shapes rendered everywhere via `WesalVerifiedMark`; other §6 items were already implemented (audit). |
| §7 QR | Done in code | Scanner wired to invite landing with deleted/hidden/not-found handling; payload carries only the public ID link. |
| §8 Hidden chats | Done in code | Password-via-search unchanged; FLAG_SECURE while unlocked; dead server branch removed honestly. Trade-off: push payload content suppression is client-side only. |
| §9 Admin & requests | Done in code | Support tickets UI wired end-to-end (was the gap); verification/reports paths verified already working. |
| §10 Ban / delete | **Partial** | Rules gate chats/groups/stories/calls immediately; users collection readable for own status. Not possible in repo code alone: ID-token revocation / custom claims (needs a deployed backend), and channels/contact_requests/events remain ungated. |
| §11 Themes | Done in code | Central config reaches all devices (verified) + admin live preview added. |
| §12 Broadcast / groups / privacy | **Partial** | Group-add privacy enforced in both client paths (verified). Server-side: rules cannot express per-member privacy checks — needs a callable backend function. |
| §13 Performance / loading / cache | Done in code | Chats-list LOADING/ERROR/retry from the real listener state; legacy Bluetooth permissions; versionCode left at 1 (owner's call). |
| Owner extra: royal frame for everyone, same dimensions | Done in code | Default all-customers frame + admin frame both use the 1536×1536 asset, aperture 0.396/0.496, zoom hack removed. **Commit must include the PNG.** |
| Owner extra: customization admin-only (10001/10002) | Done in code | Picker removed from ProfileScreen (Settings never had it), repo-level guard added, grant path completed in admin panel (frame/icon/neon/nameplate colour). |
| Owner extra: splash — no icon, straight to home | Done in code | values-v31 platform theme: transparent icon, background = app background. Android's starting window itself cannot be removed (platform constraint, logged). |
| §§14–15 Acceptance tests | Not done — cannot be | Require two real devices, OEM skins, Android 12+ splash check, banned-account test user. Owner step. |
| §16 Build & delivery | Not run locally | No Java/Android SDK in this VM. Must be proven by GitHub Actions `build-apk.yml` on the push; do not claim BUILD SUCCESSFUL before that. |

### Claims in the logs that the code did NOT fully support (corrected)
- FIXLOG_P0 B4 "falls back on timeout/failure" — was timeout-only; fixed in review (item 3 above). The B4 idempotency claim also overstated the null case; fixed (item 4).
- FIXLOG_P2's closing "cross-references checked by grep" missed the duplicate `@Composable` blocker and the conditional-`remember` defect in its own new admin section; both fixed in review.
- All other FIXLOG P0/P2 claims checked by the reviewers matched the code.

## Nothing lost — confirmation
- **No files deleted vs HEAD** (`git diff --name-status` shows only modifications; 2 additions are new files).
- `google-services.json` unchanged (not in diff/status); Firebase project `idyllic-axon-mw1rw` untouched; package `com.wesal.messenger` unchanged (build.gradle.kts not in diff; Manifest diff has no package change).
- Root-level Sabq files untouched: repo-root `firestore.rules`, `storage.rules`, `functions/`, `firebase.json` show no diff. (Changed rules/functions are WESAL's own under `WesalAndroid/`.)
- Intentional removals are all logged: `clearStuckWriteQueueOnce()/clearPersistence()` (P0 B6), ProfileScreen self-customization card + `ProfileViewModel.updateSelfCustomization` (P2 §B), dead `hiddenChatIds` function branch (P2 §8). No feature removed without a logged replacement/guard.
- Backups intact: git branch `backup-original-main-2026-11-26`, `~/workspace/backups/WESAL_before_full_fixes_2026-11-26.tar.gz`.

## Exact file list for the final commit (36 app files)

Modified (34):
- WesalAndroid/app/src/main/AndroidManifest.xml
- WesalAndroid/app/src/main/java/com/wesal/messenger/WesalApplication.kt
- WesalAndroid/app/src/main/java/com/wesal/messenger/admin/AdminVerificationScreen.kt
- WesalAndroid/app/src/main/java/com/wesal/messenger/authentication/AuthViewModel.kt
- WesalAndroid/app/src/main/java/com/wesal/messenger/calls/CallActivity.kt
- WesalAndroid/app/src/main/java/com/wesal/messenger/calls/IncomingCallActivity.kt
- WesalAndroid/app/src/main/java/com/wesal/messenger/calls/WebRtcCallManager.kt
- WesalAndroid/app/src/main/java/com/wesal/messenger/chat/ChatDetailViewModel.kt
- WesalAndroid/app/src/main/java/com/wesal/messenger/chat/ChatsListScreen.kt
- WesalAndroid/app/src/main/java/com/wesal/messenger/chat/ChatsListViewModel.kt
- WesalAndroid/app/src/main/java/com/wesal/messenger/contacts/ContactsViewModel.kt
- WesalAndroid/app/src/main/java/com/wesal/messenger/core/util/Constants.kt
- WesalAndroid/app/src/main/java/com/wesal/messenger/core/util/WesalFrameCatalog.kt
- WesalAndroid/app/src/main/java/com/wesal/messenger/core/util/WesalFrameLibrary.kt
- WesalAndroid/app/src/main/java/com/wesal/messenger/core/util/WesalIdUtils.kt
- WesalAndroid/app/src/main/java/com/wesal/messenger/data/local/UserPreferencesDataStore.kt
- WesalAndroid/app/src/main/java/com/wesal/messenger/data/repository/AuthRepositoryImpl.kt
- WesalAndroid/app/src/main/java/com/wesal/messenger/data/repository/CallRepositoryImpl.kt
- WesalAndroid/app/src/main/java/com/wesal/messenger/data/repository/ChatRepositoryImpl.kt
- WesalAndroid/app/src/main/java/com/wesal/messenger/data/repository/FirestoreRest.kt
- WesalAndroid/app/src/main/java/com/wesal/messenger/data/repository/UserRepositoryImpl.kt
- WesalAndroid/app/src/main/java/com/wesal/messenger/domain/model/WesalModels.kt
- WesalAndroid/app/src/main/java/com/wesal/messenger/domain/repository/WesalRepositories.kt
- WesalAndroid/app/src/main/java/com/wesal/messenger/groups/GroupsScreen.kt
- WesalAndroid/app/src/main/java/com/wesal/messenger/notifications/WesalFirebaseMessagingService.kt
- WesalAndroid/app/src/main/java/com/wesal/messenger/presentation/WesalNavHost.kt
- WesalAndroid/app/src/main/java/com/wesal/messenger/presentation/components/WesalComponents.kt
- WesalAndroid/app/src/main/java/com/wesal/messenger/presentation/components/WesalVerifiedMark.kt
- WesalAndroid/app/src/main/java/com/wesal/messenger/profile/AccountShareScreen.kt
- WesalAndroid/app/src/main/java/com/wesal/messenger/profile/ProfileScreen.kt
- WesalAndroid/app/src/main/java/com/wesal/messenger/settings/SettingsScreen.kt
- WesalAndroid/firebase/functions/src/index.ts
- WesalAndroid/firestore.rules
- WesalAndroid/storage.rules

New (2) — MUST be added:
- WesalAndroid/app/src/main/res/drawable-nodpi/wesal_frame_royal_admin_1536.png
- WesalAndroid/app/src/main/res/values-v31/themes.xml

EXCLUDE from the commit:
- hidden_audit/ (AUDIT.md, FIXLOG_P0.md, FIXLOG_P2.md, REVIEW.md)
- preview_royal_frame_1536.png (repo root)
