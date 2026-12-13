# FIXLOG — Round 4, Agent G (mop-up: P0-9 rules check · P2-13 · P2-12 · P2-8 · P1-7 carve-out · P1-8 remainders)

- **Date:** 2026-11-27 · **Base:** HEAD `751ebfe` + all round-4 A–F working-tree changes (nothing committed, nothing pushed, nothing reverted).
- **Files changed by this agent (9):** `WesalAndroid/firestore.rules`,
  `presentation/components/WesalComponents.kt`, `chat/ChatsListScreen.kt`,
  `contacts/NewChatContactsScreen.kt`, `groups/GroupsScreen.kt`,
  `channels/ChannelDetailScreen.kt`, `stories/StoriesScreen.kt`,
  `data/repository/ChannelRepositoryImpl.kt`, `data/repository/UserRepositoryImpl.kt`.
- **Verification:** string/comment/template-aware brace/paren/bracket counter run on
  every edited file. All balanced, with two documented exceptions that are
  tokenizer artifacts **identical at HEAD** (same counter, same offset):
  `GroupsScreen.kt` {} 416/415 at both HEAD and worktree (my diff adds zero braces —
  shown in `git diff`), and `UserRepositoryImpl.kt` −2 offset at both HEAD (785/783)
  and worktree (821/819), i.e. the cumulative round-4 delta is exactly +36/+36.
  `firestore.rules`: 90/90 braces, 456/456 parens, 30/30 brackets.
  Root-level Sabq files verified untouched (`git diff` on repo-root
  firestore.rules/storage.rules/functions = 0 files).

---

## Task 1 — P0-9 rules compatibility: **VERDICT: NO CHANGE NEEDED (verified compatible)**

Inspected every message-create path against agent F's client change
(`ChatRepositoryImpl` send paths now write `timestamp = FieldValue.serverTimestamp()`
+ a new `clientTimestamp` field — SDK batch at :1253, media map at :1420-1421,
location batch at :1615; the REST fallback keeps client millis for both fields).

- The only chat-message create rule is `chats/{chatId}/messages` in
  `WesalAndroid/firestore.rules:491-510`. Its `allow create` checks ONLY:
  signed-in, not banned, and (`isChatParticipant(chatId)` + `senderId == request.auth.uid`)
  or the WESAL_SYSTEM official-chat branch. **It never inspects `timestamp` and has
  no field allowlist** — `grep -c "timestamp" WesalAndroid/firestore.rules` = **0**
  in the whole file, and there is no `keys()`/`hasOnly`/`hasAll` condition on the
  messages block.
- Consequence: a create carrying the serverTimestamp sentinel passes (in Rules the
  sentinel evaluates to `request.time`; since the rule never compares it, nothing
  can reject it), and the new `clientTimestamp` key is accepted (no allowlist to
  reject it). The REST fallback's Long `timestamp` also passes, as before.
- The second `messages` match in the file (:693, under `support_tickets/{ticketId}`)
  is the support-reply subcollection — a different writer (UserRepositoryImpl
  ticket flows), untouched by F's change, and it likewise has no timestamp
  condition.
- All other create sites into `chats/{id}/messages` (AuthRepositoryImpl welcome
  message :1165, CallRepositoryImpl call-log :446, UserRepositoryImpl warn/
  announcement :3182/:3467/:3525, ChatRepositoryImpl :1004/:1076) are unaffected:
  the rule imposes no timestamp/field constraints on them either.
- **Nothing was edited.** Message sending cannot break from the P0-9 client change
  when these rules deploy. (Deploy order from FIXLOG_R4_D still applies:
  functions first, rules second — for the §12.5 groups hardening, not for this.)

## Task 2 — P2-13 `banned_identifiers` read restriction: **DONE**

Client usage (grep over the whole app, all 10 references):
- **Every read is a single-document get by exact identifier-hash doc id.** No
  list/query/snapshot-listener read exists anywhere.
  - `AuthRepositoryImpl.isIdentifierBanned` (:117) — gets `email_<sha256>` and the
    legacy `<sha256>` doc; called from `signInWithGoogleIdToken` (:202, post-auth),
    `signInWithEmail` (:240, **before** `signInWithEmailAndPassword`) and
    `signUpWithEmail` (:278, **before** `createUserWithEmailAndPassword`).
  - `AuthRepositoryImpl.reserveUniquePhone` (:885) — get `phone_<hash>` (signed-in
    profile completion).
  - `UserRepositoryImpl.updatePhoneValidated` (:1195) — get `phone_<hash>` (signed-in).
- Writes/deletes are moderator flows (banUser :2829/:2846 sets, unban/delete
  :2898/:2906/:3058/:3073) — already gated by
  `hasModPermission('canManageUsersModeration')`, unchanged.

Change (`WesalAndroid/firestore.rules:238`, block grew by an explanatory comment):
```
allow get: if isSignedIn();
allow list: if isAdminOrMod();
```
(was `allow read: if isSignedIn();`). This closes the real leak — any signed-in
user could previously **enumerate the entire ban list** (all email/phone hashes,
targetUids, reasons) via a collection query — while every get that works today
keeps working identically, because all client gets are made by signed-in users.

⚠️ **Flag for central review (pre-existing, NOT changed by this edit):** the
`signInWithEmail`/`signUpWithEmail` identifier checks run **pre-auth** when the
user is fully signed out, so under BOTH the old `allow read: if isSignedIn()` and
the new `allow get: if isSignedIn()` those gets are denied and the client fails
open (runCatching → treated as "not banned"). They only bite when another account
is still signed in (add-account/switch flows) or post-auth (Google path). Making
the pre-auth check actually enforce would require `allow get: if true` —
unauthenticated single-doc gets by hash id. That is a behaviour change beyond a
"restriction", so it was deliberately NOT applied; the post-sign-in user-doc ban
assert (`assertUserNotBannedOrSignOut`) remains the enforcement for existing
accounts. Coordinator decision if the stricter pre-auth gate is wanted.

## Task 3 — P2-12 TURN ephemeral credentials: **DEFERRED (consciously, do not implement this round)**

No code changed. Reasoning:
- The client ICE path is synchronous BuildConfig-only:
  `WebRtcCallManager` builds ICE servers from `BuildConfig.TURN_URL/USERNAME/
  CREDENTIAL` (:155-194). A fetch-and-cache layer in front of it is mechanically
  writable with a BuildConfig fallback for the "function not configured / fetch
  failed" cases — that half of the fallback requirement IS satisfiable.
- The unsatisfiable half: coturn's ephemeral scheme (REST `use-auth-secret`)
  requires the **TURN server itself** to be configured with the same
  static-auth-secret. The current deployment demonstrably uses long-term static
  credentials (CI secrets → BuildConfig); nothing in the repo evidences a
  `use-auth-secret` coturn config, and it cannot be verified from here. If the
  function secret were set while coturn is not in REST mode, the function would
  happily return ephemeral credentials that coturn **rejects** — and the client
  cannot distinguish that from ordinary ICE failure in time to fall back; the
  call (owner's #1 priority) silently loses its relay. The dangerous case is
  precisely "ephemeral generation IS configured (but wrong)", which no
  client-side fallback can detect safely.
- The row is explicitly **optional** in ROUND4_SPEC_GAPS (§2.7 "code, optional";
  P2-12), the static credentials still await owner-side rotation (the actual
  security exposure), and this VM offers no build/device verification for the
  call path. Gambling here violates the no-regression constraint.
- **Safe path to close it later:** (1) confirm coturn runs with
  `use-auth-secret` + a static-auth-secret; (2) set that secret as a function
  secret; (3) add `getTurnCredentials` callable; (4) client prefetches at
  sign-in/call-start with TTL cache, uses ephemeral ONLY when a fetch succeeded
  AND static fallback retained on any ICE failure that triggers a peer-connection
  rebuild. Until step (1) is confirmed by the owner, static stays.

## Task 4 — P2-8 framed footprint (§5.9): **DONE**

`presentation/components/WesalComponents.kt`:
- New parameter `fitInsideBounds: Boolean = false` on `WesalAvatar` (:129).
- New `footprintBaseSize` (:218): `if (fitInsideBounds && activeFrame != null)
  size / 1.38f else size`; `containerSize` (:219) and the unframed
  `innerAvatarSize` (:225) now derive from it. When framed + fitInsideBounds,
  containerSize == size (1.38 × size/1.38), and EVERYTHING downstream scales
  consistently because all geometry (aperture, offsets, glow, pop-out strip,
  decode px, online dot, icon) derives from containerSize/innerAvatarSize.
  Unframed avatars are bit-identical (footprintBaseSize == size), and default
  callers (profile hero, share card, settings) keep the 1.38× reservation.
- `allowMotion` still keys off the caller's nominal `size` (unchanged semantics).

Call sites switched to `fitInsideBounds = true` (framed list rows with a weighted
text column beside the avatar — the surfaces the audit names):
- `chat/ChatsListScreen.kt:1057` — main chat row (size 54).
- `contacts/NewChatContactsScreen.kt:1171` — `WesalContactDirectoryRow` (default 50).
- `groups/GroupsScreen.kt:1285` — group member rows (size 44).
- `channels/ChannelDetailScreen.kt:778` — channel moderator rows (size 32, the
  rows agent F added frame params to).

Deliberately left on the default: profile/settings/share-card heroes (the big
framed presentation is the owner's spec there), group/channel header avatars
(entity avatars, no user frame passed), and snapshot rows that pass no frameId
(fitInsideBounds would be a no-op for them anyway).

## Task 5 — P1-7 carve-out (editor-set team-channel avatar): **DONE**

Writer mechanism found: `UserRepositoryImpl.updateOfficialChatIdentity` writes
the team channel avatar by merge-set of `{channelId, isOfficialTeamChannel,
avatarUrl}` — **no marker field existed**. Added one, in the writer's own design:
- `data/repository/UserRepositoryImpl.kt:3585` — the channel merge map now also
  stamps `"avatarSetByOfficialEditor" to true`.
- `data/repository/ChannelRepositoryImpl.kt:221` — `ensureOfficialTeamChannel`
  reads the marker once (`editorAvatarLocked`) and gates BOTH overwrite spots:
  the `updateFields["avatarUrl"] = adminAvatarUrl` sync (:222) and the in-memory
  `resolved` avatar override (:228). All other sync behaviour (moderator/
  subscriber arrayUnion, owner backfill, verification stamps, creation branch)
  is untouched. The creation branch is unaffected by design: a channel doc that
  carries the marker necessarily already exists (the writer's merge-set creates
  it), so it lands in the guarded exists-branch.
- Rules compatibility: the channels update rule has no field allowlist on the
  admin/mod branch, and the writer already writes this doc today — one extra
  boolean in the same merge is safe.
- Note: a later avatar change through the generic channel-edit flow writes
  `avatarUrl` without touching the marker, so it also stays sticky against the
  auto-sync afterwards; the official-identity editor remains the canonical way
  to change it. Flagged here for review awareness, not changed (minimal scope).

## Task 6 — P1-8 remaining surfaces: **PARTIALLY DONE (3 rows closed, snapshot-model rows skipped per instruction)**

Model check first (the gate the task set):
- `ContactRequest` (WesalModels.kt:329) — sender/receiver **snapshot fields only,
  no frame/neon** → contacts request rows (`NewChatContactsScreen.kt:650` received,
  `:873` sent) **SKIPPED** (would need model + writer surgery).
- `StoryItem` (WesalModels.kt:699) — owner snapshot only, no frame/neon → story
  owner rows (`StoriesScreen.kt:961` viewer header, `:2124` story header)
  **SKIPPED**.
- `StoryViewer` (WesalModels.kt:719) — uid/name/photo only → story viewers row
  (`StoriesScreen.kt:2068`) **SKIPPED**.
- `WesalUser` — carries frameId/frameExpiresAt/photoRemovedBg/iconId/iconUrl/
  neonColor/neonEnabled/neonGlowIntensity (verified in the data class). Rows fed
  by full `WesalUser` objects were therefore closable cheaply:

Closed:
- `contacts/NewChatContactsScreen.kt:551` (broadcast-recipient picker row,
  `availableRecipients = state.wesalContacts.map { it.user }`): avatar now passes
  frameId/frameExpiresAt/isCutout/iconUrl/neon + `fitInsideBounds = true`
  (`:561`), and its `WesalNameWithBadge` now receives neonColor/neonEnabled/
  neonGlowIntensity (gated exactly like the directory row: avatar gets
  `if (user.neonEnabled) user.neonColor else ""`).
- `stories/StoriesScreen.kt:1980` (story audience picker row, `contacts:
  List<WesalUser>`): avatar passes frame/neon + fitInsideBounds. (The row's name
  is a plain `Text` by existing design — left as-is.)
- `stories/StoriesScreen.kt:2342` (story promote picker row, `List<WesalUser>`):
  avatar passes frame/neon + fitInsideBounds. (Its name badge already passed
  neon at HEAD.)

## For the central review — please double-check

1. Task 2's rules split (`get`/`list`) against any admin-panel screen that might
   query `banned_identifiers` as a list — grep says none exists in the client,
   but the review should confirm no *other* client (web/admin tooling) lists it.
2. Task 2 flag: the pre-auth fail-open of `isIdentifierBanned` for fully
   signed-out users is pre-existing under the old rule too — decide whether
   `allow get: if true` is wanted as a separate deliberate change.
3. Task 4: visual check on device that fitInsideBounds rows (esp. the 32 dp
   channel-moderator rows) render the frame artwork legibly at the reduced
   scale; geometry is proportional by construction, but the royal frame's fine
   detail at 32 dp is a product judgement call.
4. Task 5: confirm no rules issue with the new `avatarSetByOfficialEditor`
   field on the channels doc (none expected — no allowlist on that branch).
5. P2-12 stays open by decision (Task 3) — it is the only row in this batch
   intentionally left unimplemented.
