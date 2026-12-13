# REVIEW — Round 4, Pass 2 (server side + global integrity)

- **Date:** 2026-11-27 · **Base:** HEAD `751ebfe`, full uncommitted working tree (`git diff 751ebfe` + untracked files).
- **Scope:** `WesalAndroid/firestore.rules` (full diff), `WesalAndroid/firebase/functions/src/index.ts` (new callables), client wiring for §10.3/§12.5, gradle/DI, global integrity (Sabq files, secrets, tests, storage.rules, firebase.json).
- **Method:** READ-ONLY. Every fixlog claim below was re-verified against the tree (diffs read in full; client call sites grepped/read independently). No code was edited.

---

## BLOCKER

**None in this pass's scope.**

---

## MAJOR

### M1 — The `banned` claim arm never expires a TEMPORARY ban (rules semantics regression vs round 3)
- **Evidence:** `WesalAndroid/firestore.rules`, `isCurrentlyBanned()` (≈:99-122): the claim arm is `request.auth.token.get('banned', false) == true` with **no** `banType`/`banExpiresAt` condition, OR-ed with the doc arm. The function stamps both fields into the claims (`firebase/functions/src/index.ts`, `setUserBanState`: `claims.banType`, `claims.banExpiresAt` — permanent ⇒ `banType='PERMANENT'`, `banExpiresAt=0`; client passes real millis for temporary bans, `UserRepositoryImpl.kt:2819-2824`), but the rules never read them.
- **Effect:** round-3 semantics say a temporary ban is active only while its numeric expiry is in the future (doc arm, preserved verbatim). Once functions are deployed and a temp-banned user's token refreshes during the ban, the claim arm keeps `isCurrentlyBanned()` true **forever after expiry** — on every gated surface (chats, channels, events, …) — until an admin manually unbans (the only path that strips the claim). The client-side ban assert reads the doc fields and would let the user in, so the app would admit them and then deny the gated reads/writes underneath: exactly the class of "logged in but everything fails" symptom this project has been fighting.
- **Fix (small, rules-only):** mirror the doc arm on the claim values:
  `token.get('banned', false) == true && (token.get('banType','') == 'PERMANENT' || (token.get('banExpiresAt', 0) is number && token.get('banExpiresAt', 0) > request.time.toMillis()))`.
- **Disposition:** must be fixed **before the rules deploy** (deploy is already gated: functions first, rules second). It is not a commit blocker — the code as committed is inert until both deploys happen, and the fix can ride the same pre-deploy edit.

---

## MINOR

### m1 — `changeGroupMembership` CONTACTS check is a superset of the client's
`index.ts` `hasAcceptedContactRequest` checks both `contact_requests` doc-id orders (`A_B`, `B_A`); the client's `areContactsAccepted` (`UserRepositoryImpl.kt:3852-3863`) checks only the deterministic sorted id (`deterministicRequestId`). The server can therefore allow an add the client pre-filter rejected only if an ACCEPTED doc exists under the non-deterministic id — a doc the client never writes. Benign; verdicts agree on every doc the system actually creates. (The function's behaviour matches the rules-level `areContactsAccepted` helper's intent.)

### m2 — Missing-user verdict divergence (server stricter)
Client pre-filter defaults a missing user doc to `GroupAddPrivacy.EVERYONE` → allowed (`GroupRepositoryImpl.kt:145`); the function rejects a missing doc as `NOT_FOUND`. If it ever triggers, the client surfaces its all-rejected Arabic error despite the pre-filter having passed the candidate. Fail-safe direction (server stricter); cosmetic only.

### m3 — `setUserBanState` protected-admin guard: indirect UID coverage; unban doesn't revoke
The ban guard checks target `numericId ∈ {10001, 10002}` and super-admin **emails**, but not `SUPER_ADMIN_UIDS` directly. Coverage holds in practice (the two owner UIDs' docs carry those numericIds — allocated client-side, `UserRepositoryImpl.kt:486-497` — and their auth emails are the listed ones), and it mirrors the client's own guard (`UserRepositoryImpl.kt:2799`: `isProtectedAdminNumericId` + `isSuperAdminEmail`). Also: unban strips the claims but does not `revokeRefreshTokens` (spec-gaps §3 marks that optional; a refreshed token sheds the claim within ≤ ~1 h anyway). No action required.

### m4 — Pre-existing, unchanged by this diff (recorded for the coordinator, already flagged in FIXLOG_R4_D)
- `createGroup`'s initial-member write is still a client write and the groups **create** rule (unchanged) does not verify initial members' `groupAddPrivacy` — a modified client can create a group with arbitrary initial members. FIXLOG_R4_D deviation 2; follow-up row, not a round-4 regression.
- `groups/{groupId}/join_requests` still has **no match block** — the APPROVAL_REQUIRED flow's own subcollection writes remain default-denied (pre-existing). The new guard reads that path via `get()`/`exists()`, which bypass rules, so the guard itself works. FIXLOG_R4_D deviation 3.

### m5 — Test files updated, not deleted (pass-1 confirmation requested)
`AlphaBoundsTest.kt` and `FramedCutoutLayoutTest.kt` were modified (net test diff +139/−40 across both, plus new untracked `BanStateParseTest.kt`). The removed assertions encode the OLD behaviour that Impl A was mandated to change (the ≤0.92-area cutout verdict that rejected the owner's photo; the fixed 0.10 strip). This is replacement-to-new-spec, not deletion — but the "no test weakened" judgement on assertion strength belongs to pass 1 (avatar domain); flagged here so it is not silently waved through.

### m6 — Housekeeping: untracked `preview_royal_frame_1536.png` at repo root
Do not let it (or `hidden_audit/`) ride along in the round-4 commit accidentally. The two new source files (`PerfTrace.kt`, `BatteryExemptionCard.kt`) and `BanStateParseTest.kt` are legitimate round-4 additions.

### m7 — `groupMemberAdditionsAllowed`'s self-add arm is effectively unreachable (harmless)
The outer groups-update arms are: group-admin, or member self-removal only. So `added.hasOnly([request.auth.uid])` can fire only for an admin adding solely themself (a no-op). It is harmless defense-in-depth; the guard's real work is arms 1 and 3. No action.

---

## Verified clean (evidence-checked, not fixlog-trusted)

**firestore.rules**
- §10.1 coverage: `&& !isCurrentlyBanned()` added to read/create/update of `contact_requests` (:441-450), `channels` (:541-559), `channels/posts` (:563-568), `channels/posts/comments` read/create (:572-573; update remains `if false`), `channels/join_requests` (:584-590), `stories/{id}/viewers` read/create (:608-613; update/delete remain `false`), `events` (:655-657), `scheduled_calls` (:665-668), `broadcast_lists` (:710-712). Deletes keep their exact pre-round-4 conditions everywhere — the two combined lines (`scheduled_calls`, `broadcast_lists`) were split so delete is effect-identical. `reports` create remains deliberately ungated, now commented as the appeal channel (:635-637).
- Claim arm error-safety: `isCurrentlyBanned()` opens with `isSignedIn() &&`; exemptions (`isSuperAdmin` / `isNumericIdSuperAdmin` / `isActiveModerator`) precede both arms; `request.auth.token.get('banned', false)` defaults a missing claim to false and cannot match or error. Round-3 doc arm is verbatim; the numeric-ID anti-spoof protections on the users block are untouched by this diff (no users-block hunks).
- Groups hardening (`groupMemberAdditionsAllowed`, :146-156, AND-ed into the update rule :526) permits exactly what it must: group **creation** (separate create rule, untouched), **leave/self-removal** and all non-membership updates (added set empty), and an admin approving **exactly one** PENDING join-requester (added size 1 + `join_requests/{uid}` doc with `status == 'PENDING'` + `isGroupAdmin`). Any other direct addition is denied — the intended §12.5 posture, with the functions-first deploy order flagged in FIXLOG_R4_D.
- `banned_identifiers` split (`allow get: if isSignedIn()` / `allow list: if isAdminOrMod()`, :247-248) vs actual client reads — independently grepped: **every** client read is a single-doc get by exact hash id (`AuthRepositoryImpl.kt:127,132` canonical+legacy email, `:886` phone; `UserRepositoryImpl.kt:1195` phone). No list/query/listener read exists anywhere in the client. Writes unchanged (`hasModPermission('canManageUsersModeration')`). Agent G's pre-auth fail-open flag is real but pre-existing: the old rule was also `isSignedIn()`, so behaviour for signed-out checks is identical before and after.
- Message-create vs `serverTimestamp()` — Agent G's claim **independently verified**: `grep -c "timestamp" firestore.rules` = **0**; the `chats/{chatId}/messages` create rule (:502-510) checks only sign-in, ban gate, participation/official-chat branch and `senderId == request.auth.uid`. No timestamp comparison, no field allowlist → the sentinel and the new `clientTimestamp` key pass; the REST fallback's Long timestamp also passes.
- Syntax sanity: comment/string-stripped balance = braces 90/90, parens 456/456, brackets 30/30; 36 match blocks; the two `match /messages/{messageId}` blocks sit under different parents (`chats` :499, `support_tickets` :694) — legal, not duplicates. No other broadening anywhere in the diff (every hunk inspected; the only permission changes are the gates, the claim arm, the groups guard, and the get/list split).

**firebase/functions/src/index.ts**
- `setUserBanState` (:429): authorization parity confirmed — `verifyCanModerateUsers` = rules-super-admin (registry doc / owner UIDs / owner email, mirroring rules `isSuperAdmin`) OR active moderator with `canManageUsersModeration == true`, the same field rules `hasModPermission` reads (`firestore.rules:27-32`) and the exact client ban permission. Claims are **merged** (spread of `targetRecord.customClaims`), never overwritten; ban ⇒ claims + `revokeRefreshTokens`; unban ⇒ strips only the three ban keys. The function writes **no** Firestore fields and **no** audit entries — the client keeps both, so no duplicates.
- `changeGroupMembership` (:505): creator/admin-only (`creatorId` or `adminIds`, else `permission-denied`); per-candidate verdict mirrors the client's `filterAllowedGroupMembers` (`GroupRepositoryImpl.kt:136-158`) exactly — EVERYONE add, NOBODY reject, CONTACTS via `areContactsAccepted` semantics incl. its exceptions (super-admin caller; target `numericId == 10001` — `OWNER_NUMERIC_ID` is defined at `index.ts:17`); already-members are idempotent successes. Writes match the client's own sync byte-for-byte in effect: `groups.memberIds` arrayUnion + linked chat `participantIds` arrayUnion + `unreadCounts.{uid} = 0` (cf. `writeMembersDirectly`). Rejections carry `{uid, name, reason}` for the Arabic UI errors.

**Client wiring**
- `UserRepositoryImpl.notifyBanStateChanged` (:302-319): launched on a detached `CoroutineScope(SupervisorJob() + Dispatchers.IO)`, wrapped in `runCatching`, failures only `Log.w`. Called from `banUser` (:2819) and `unbanUser` (:2893) **after** their Firestore writes — the writes never await or depend on the callable. `banExpiresAt` is passed as Long millis (0 for permanent) → the function's `Number(...)` receives a real number, no NaN-claim risk from the real client.
- `GroupRepositoryImpl.addMembers` (:466-518): fallback to `writeMembersDirectly` (the pre-round-4 write, extracted unchanged) occurs **only** on `UNAVAILABLE` / `NOT_FOUND` / `UNIMPLEMENTED`; `PERMISSION_DENIED`, `UNAUTHENTICATED`, any other function error, and malformed/absent result data all surface as failures — a definitive function answer is never fallen back on. Partial adds succeed silently, all-rejected produces the existing Arabic error with server-returned names.
- Gradle/DI: `firebase-functions-ktx` added to `gradle/libs.versions.toml` and `implementation(libs.firebase.functions.ktx)` in `app/build.gradle.kts` (BOM-managed, consistent with the sibling firebase entries); `provideFirebaseFunctions()` is a `@Singleton` provider in `AppDiModule.kt`; both repositories receive `FirebaseFunctions` by **constructor injection only** (`GroupRepositoryImpl.kt:39`, `UserRepositoryImpl.kt:284`).

**Global integrity**
- Root-level Sabq files: `git diff 751ebfe -- firestore.rules storage.rules functions/ firebase.json` = **empty**. Untouched.
- `WesalAndroid/storage.rules`: not in `git status` — untouched (no diff intended or present). `WesalAndroid/firebase.json`: present and unmodified.
- Secrets: full-diff scan for API keys / `AIza` / TURN URLs / private keys / passwords — **nothing**. The only credential-adjacent matches are code identifiers (`SecretKey`, `hasHiddenChatsPassword`). The UIDs/emails newly constant-ised in `index.ts` duplicate values already present at HEAD in the same file (`SUPER_ADMIN_EMAIL` :16, owner UIDs :312-313) and in the client's `Constants` — owner account identifiers, not credentials. No TURN credential appears anywhere in the diff.

---

## Verdict

**SAFE TO COMMIT — 0 blockers in this pass's scope.**

One MAJOR (M1, temporary-ban claim expiry) must be fixed **before the rules are deployed** — it does not block the commit, because the claim arm is inert until both the functions deploy (stamps claims) and the rules deploy (reads them) have happened, and the deploy sequence is already gated functions-first. The seven MINORs are recorded observations/pre-existing follow-ups, none introduced as regressions by this diff beyond m1/m2's benign server-stricter divergences.
