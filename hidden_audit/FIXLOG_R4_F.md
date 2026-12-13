# FIXLOG — Round 4, Agent F (remaining spec closures)

Scope: every row of `ROUND4_SPEC_GAPS.md`'s prioritized closing list not owned by
agents A (avatar/startup), B (media/auth), C (contacts), D (§10.1/§10.3/§12.5
rules+functions), E (media saving). Base HEAD: `751ebfe`. All edits are in-place;
no behaviour outside the named rows was changed. Brace/paren/bracket balance was
verified on every edited Kotlin file with a string/comment-aware counter (0/0/0).

Detailed per-child logs: `FIXLOG_R4_F_child1.md` (search/sessions/official
identity), `FIXLOG_R4_F_child2.md` (P1-2 data-URI ban + P1-5 resumable uploads),
`FIXLOG_R4_F_child3.md` (battery exemption, admin busy-state/QR, disclosure,
PerfTrace, sessions UI wiring).

---

## P0-9 (§1.2 serverTimestamp on message writes; §3.5 clientTimestamp half) — CLOSED (client half)

`data/repository/ChatRepositoryImpl.kt`:
- `sendTextMessage`: message map now carries `clientTimestamp = now`; the SDK
  batch writes a copy with `timestamp = FieldValue.serverTimestamp()` (the REST
  fallback keeps both client values — its serializer has no server-timestamp
  sentinel). Chat-doc `lastMessageTime` stays client millis (chats are ordered
  client-side; unchanged).
- `sendMediaMessage` (~:1420): `"timestamp" to FieldValue.serverTimestamp()`
  plus `"clientTimestamp" to now` in the message map.
- `sendLocationMessage` (~:1600/1614): same treatment via an SDK copy.
- `mapAndDecryptMessage` (~:878): display timestamp =
  `getTimestamp("timestamp", ESTIMATE)` → `clientTimestamp` → now, so a message
  whose server timestamp is still pending no longer renders at "now" and jumps.
- **Rules dependency (for agent D / §1.2)**: the message-create rule must accept
  the serverTimestamp sentinel (compare `request.resource.data.timestamp ==
  request.time`) now that clients send it on every message write.

## P1-9 (§13.3 listener paging + §13.4 message sync state) — CLOSED

- `ChatRepositoryImpl.observeChats`: query is now
  `orderBy(lastMessageTime DESC).limit(chatLimit)` (starts at 100); on
  FAILED_PRECONDITION it resubscribes without order/limit so the list never
  dies. New `requestMoreChats()` grows the limit by 100 (cap 1000);
  `ChatsListScreen` shows a "load more" footer at ≥100 chats and a
  "cached/offline" label when `ChatListSyncState.fromCache` (new model field,
  fed from `snapshot.metadata.isFromCache`).
- `observeMessages`: `.limitToLast(60)` window on the live query; new
  `fetchOlderMessages(chatId, beforeTimestamp, pageSize)` one-shot backfill
  (Timestamp-typed bound — a Long never matches Timestamp fields), decrypted via
  the same mapper and merged into Room. `ChatDetailViewModel` merges older pages
  under the live window, dedupes by messageId, and stops at a short page;
  `ChatDetailScreen` renders a "load older messages" button.
- New `ChatRepository.observeMessageSyncState()` (interface + impl): the
  messages listener now publishes LOADING/READY(fromCache)/ERROR;
  `ChatDetailScreen` renders an error banner with retry (re-subscribes via a
  retry key in the VM) and a cached-data label. Previously listener errors were
  swallowed and the chat froze silently.
- `markChatAsRead`: the unread sweep is paginated (450-doc pages, ≤20 rounds,
  no-progress break) instead of one unbounded query; `lastMessageStatus` is
  written in a separate update so it can't be rolled back by a huge batch.

## P2-4 (§3.3 Room owner scoping + §8.3 hidden-chat cache) — CLOSED

- `LocalEntities.kt`: `ownerUid: String = ""` added to `CachedChatEntity` and
  `CachedMessageEntity`. `WesalDatabase` v1→v2 with a real `MIGRATION_1_2`
  (ALTER TABLE … ADD COLUMN ownerUid TEXT NOT NULL DEFAULT ''), registered in
  `AppDiModule` before the destructive fallback (no data loss on upgrade;
  legacy rows belong to no account and are simply never read).
- `WesalDaos`: `observeChats(ownerUid)`, `observeMessages(chatId, ownerUid)`,
  new `deleteMessagesForChat(chatId)`. Both observe* call sites updated
  (ChatRepositoryImpl only — verified by grep).
- Writers stamp the active uid (observeChats upserts, observeMessages upserts,
  fetchOlderMessages merge). `deleteChat` also deletes the chat's cached
  messages now (previously orphaned rows survived).
- Hidden chats (§8.3): both listeners skip upserts for chats in the active
  account's `hiddenChatIds` and purge any earlier rows; new
  `ChatRepository.purgeHiddenChatCache(chatId)` is called from
  `ChatsListViewModel.hideOrUnhideChat` and the set-password-and-hide path.
  Hidden previews still emit to the UI (it does its own hidden filtering).

## P2-3 (§3.3 E2EE legacy keys + Coil cache) — CLOSED

- `security/E2EECryptoManager.kt`: new `migrateLegacyUnscopedKeys(uid)` —
  first run under a known account copies the legacy unscoped pair to the
  account-scoped names (identity/public key preserved; never overwrites an
  existing scoped pair) and DELETES the unscoped entries. Called from
  `getOrCreateIdentityPublicKeyBase64` and `deriveSharedAesKey`; the silent
  unscoped fallback read in `deriveSharedAesKey` is removed.
- Coil disk-cache clear on uid→uid switch: added next to the existing memory
  -cache clear in `WesalApplication.rememberSignedInAccountLocally` (executed
  by child 3, which owns that file this round — see child 3 log).

## P1-8 (§6.3 frame/neon coverage) — PARTIALLY CLOSED (2 of 8 surfaces; rest skipped with reasons)

- CLOSED `channels/ChannelDetailScreen.kt` (~:768): moderator rows (full
  `WesalUser` objects from `ChannelsViewModel.moderators`) now pass
  frameId/frameExpiresAt/isCutout/iconUrl/neon to `WesalAvatar` and the neon
  params to `WesalNameWithBadge`, mirroring the group member rows.
- CLOSED `profile/AccountShareScreen.kt` (:140/:155): the numeric-ID and
  @publicId chips now gate `neonColorKey` on `neonEnabled` exactly like the
  name/avatar on the same screen (:114/:124) — neon no longer leaks onto the
  ID chips when the user disabled it.
- SKIPPED (model has no fields — fixing needs model + writer changes in other
  agents' files): profile visitors (`ProfileVisitor` carries no frame/neon;
  writer/parser live in UserRepositoryImpl = child 1's file), group join
  requests (`GroupJoinRequest` snapshot fields only; parser in the forbidden
  GroupRepositoryImpl.kt), channel join requests (`ChannelJoinRequest` snapshot
  fields only — verified WesalModels.kt:676), channel post authors
  (`ChannelPost` carries no author frame/neon).
- SKIPPED (other agents' files): stories rows (StoriesScreen.kt — agent B),
  contacts/broadcast/request rows (contacts files — agent C).
- N/A (not user rows): group/channel header avatars.

## Rows closed by child agents (final outcomes; details in their logs)

- **P1-2** (§2.6/§4.1 data-URI ban) — child 2, CLOSED: profile-media and generic
  upload fallbacks that embedded `data:` URIs are deleted; Storage failures now
  throw/surface honestly. Chat inline transport untouched (it does not use
  these helpers).
- **P1-5** (§2.3 resumable uploads) — child 2 (upload side) + F (wiring),
  CLOSED: `uploadFileToFirebaseStorage` accepts `resumeSessionUri` /
  `onSessionUri`; `ChatRepositoryImpl.sendMediaMessage` persists the session
  URI per (uid, messageId) in a dedicated DataStore and resumes with it when a
  send is retried with the same client message id (the outbox retry path reuses
  the same upload id — verified); cleared on success. `sendMediaMessage` gained
  `clientMessageId: String? = null` (interface + impl; existing callers use
  named args / defaults).
- **P1-4** (§13.5 battery exemption) — child 3, CLOSED: manifest permission
  (AndroidManifest.xml:22), additive per-account DataStore key, new
  `notifications/BatteryExemptionCard.kt` firing
  ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, hooked into the Settings
  notifications dialog.
- **P1-7** (§§9/14.2 official-chat identity) — child 1 + child 3, CLOSED with a
  structural caveat: `UserRepository.updateOfficialChatIdentity(photoUrl):
  Result<Unit>` (WesalRepositories.kt:207; gated to full super admin or
  canManageFramesAndNeon, audit-logged) + admin-panel card that uploads via
  `uploadProfileMediaToStorageOrSmallFallback` and calls it. Caveat: there is
  no single official chat doc — official chats are per-user
  `chats/wesal_official_<uid>`, so the writer updates `groupAvatarUrl` on every
  `isOfficialWesalChat == true` doc (paginated/batched, seeding the caller's
  own if none) plus the team channel's `avatarUrl`
  (`channels/wesal_official_team_channel`). Follow-up flag:
  `ChannelRepositoryImpl.ensureOfficialTeamChannel` can later overwrite the
  channel avatar with the owner admin's profile photo — needs a carve-out
  there if the editor-set photo must be sticky.
- **P1-10** (§3.5 session/contact-list sync state) — child 1 + child 3, CLOSED:
  `observeSessionsSyncState()` / `observeContactListsSyncState()` return
  `Flow<ChatListSyncState>` (LOADING/READY/ERROR); `observeSessions` surfaces
  listener errors and `observeContactLists` keeps its last value instead of
  emitting emptyList() on error. Settings sessions dialog renders
  LOADING spinner / ERROR + retry (refresh-key restart) / READY.
- **P2-1** (§3.4 nameSearchKey search) — child 1, CLOSED:
  `WesalIdUtils.normalizeNameSearchKey` (reuses the existing Arabic-aware
  `normalizeSearchText`); written on profile update, lazily self-backfilled
  once per session from `observeOwnUserWithPrivateInfo`, plus
  `backfillNameSearchKeys(limit = 500)` (cursor-paged, batched); `searchUsers`
  name path is now a `nameSearchKey` prefix query with 40-per-page cursors,
  still filtered through `consider()`. Note: `AuthRepositoryImpl.
  completeUserProfile` (agent B's file) doesn't write the key at sign-up yet —
  new accounts are covered by the lazy self-backfill on first session.
- **P2-2** (§7.4 hidden/deleted lookup parity) — child 1 + F, CLOSED: the
  public resolvers delegate to guarded cores (null when hiddenFromSearch ||
  deletedPermanent || deletedAt > 0 || isBanned — exactly mirroring
  `searchUsers`' `consider()`; the audit's "banned stays visible" parenthetical
  does not match the code, the code won). `…Unfiltered` variants added for
  admin/invite paths. Call-site audit: ChannelsViewModel:431 stays guarded;
  **InviteLandingScreen.kt `loadInviter` switched by F to
  `findUserByPublicIdOrUidUnfiltered`** — without it, invites from
  hidden-from-search accounts (incl. admin 10002) would have regressed to
  "invite_not_found". No admin-panel call sites exist; AuthRepositoryImpl's
  private duplicate resolver already behaves unfiltered.
- **P2-5** (§3.5 session token exposure) — child 3, CLOSED: session token/link
  no longer rendered as selectable/copyable text in the Settings sessions
  dialog; replaced by QR (`WesalQrCodeBox`) + system Share of the raw token
  (the same value the old copy action copied). Creation/deep-link handling
  untouched.
- **P2-6** (§9.8 admin busy-state) — child 3, CLOSED: `busyOps:
  StateFlow<Set<String>>` + `runOp(key)` in AdminVerificationViewModel; all 33
  VM action functions converted; `enabled` bound on every direct-op button
  across all sections and dialogs — double-submits are now impossible.
- **P2-9** (§§10.4/15.1 deletion disclosure) — child 3, CLOSED: bilingual
  (Arabic+English) deletion/retention disclosure dialog in Settings privacy,
  linked from the privacy dialog and from the delete-account confirmation,
  including the other-chats message policy.
- **P2-10** (§13.2 startup timing) — child 3 + F, CLOSED: new
  `core/util/PerfTrace.kt` (`object PerfTrace { fun mark(tag: String) }`,
  DEBUG-gated); StrictMode penaltyLog in `WesalApplication` DEBUG builds;
  marks `app_oncreate_start` (Application) and `main_oncreate` + first frame
  (MainActivity); F added the `chats_first_snapshot` mark in
  `ChatsListViewModel` (first non-empty chats emission, AtomicBoolean-guarded).
- **P2-11** (§9.8 aggregate counts) — child 1, CLOSED for the one-shot scans:
  BoM 33.6.0 (firestore 25.x) supports aggregate `count()`, but the admin stats
  are mostly derived values (heartbeat-TTL online, positive-ban verdict,
  expiry-aware verification) that raw aggregates cannot reproduce — so
  `adminSearchUsers`' and `computeAdminStats`' fixed limit(250)/limit(500)
  pools became cursor-paginated scans with identical filtering/counting
  (reasoning recorded in code + child log). The other two cited sites
  (HEAD :1757/:3904) are live snapshot LISTENERS with limit(250) windows, not
  scans — deliberately left unchanged.
- **P2-3 Coil half** — child 3, CLOSED: `WesalApplication.
  rememberSignedInAccountLocally` uid→uid switch branch now also clears Coil's
  disk cache next to the existing memory-cache clear (:198-202).

## Pre-declared skips (owned by other agents / forbidden files)

- **P2-8** (§5.9 frame-picker upload progress) — WesalComponents.kt is agent
  A's avatar file this round. SKIPPED (collision).
- **P2-12** (§2.7 TURN ephemeral credentials) — firebase/functions is agent D's.
  SKIPPED (collision).
- **P2-13** (§10.2 banned_identifiers rules parity) — firestore.rules is agent
  D's; audit §6 marks it verify-first. SKIPPED (collision).
- **§3.5 device sessions** is the same item as §10.3 (agent D) per the audit's
  own cross-reference. SKIPPED (collision).
- **P1-6** (§5.1 cover-strip refinement) — agent A's SettingsScreen region.
  SKIPPED (collision).

## Interface changes (for the central review)

- `ChatRepository`: + `observeMessageSyncState()`, `requestMoreChats()`,
  `fetchOlderMessages(chatId, beforeTimestamp, pageSize = 60)`,
  `purgeHiddenChatCache(chatId)`; `sendMediaMessage` + trailing
  `clientMessageId: String? = null`. Only implementation is ChatRepositoryImpl
  (verified — no test fakes/mocks implement the interface).
- `ChatListSyncState`: + `fromCache: Boolean = false`.
- Room: DB version 2 + MIGRATION_1_2; DAO observe* signatures gained ownerUid.
- `UserRepository` additions by child 1 — see child 1 log.
