# FIXLOG — Round 2, Impl D (forced update, auth config unification, hidden chats §8, frame self-pick, rules hardening, small robustness)

Date: 2026-11-27. Scope: remaining round-2 work after Impl A (auth/perf), Impl B (calls), Impl C (frames/profile).
All changes are static-code level (no Gradle in this VM); CI compiles. Nothing deleted; Firebase project, package, IDs untouched.

## P0 — Forced update (owner feature)

- `WesalAndroid/app/build.gradle.kts`: `versionCode = (System.getenv("GITHUB_RUN_NUMBER")?.toIntOrNull() ?: 1) + 100`. Every previously shipped build had hard-coded versionCode 1, so install-over-install and any update check were impossible; CI builds now get monotonically increasing codes (run number + 100). versionName logic untouched; the coil-gif dependency line (Impl C) preserved.
- `domain/model/WesalModels.kt`: new `AppUpdateConfig` data class (enabled, latestVersionCode, minSupportedVersionCode, apkUrl, messageAr, messageEn, mandatory, updatedAt, updatedByUid) with fail-open defaults (disabled).
- `domain/repository/WesalRepositories.kt` + `data/repository/UserRepositoryImpl.kt`:
  - `observeAppUpdateConfig()` — snapshot listener on `system_config/app_update`, mirroring `observeGlobalAppearance`; any error/missing doc emits the disabled default (fail-open, never blocks users).
  - `updateAppUpdateConfig(config)` — writer gated on full super admin or `canCustomizeGlobalTheme`; merge-writes all fields + stamps updatedAt/updatedByUid and writes an `APP_UPDATE_CONFIG_UPDATED` admin audit log.
  - Rules: the existing `system_config/{docId}` rule already covers the new doc (signed-in read; super-admin / canCustomizeGlobalTheme / canBroadcastAnnouncements write) — no rules change needed for this feature.
- `presentation/MainViewModel.kt`: `appUpdateConfig` StateFlow (Eagerly) from the repository.
- `MainActivity.kt`: above the NavHost, computes blocking vs soft state from `BuildConfig.VERSION_CODE`:
  - Blocking (non-dismissable `WesalUpdateDialog`, back/outside disabled, no dismiss button) when enabled && VERSION_CODE < latest && (mandatory || VERSION_CODE < minSupported).
  - Soft (same dialog + "لاحقاً/Later" per-session dismiss) when enabled && VERSION_CODE < latest && VERSION_CODE >= minSupported.
  - Up-to-date devices see nothing; config load failure = disabled default = nothing.
  - "تحديث الآن/Update Now" opens `config.apkUrl`, falling back to `Constants.APK_DOWNLOAD_URL` when blank. Message: config messageAr/messageEn per UI language with cross-fallback, then a built-in default.
- `admin/AdminVerificationScreen.kt`: ViewModel gains `appUpdateConfig` flow + `saveAppUpdateConfig()`. New "تحديث التطبيق" card in the ADMIN_SETTINGS section (`AdminSettingsSection`): shows this device's versionCode/versionName, enabled + mandatory switches, latestVersionCode / minSupportedVersionCode numeric fields, apkUrl, messageAr, messageEn, save button. Draft state re-seeds from the loaded config via `remember(config)`.

## P0 — Auth config unification (frames-report BUG P2)

- `data/repository/AuthRepositoryImpl.kt`: deleted `isGlobalCustomerFrameEnabled()`, which read `system_config/admin_settings` — a document nothing in the codebase writes, so the toggle was stuck ON and the admin's chosen defaults were ignored at stamping time. Replaced with one bounded (5s, fail-open) reader `readGlobalCustomerDefaults()` of `system_config/global_appearance` (the doc the admin panel writes and UserRepositoryImpl observes), returning (enabled, frameId, iconId, iconUrl) with the same fallback chain as `observeGlobalAppearance` (`defaultFrameId` → `defaultCustomerFrameId` → `WesalFrameCatalog.DEFAULT_ALL_CUSTOMERS_FRAME_ID`).
  - Registration skeleton (`ensureUserSkeletonExists`): stamps the configured frameId when enabled (else "") and now also stamps iconId/iconUrl when a default icon is configured.
  - Profile completion (`completeUserProfile`): when the user's frame is blank && enabled → stamps the configured frameId (+ frameExpiresAt=0); when the icon is blank && a default icon is configured → stamps iconId/iconUrl. Config is only fetched when something is actually blank.
  - All of Impl A's bounding (awaitBounded/awaitQueued, sign-in ceilings) untouched.

## P0 — Settings account-card scrim

- `settings/SettingsScreen.kt`: cover scrim gradient over the account card lightened from alpha 0.42/0.84/0.96 to 0.18/0.45/0.72 — the cover now reads clearly; the bottom stop keeps name/ID text legible.

## P1 — User frame self-pick

- `domain/model/WesalModels.kt`: `WesalUser.grantedFrameIds: List<String> = emptyList()`; parsed in `UserRepositoryImpl.toWesalUser`.
- `UserRepositoryImpl.setAccountFrame` (admin grant path): the grant patch now also `FieldValue.arrayUnion`s the granted frameId into `grantedFrameIds` (only for non-blank ids; removals don't shrink the list — a granted frame stays re-appliable, matching the picker's semantics).
- New `UserRepositoryImpl.setOwnFrame(frameId)` (+ interface): blank always allowed (remove frame); non-blank requires caller admin (full super admin or any moderator access) OR admin numeric ID OR frameId ∈ caller's `grantedFrameIds` OR frameId == caller's current frameId (legacy grants predate the list — nothing is lost). Writes frameId + frameExpiresAt=0 (permanent).
- `profile/ProfileScreen.kt`: picker now lists the union of `grantedFrameIds` + current frame + "بدون إطار" (dedup, current-frame check icon only on the worn frame); `ProfileViewModel.applyMyFrame` now calls `setOwnFrame` instead of the admin-gated `setAccountFrame` (which regular users could never pass — the round-2 picker was decorative for them).
- `firestore.rules` users update: `grantedFrameIds` added to the owner-protected key list; `frameId`/`frameExpiresAt` removed from it and replaced with a carve-out — an owner update may change them only if the post-update frameId is "" OR is in the pre-update doc's `grantedFrameIds` OR equals the pre-update frameId. All other protected keys unchanged.

## P1 — Hidden chats (spec §8)

Unlock is now possible ONLY by typing the password into the chats search box (`ChatsListViewModel.updateSearchQuery`, unchanged — it already required `hasHiddenPassword() && verifyHiddenPassword(query)`; §8.3(b) satisfied because with no password set the search path can never reveal hidden chats).

- `settings/SettingsScreen.kt`: removed the "Open Hidden Chats Section" button from the hidden-lock dialog (replaced with a hint telling the user to type the password in the chats search box) and removed `SettingsViewModel.openHiddenChatsFromSettings`. Password SET/CHANGE + recovery/reset UI in Settings is fully kept. The `onOpenHiddenChatsTab` composable parameter remains (callers unchanged) but is now unused inside Settings.
- `chat/ChatsListScreen.kt`: removed the `openHiddenChatsTrigger` collection, the `LaunchedEffect` that opened the unlock dialog — including the no-password bypass `setShowingHiddenChats(true)` — and both the unlock AlertDialog and its recovery AlertDialog (recovery lives in Settings). Kept: the first-password setup dialog used when hiding a chat, and the per-chat locked-PIN dialog.
- `chat/ChatsListViewModel.kt`: removed `openHiddenChatsTrigger` + `consumeOpenHiddenChatsTrigger()`. (VM helpers `verifyHiddenRecoveryAnswer`/`resetHiddenLockAndUnhideAll`/`setupOrResetHiddenPassword` remain — the latter is still used by the hide-flow setup dialog.)
- `presentation/HomeScreen.kt`: removed the HomeViewModel trigger property + collector + LaunchedEffect; dropped the now-unused `prefs` constructor param/import.
- `data/local/UserPreferencesDataStore.kt`: removed `requestOpenHiddenChats`/`consumeOpenHiddenChats`/`openHiddenChatsTrigger` (no callers remain).
- §8.4 vault fail-closed (`UserPreferencesDataStore`): the silent fallback to plain `MODE_PRIVATE` prefs (`wesal_secure_vault_fallback`) is GONE — that file is no longer read or written. If `EncryptedSharedPreferences` creation fails, the vault degrades to a new process-memory-only `InMemorySharedPreferences` (values vanish with the process; nothing sensitive ever touches disk unencrypted), sets `secureVaultFailed`, and the new `secureVaultAvailable` flag reports false. `SettingsViewModel.setupHiddenChatsPassword` now refuses to save with a visible Arabic/English error when the vault is unavailable — net effect: hidden chats stay locked instead of storing a PBKDF2 hash unencrypted. (The same degrade applies to the 2FA PIN stored in the same vault.)

## P1 — firestore.rules hardening (WesalAndroid/firestore.rules only)

Brace/paren/bracket balance verified after edits: 88/88 braces, 384/384 parens, 22/22 brackets, depth scan clean.

- (a) `isCurrentlyBanned()` now also exempts `isActiveModerator()` (previously only super admins): a stale isBanned flag on a moderator doc no longer kills every moderated surface while their panel keeps working.
- (b) Moderator branch of the users update rule is field-scoped via a new `moderatorUserUpdateAllowed()` helper using `diff().affectedKeys().hasOnly([...])` per permission, mirroring the exact fields the client flows write:
  - canManageVerification → isVerified, verifiedByUid, verifiedAt, verificationNote, verificationType, verificationGlowColor, verificationGlowEnabled, verificationGlowIntensity, verificationExpiresAt.
  - canManageFramesAndNeon (or canCustomizeGlobalTheme, for the global-defaults batch) → frameId, frameUrl, frameExpiresAt, grantedFrameIds, iconId, iconUrl, neonEnabled, neonColor, neonGlowIntensity, nameplateColor.
  - canManageUsersModeration → isBanned, banType, banReason, banExpiresAt, warningsCount, hiddenFromSearch, hideFromSearchReason, hiddenAt, hiddenByUid, deletedAt, deletedPermanent, isOnline.
  - canManageReports no longer grants user-doc writes (report flows write the reports collection; ban-from-report goes through banUser, which itself requires canManageUsersModeration client-side). `!isProtectedAdminTarget` + `isActiveModerator()` guards kept. Previously ANY active moderator could rewrite ANY field of any non-protected user doc (§9.4/9.5 gap).
- (c) §10.2 deleted-accounts tombstone: `UserRepositoryImpl.deleteAccountPermanently` (super-admin-only flow) now best-effort writes `deleted_accounts/{uid}` (uid, numericId, publicId, deletedBy = caller uid, deletedAt, reason) after the scrubbed user-doc write; a failure of the tombstone write does not fail the deletion. New `Constants.COLLECTION_DELETED_ACCOUNTS`. Rules: `match /deleted_accounts/{docId}` — read/create for super admin or `canManageUsersModeration`, update denied for all, delete super-admin only.

## P2 — Small robustness

- `chat/ChatDetailViewModel.kt`: the double `observeChats()` subscription removed — one shared `sharedChats` StateFlow (WhileSubscribed 5000) now feeds both `chatPreview` and `allChatsForForward` (halves the chats-list listener cost on the chat screen; spec §13).
- `notifications/WesalFirebaseMessagingService.kt`: STORY and CHANNEL_POST notifications now route through the user's chosen message-tone channel (`messageChannelId` + `customToneUri`, same as GROUP_MESSAGE) instead of the fixed silent `CHANNEL_STORIES`/`CHANNEL_CHANNELS` (spec §2.5). The `CHANNEL_CHANNELS` channel is still created in WesalApplication (harmless).

## Static verification performed

- Brace/paren/bracket balance = 0 net on all 17 edited Kotlin files (string/comment-stripped scan) and on firestore.rules (88/88).
- Grep confirms zero remaining references to removed APIs: `isGlobalCustomerFrameEnabled`, `openHiddenChatsTrigger`, `requestOpenHiddenChats`, `consumeOpenHiddenChats`, `openHiddenChatsFromSettings`, `showUnlockDialog`, `showRecoveryDialog`.
- Spot-read after editing: setOwnFrame gate, tombstone block, observeAppUpdateConfig/updateAppUpdateConfig, MainActivity dialog logic, Settings dialog structure, rules users block.

## Not done / known limits

- True server-side session/token revocation (§10.3) still needs a deployed backend (custom claims / Admin SDK) the repo doesn't have; session "terminate" remains the Impl A client self-check. Unchanged from round 1's documented partial.
- Rules edge: an owner write that changes ONLY frameExpiresAt while wearing an ungranted legacy frame is allowed via the "frame unchanged" arm — intentional (expiry bookkeeping on a worn frame), it cannot grant a new frame.
- The forced-update flow needs a durable APK URL: GitHub Actions artifact links require login and expire in 30 days. Recommended: publish the APK as a GitHub Release asset (or keep using the existing tinyurl `Constants.APK_DOWNLOAD_URL`, which is the dialog's fallback when apkUrl is blank) and paste that URL into the new admin card.
- Rules changes take effect only when the owner deploys `WesalAndroid/firestore.rules` to the named DB in the Firebase console (compile-check in the Rules Playground first).
