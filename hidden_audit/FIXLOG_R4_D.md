# FIXLOG — Round 4, Impl D: spec closures in RULES + FUNCTIONS (§10.1 · §10.3 · §12.5)

- **Date:** 2026-11-27 · **Base:** HEAD `751ebfe` + round-4 A/B/C working-tree changes (untouched by this batch).
- **Scope executed:** rows P0-6 (§10.1), P0-7 (§10.3, also closing §3.5's remainder), P0-8 (§12.5) from `ROUND4_SPEC_GAPS.md` §4, exactly as assigned.
- **Files changed (7):**
  - `WesalAndroid/firestore.rules`
  - `WesalAndroid/firebase/functions/src/index.ts`
  - `WesalAndroid/app/src/main/java/com/wesal/messenger/data/repository/UserRepositoryImpl.kt` (§10.3 client wiring only)
  - `WesalAndroid/app/src/main/java/com/wesal/messenger/data/repository/GroupRepositoryImpl.kt` (§12.5 client routing only)
  - `WesalAndroid/app/src/main/java/com/wesal/messenger/core/di/AppDiModule.kt` (FirebaseFunctions provider)
  - `WesalAndroid/app/build.gradle.kts` + `WesalAndroid/gradle/libs.versions.toml` (firebase-functions-ktx, BOM-managed — the client had **no** Functions SDK at all)

**Verification:** rules braces 90/90, parens 525/525, brackets 30/30, depth scans clean (one paren slip in the channels update rule was caught by the depth scan during editing and fixed). `index.ts` braces 138/138, parens 378/378. Kotlin files balanced; the +3 raw paren delta in `UserRepositoryImpl.kt` pre-exists at HEAD (parens inside string literals) and my diff is paren-neutral (verified by diff-text count). No tsc/Gradle in this environment — TS/Kotlin verified by inspection against the files' existing idioms.

---

## 1) §10.1 — Ban-gate coverage (`firestore.rules`)

The round-3 positive-ban semantics of `isCurrentlyBanned()` are unchanged; the gate (`&& !isCurrentlyBanned()`) was added to **read/create/update** of every still-ungated block, mirroring the already-gated blocks (chats/groups/stories/calls). Deletes keep their exact previous conditions everywhere — where a delete shared one `allow` line with gated verbs (scheduled_calls, broadcast_lists), the line was split so delete stays byte-equivalent in effect.

| Block | Rules lines (post-edit) | Gated verbs |
|---|---|---|
| `contact_requests` | :437 | read, create, update (delete unchanged). Note in code: `areContactsAccepted()` reads via `get()`, which bypasses read rules, so chat creation cannot break. |
| `channels` | :532 | read, create, update (delete unchanged) |
| `channels/posts` | :554 | read, create, update (delete unchanged) |
| `channels/posts/comments` | :564 | read, create (delete unchanged; update was and stays `false`) |
| `channels/join_requests` | :575 | read, create, update (delete unchanged) |
| `stories/{id}/viewers` | :599 | read, create (update/delete were and stay `false`) |
| `events` | :646 | read, create, update (delete unchanged) |
| `scheduled_calls` | :660 | read, create, update (combined line split; delete unchanged) |
| `broadcast_lists` | :705 | read, create, update (combined line split; delete unchanged) |

`reports` create remains **deliberately ungated** (a banned user must keep an appeal/report channel) — now documented in a comment at :630.

## 2) §10.3 — Token revocation + `banned` claim (functions + client + rules)

**Function** — `setUserBanState` (`firebase/functions/src/index.ts:429`), following the file's existing `onCall`/`HttpsError` patterns:
- Authorization: new `verifyCanModerateUsers()` (:420) = `isRulesSuperAdmin()` (:408 — mirrors the rules helper: `super_admins/{uid}` doc, the two known owner UIDs, or an owner email on the token) OR an active `moderators/{uid}` doc with `canManageUsersModeration == true` — exactly the client ban permission.
- On ban: protected-admin guard (target `numericId` ∈ {10001, 10002} or a super-admin email → `permission-denied`, mirroring the client), then `setCustomUserClaims` merging `{ banned: true, banType, banExpiresAt }` over existing claims + `revokeRefreshTokens(targetUid)`.
- On unban: strips only `banned`/`banType`/`banExpiresAt` from the claims, preserving any others.
- The function writes **no** Firestore ban fields and **no** audit log — the client keeps both (fields = display source of truth; `writeAdminActionLog` unchanged), avoiding duplicate log entries.

**Rules claim arm** — `isCurrentlyBanned()` (:97) is now: exemptions (`isSuperAdmin` / `isNumericIdSuperAdmin` / `isActiveModerator`) AND ( **claim arm** OR **doc arm** ). Claim arm: `request.auth.token.get('banned', false) == true` — the `.get(..., false)` default means a token with no claim (every pre-ban token, every normal user) evaluates false and can never error the gate. Doc arm is the round-3 logic verbatim. The section header comment was updated: the old "rules cannot revoke tokens" limit now records the function + the residual ≤ ~1 h pre-ban-token window.

**Client wiring** — `UserRepositoryImpl`:
- New `notifyBanStateChanged()` (:302), invoked from `banUser` (:2784, right after the Firestore merge write) and `unbanUser` (:2858, right after its write).
- **Firestore ban/unban writes never depend on the callable.** The call is launched fire-and-forget on a detached `CoroutineScope(SupervisorJob() + Dispatchers.IO)`; any failure — including "functions not deployed yet" — is only `Log.w`-logged. The ban stands on the Firestore write + doc-arm gate alone until functions deploy.

## 3) §12.5 — Group-add privacy, server-side (functions + client + rules)

**Function** — `changeGroupMembership` (`index.ts:505`):
- Auth: signed-in caller must be the group creator or in `adminIds`, else `permission-denied`.
- Per candidate (deduped, blanks/self dropped): already-a-member → idempotent success (matches the client's old `arrayUnion` semantics); missing user doc → rejected `NOT_FOUND`; otherwise the verdict mirrors the client's `filterAllowedGroupMembers()` **exactly**: `groupAddPrivacy` read from the candidate's user doc (`users/{uid}.groupAddPrivacy`, raw `EVERYONE`/`CONTACTS`/`NOBODY`) — EVERYONE → add; NOBODY → reject; CONTACTS → add iff an ACCEPTED `contact_requests` doc exists (`hasAcceptedContactRequest`, :496, checks both id orders like the rules helper / the client's sorted deterministic id) OR the client's `areContactsAccepted()` exceptions apply (caller is rules-super-admin, or target `numericId == 10001`).
- Write (Admin SDK, bypasses rules): `groups/{id}.memberIds` `arrayUnion`, plus the linked chat's `participantIds` `arrayUnion` + `unreadCounts.{uid} = 0` — the same sync the client write performed.
- Returns `{ ok, groupId, added[], rejected[{uid, name, reason}] }` so the UI keeps its Arabic name-based error reporting.

**Client routing** — `GroupRepositoryImpl.addMembers`:
- Client pre-filter (`filterAllowedGroupMembers`) stays as the UX layer; its all-rejected error is unchanged.
- The pre-filter's survivors go to the callable. A definitive verdict is honored: partial adds succeed silently (as before); all-rejected → the existing Arabic error, now with the server-returned names. `PERMISSION_DENIED`/`UNAUTHENTICATED`/other function errors → honest Arabic `IllegalStateException` surfaced via the existing `Result.failure` → `GroupsViewModel.addMember` status message. Malformed/absent result data → explicit failure, no guessing.
- **Fallback behaviour (explicit, per coordinator constraint):** if the callable fails with **UNAVAILABLE / NOT_FOUND / UNIMPLEMENTED** — i.e. the function is not deployed yet — `addMembers` falls back to the pre-existing client path (pre-filter + direct `memberIds`/`participantIds` write, extracted unchanged into `writeMembersDirectly`). A definitive answer from the function (privacy rejection or any other error) is **never** fallen back on. UNIMPLEMENTED was added to the coordinator's UNAVAILABLE/NOT_FOUND bucket because a non-callable endpoint is definitionally "not deployed as a callable".

**Rules hardening** — new helper `groupMemberAdditionsAllowed(groupId)` (:146), ANDed into the `groups` update rule (:512). A direct client update may only ADD: nobody (pure removals/other fields), the caller themself (self-join consent), or exactly one uid holding a PENDING `join_requests/{uid}` doc when the caller is a group admin (the `approveGroupJoinRequest` flow — requester consented by asking). Any other added uid denies the update. Removals (incl. leave-group self-removal) and all other field updates keep working exactly as before.

> ⚠️ **DEPLOY ORDER — DO NOT DEPLOY THE HARDENED GROUPS RULE BEFORE THE FUNCTIONS ARE LIVE.**
> The rules half of §12.5 (and the whole rules file) must ship **only after** `firebase deploy --only functions` has put `changeGroupMembership` (and `setUserBanState`) into production. If the hardened rule goes first, group-admin adds are denied while the callable doesn't exist yet, and the client fallback write is denied too — member adds break completely until functions deploy. Correct order: **functions first, rules second** (the §10.1 gate extensions and the §10.3 claim arm are safe in the same rules deploy; the claim arm is inert until the function stamps claims).

---

## Deviations & observations (for the coordinator)

1. **Report's "mutual block check" does not exist in the client group path.** `ROUND4_SPEC_GAPS.md` §3 describes the client's logic as privacy + mutual block check; grep-verified: `filterAllowedGroupMembers` and `GroupRepositoryImpl` contain no block check. The function mirrors the **actual** client logic (privacy + contacts + the two `areContactsAccepted` exceptions) so server verdicts never surprise the client pre-filter. If a block check is wanted, it must be added to both layers in a separate row.
2. **`createGroup`'s initial-member write remains a client write** (out of the assigned scope, which named the add-members path). A modified client could still create a group with arbitrary initial members. The report's sanctioned follow-up (creator-only create + callable for the initial batch) is a small separate change to `GroupRepositoryImpl.createGroup` + the groups create rule — flagged, not done here.
3. **Pre-existing: `groups/{groupId}/join_requests` has NO match block in the rules** (only `channels/.../join_requests` at :575). Client reads/writes there (APPROVAL_REQUIRED flow) are default-denied today — unchanged by this batch. My additions guard reads that path via `get()`/`exists()`, which bypass access rules, so the guard works regardless; but the approval flow's own subcollection writes are a separate pre-existing gap the coordinator may want as its own row.
4. §10.1 gating adds one user-doc `get()` (inside `isCurrentlyBanned()`) to channel/event/contact-request reads for non-exempt users — same cost profile the already-gated collections (chats/groups) have paid since round 2/3.
