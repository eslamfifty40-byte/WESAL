# WESAL — Round-2 Review, Pass 1 of 2 — Domain C: rules / data / misc

Date: 2026-11-27. Scope: working tree vs commit `86b4e5b`, files listed below.
Method: full `git diff 86b4e5b` per file, targeted greps for every removed symbol
across the whole codebase, client-write-shape cross-checks against the rules,
brace/paren/bracket balance on every file. Static only — CI is the compile gate.

## Verdict: PASS WITH ONE FIX APPLIED (by this review) + minor residual risks

No compile breaks found in this domain. One real rules defect was found and fixed
(see "Fix applied"). All removed APIs have zero remaining callers.

---

## Per-file results

### WesalAndroid/firestore.rules — ISSUE FOUND → FIXED (see below)
- Balance after all edits (incl. review fix): braces 88/88, parens 404/404,
  brackets 22/22. Diff vs 86b4e5b touches only: `isCurrentlyBanned()`, the new
  `moderatorUserUpdateAllowed()` helper + users-update rule, the owner
  protected-key list/carve-out, and the new `deleted_accounts` match. No other
  match block changed — no previously-allowed operation outside users-update was
  narrowed.
- `isCurrentlyBanned()` moderator exemption: uses the existing
  `isActiveModerator()` helper (exists()-guarded get on `moderators/{uid}`,
  `active == true`) — correct, and placed before the user-doc reads. ✓
- Moderator field-scoping (`moderatorUserUpdateAllowed`): verified against every
  client moderator write in UserRepositoryImpl — setAccountVerification (9 keys,
  all in the verification set), setAccountFrame (frameId/frameExpiresAt/
  grantedFrameIds), setAccountIcon (iconId/iconUrl), setAccountNameplateColor
  (nameplateColor), setAccountNeonStyle (neon trio), setGlobalCustomerDefaults
  batch (frameId/frameExpiresAt/iconId/iconUrl — frames set, gated on
  canManageFramesAndNeon OR canCustomizeGlobalTheme ✓), banUser (isBanned/
  banType/banReason/banExpiresAt/hiddenFromSearch), unbanUser (ban quartet),
  warnUser (warningsCount), setAccountHiddenFromSearch (hidden quartet). Every
  flow's keys fit exactly one permission set. Super admins bypass via their own
  unconditional branch — owner/admin (10001/10002) updates cannot be locked out.
- Owner branch lock-out check: the protected list only ADDS `grantedFrameIds`
  and REMOVES frameId/frameExpiresAt (moved to the carve-out) vs 86b4e5b; all
  other protected keys identical to round 1. No legitimate owner flow writes
  grantedFrameIds (only the admin grant path does, on other users' docs). ✓
- Carve-out abuse check: owner cannot extend their own grantedFrameIds
  (protected), cannot pick an arbitrary frame (post-update frameId must be '',
  granted, unchanged, the built-in all-customers default, or — after the review
  fix — the admin-configured global default while enabled). ✓
- `deleted_accounts`: client write (UserRepositoryImpl.deleteAccountPermanently)
  is `.set()` on `deleted_accounts/{targetUid}` with exactly {uid, numericId,
  publicId, deletedBy, deletedAt, reason} from a super-admin-only flow → matches
  `create: isSuperAdmin() || hasModPermission('canManageUsersModeration')`,
  `update: if false`, `delete: isSuperAdmin()`. ✓

### FIX APPLIED by this review — firestore.rules, users-update carve-out
Problem: `AuthRepositoryImpl.completeUserProfile()` stamps the admin-configured
global default frame (frameId + frameExpiresAt) into the SAME owner update as
the profile fields when the worn frame is blank. That default frame is neither
in `grantedFrameIds` nor the previously worn frame, so all carve-out arms
failed → the ENTIRE profile-completion update (name/bio/phone/photo) would be
DENIED for blank-frame users (e.g. toggle off at registration, on at completion;
legacy users). The default-frame feature would silently break exactly where it
was supposed to apply.
Fix: two additional carve-out arms, both narrow —
1. post-update frameId == `'all_customers'` (the built-in
   `DEFAULT_ALL_CUSTOMERS_FRAME_ID`, by design the frame every customer may
   wear; also the client reader's fallback when the config doc was never
   written);
2. post-update frameId equals `defaultCustomerFrameId` or `defaultFrameId` of
   `system_config/global_appearance`, guarded by `exists(...)` and
   `globalCustomerFrameEnabled == true` on that doc.
Neither arm allows any arbitrary/restricted frame. Balance re-verified after
the edit (88/88, 404/404, 22/22).

### data/local/UserPreferencesDataStore.kt — OK
- Vault fail-closed: the plain `wesal_secure_vault_fallback` MODE_PRIVATE
  fallback is gone (zero remaining references outside a comment); on
  EncryptedSharedPreferences failure the store degrades to the new
  process-memory-only `InMemorySharedPreferences`, sets `secureVaultFailed`,
  and `secureVaultAvailable` reports false; SettingsViewModel refuses password
  setup with a visible error in that state. `InMemorySharedPreferences`
  implements every SharedPreferences/Editor abstract method. ✓
- Outbox intact: enqueueOutboxMessage / removeOutboxMessage /
  pendingOutboxMessages / outboxFlow / decodeOutbox all present, untouched. ✓
- Trigger removal clean: `openHiddenChatsTrigger`, `requestOpenHiddenChats`,
  `consumeOpenHiddenChats` — zero references codebase-wide. ✓

### chat/ChatsListScreen.kt — OK
- Unlock chain fully removed: trigger collection, the bypass LaunchedEffect
  (incl. the no-password `setShowingHiddenChats(true)` path), unlock dialog and
  recovery dialog all gone; grep confirms no dangling references
  (`showUnlockDialog`, `showRecoveryDialog`, `openHiddenChatsTrigger` = 0 hits).
  Kept and intact: first-password setup dialog (hide flow), per-chat PIN dialog,
  FLAG_SECURE block. The §5.7 official-chat frame change (peerFrameId fallback
  to ADMIN_FRAME_ID) is coherent with the new WesalFrameLibrary import. ✓

### chat/ChatsListViewModel.kt — OK
- `openHiddenChatsTrigger` property + `consumeOpenHiddenChatsTrigger()` removed,
  zero callers remain. Search-box unlock verified intact and safe:
  `updateSearchQuery` requires `hasHiddenPassword() && verifyHiddenPassword(query)`
  — with no password set, hidden chats can never be revealed. ✓

### presentation/HomeScreen.kt — OK
- HomeViewModel trigger property/collector/LaunchedEffect removed; the now-unused
  `prefs` constructor param and its import removed with it (no other `prefs`
  usage in the file). HomeScreen still passes `onOpenHiddenChatsTab` to
  SettingsScreen, whose parameter still exists (defaulted) — compiles. ✓

### chat/ChatDetailViewModel.kt — OK
- Single subscription confirmed: one `sharedChats` StateFlow
  (WhileSubscribed 5000) now feeds both `chatPreview` and `allChatsForForward`;
  only one `observeChats()` call remains in the file. ✓

### notifications/WesalFirebaseMessagingService.kt — OK
- STORY and CHANNEL_POST now pass `messageChannelId` + `customToneUri`, both
  defined at the top of the same handler scope (lines 66–67) before the `when`,
  same pattern GROUP_MESSAGE already used. No other branches touched. ✓

### settings/SettingsScreen.kt — OK (for this domain's three items)
- Scrim lightened exactly as logged (0.42/0.84/0.96 → 0.18/0.45/0.72). ✓
- Hidden-lock dialog: the "open hidden chats" button is replaced by a hint Text;
  dialog structure verified intact (set/change/recovery UI all present,
  dismiss/close paths unchanged). `SettingsViewModel.openHiddenChatsFromSettings`
  removed with zero callers. ✓
- Dead WesalTones rows removed cleanly (whole picker block + both rows);
  `WesalTones` now appears only in its own file and an explanatory comment —
  the object is unreferenced but compiles standalone. The live DataStore
  Notification Preferences dialog is untouched. ✓
- (Impl A/D extras visible in this file — sessions dedupe map, vault-gated
  password setup, switch/sign-out ceilings — read and consistent; deep review
  of those belongs to the auth pass.)

### presentation/MainViewModel.kt — OK
- `appUpdateConfig` StateFlow added exactly as designed: repository flow,
  `SharingStarted.Eagerly`, fail-open `AppUpdateConfig()` (disabled) initial
  value; interface method exists in WesalRepositories.kt. ✓

### core/util/Constants.kt — OK
- Single addition: `COLLECTION_DELETED_ACCOUNTS = "deleted_accounts"`, consumed
  by the tombstone write. ✓

### app/build.gradle.kts — OK
- Diff contains ONLY: the versionCode formula
  `(System.getenv("GITHUB_RUN_NUMBER")?.toIntOrNull() ?: 1) + 100` (local
  fallback 101, above every shipped versionCode-1 build) and the
  `io.coil-kt:coil-gif:2.7.0` dependency line. versionName, TURN BuildConfig
  fields, signing, and everything else untouched. ✓

---

## Remaining risks / notes (no action taken)
1. Moderator field-scoping is per-write: a hypothetical future client flow that
   writes keys from two permission sets in ONE user-doc update would be denied
   for a moderator holding only one of them. No current flow does this (all
   verified above); flag for future admin-feature work.
2. Rules semantics rely on `diff().affectedKeys()` — no-op writes of the same
   frameId value do not count as changes, which is what makes the
   "frame unchanged" carve-out arm safe for whole-map owner updates.
3. Pre-existing (NOT a round-2 regression, unchanged from 86b4e5b): the client
   expired-ban lift in `assertUserNotBannedOrSignOut` writes isBanned/
   banExpiresAt on the user's own doc, which the owner protected list denies;
   harmless because `isCurrentlyBanned()` already returns false for expired
   bans, but the stale flag is never cleared by that path.
4. `secureVaultAvailable` forces lazy vault init on first read — a one-time
   Keystore cost on the Settings path only; acceptable.
5. Rules changes (including the review fix) take effect only when the owner
   deploys `WesalAndroid/firestore.rules` to the named DB — same owner-side
   deployment caveat as round 1. Recommend a Rules Playground compile check of
   the users block before deploy.
6. CI remains the compile gate for all Kotlin in this domain.
