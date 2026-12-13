# FIXLOG R4-F child3 — Settings / Admin UI / Startup rows

Scope: only the assigned files were edited (SettingsScreen.kt, AdminVerificationScreen.kt,
UserPreferencesDataStore.kt additive key only, AndroidManifest.xml, WesalApplication.kt,
MainActivity.kt) + 2 new files (core/util/PerfTrace.kt, notifications/BatteryExemptionCard.kt).
The SettingsScreen account-card region (~:600-660) was NOT touched. Nothing committed.
No Gradle in this VM — verification = python brace/paren balance (all 7 edited/created
Kotlin files BALANCED) + targeted greps. Line numbers below are post-edit.

## 1) P1-4 (§2.4 battery exemption) — CLOSED
- `AndroidManifest.xml:22` — added `REQUEST_IGNORE_BATTERY_OPTIMIZATIONS` uses-permission.
- `data/local/UserPreferencesDataStore.kt:596-613` — additive only: `batteryExemptionCardDismissedFlow(): Flow<Boolean>`
  (combine of dataStore data + _activeUidFlow, `boolKey(uid, "battery_exemption_card_dismissed")`, same
  per-account pattern as the other bool prefs) + `setBatteryExemptionCardDismissed(Boolean)` suspend setter.
  Nothing else in the file touched (git diff for this file = +18 lines, 0 deletions).
- NEW `notifications/BatteryExemptionCard.kt` — @Composable card; renders nothing when
  `PowerManager.isIgnoringBatteryOptimizations(packageName)` is true (re-checked on every ON_RESUME
  via LifecycleEventObserver) OR the dismissed flag is set. Otherwise bilingual (strings.isEnglish
  pattern) explanation that battery optimisation can block incoming-call ringing, an "Allow" button
  firing `Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).setData(Uri.parse("package:"+packageName))`,
  and a "Not now" dismiss that persists the flag via the caller callback.
- Hook: `settings/SettingsScreen.kt` — VM exposes `batteryExemptionCardDismissed` StateFlow +
  `setBatteryExemptionCardDismissed()` (VM :169-175); screen collects it (:536) and renders
  `BatteryExemptionCard(...)` at the TOP of the notifications dialog's content column (:1652).
  Note: this screen has no inline notifications *section* — notifications live in that dialog,
  so the dialog top is the least invasive hook (3 lines + collect).

## 2) P1-7 (§9.6 official identity editor) — CLOSED (UI+VM; one cross-agent dependency)
- VM reaches `userRepository` directly (already injected) — no blocker.
- `admin/AdminVerificationScreen.kt:895-925` — new `updateOfficialIdentityPhoto(context, uri)`:
  runs under op key `official_identity`; uploads via the existing helper
  `uploadProfileMediaToStorageOrSmallFallback(ctx, storagePath="official_identity/official_photo_<ts>.jpg", uri, maxSide=720, quality=88)`.
  IMPORTANT signature note: in the current tree the helper still returns `String` (not Result) and
  can still return an inline `data:` fallback string, so the VM treats a blank result OR a
  `data:`-prefixed result as failure and never writes it as the official photo; exceptions are
  caught the same way. If the sibling P1-2 change later makes it throw/return Result, only this
  call site needs adjusting.
- Then calls `userRepository.updateOfficialChatIdentity(url)` — **CROSS-AGENT**: that suspend
  `Result<Unit>` function does not exist in the tree yet; it is being added by another agent with
  exactly that name/signature. This file will not compile until it lands. On success the VM stores
  `officialChatPhotoUrl` (:323-324), posts the screen's existing status banner message
  (_statusMessage, rendered at the top of the admin screen) and reloads channels.
- Card UI: in `AdminWesalTeamSection` (WESAL_TEAM section), gated at the call site on the SAME
  permission expression the screen uses for frame/neon management:
  `adminPermissions.isFullSuperAdmin || adminPermissions.canManageFramesAndNeon || adminPermissions.canManageLibrary`.
  Card shows the current official photo preview (`officialChatPhotoUrl.ifBlank { officialTeamChannel?.avatarUrl }`,
  AsyncImage via wesalImageModel, 76dp circle), a PickVisualMedia picker (same pattern as
  AdminFrameAndNeonDialog's imagePicker, declared unconditionally at section top), and an upload
  button disabled while the `official_identity` op is busy. Success/failure surface through the
  existing _statusMessage banner.

## 3) P2-5 (§3.6 session-link token masking) — CLOSED
- `settings/SettingsScreen.kt:1828-1870` (sessions dialog): the token is no longer rendered as
  text at all — the old Surface with `Text(tok)` + tap-to-copy (clipboard + Toast echoing the
  token!) was removed. Replacement: `WesalQrCodeBox(payload = tok, size = 180.dp)` (:1837) + a
  system Share button (`Intent.ACTION_SEND`, type text/plain, EXTRA_TEXT = tok, via createChooser).
- The dialog previously showed the PLAIN token and its copy action copied the raw token, so the
  QR/share payload is exactly that raw token (no URL construction existed to mirror).
- Token creation (`createSessionLinkToken`) and deep-link handling untouched.
- Side effect: `LocalClipboardManager`/`AnnotatedString`/`Toast` are now unused in this file
  (warnings only, left in place deliberately to keep the diff minimal).

## 4) P2-6 (§9.11 admin double-submit) — CLOSED
- VM (`admin/AdminVerificationScreen.kt:303-320`): `_busyOps`/`busyOps: StateFlow<Set<String>>` +
  `runOp(key, block)` (drops re-entry with the same key, always removes the key in finally).
  The existing global `_busy` flag is untouched and still set inside the op bodies.
- ALL 33 pre-existing VM action functions were converted from `viewModelScope.launch` to
  `runOp("<key>")` (grep: 34 `runOp("` call sites = 33 + the new official-identity op):
  replySupportTicket `ticket_reply_$ticketId`, setSupportTicketStatus `ticket_status_$ticketId`,
  refreshAll `refresh`, loadAllChannels `channels_load`, inspectUser `inspect_$uid`,
  applyVerification `verify_${target.uid}`, applyFrame `frame_${target.uid}`,
  saveAppUpdateConfig `app_update_save`, toggleGlobalCustomerFrame `global_frame_toggle`,
  saveGlobalCustomerDefaults `global_defaults_save`, applyNeon `neon_${target.uid}`,
  applyIcon `icon_${target.uid}`, applyNameplateColor `nameplate_${target.uid}`,
  deleteUser `delete_${target.uid}`, saveGlobalAppearance `appearance_save`,
  assignModerator `moderator_$targetUid`, reviewSubscription `sub_review_$reqId`,
  warnUser `warn_${target.uid}`, deleteAccountPermanently `delete_permanent_${target.uid}`,
  banUser + unbanUser share `ban_${target.uid}`, setHiddenFromSearch `hide_${target.uid}`,
  updateReport `report_$reportId`, inspectReportedChat `report_chat_${report.reportId}`,
  setChannelSuspended `channel_suspend_${channel.channelId}`, deleteChannel `channel_delete_${channel.channelId}`,
  publishOfficialTeamPost `team_post`, saveWelcomeConfig `welcome_save`, sendWelcomeTestToSelf `welcome_test`,
  publishOfficialAnnouncement `announcement_publish`, deleteAuditLog `log_delete_$logId`,
  clearAuditLogs `logs_clear_$collectionName`, openDirectChatWithUser `open_chat_$uid`.
  `return@launch` inside converted functions became `return@runOp` (refreshAll, loadAllChannels ×2,
  publishOfficialTeamPost); the one remaining `return@launch` (:412) is in updateSearch, which was
  intentionally NOT converted (debounced search job, not an action). No operation logic changed.
- UI binding: screen collects `busyOps` (:1035) and passes it to every section/dialog
  (24 `busyOps = busyOps` call sites). Bound `enabled` on every button that directly fires an op:
  top-bar refresh; inspected-user unban; warn/hide/delete dialog confirms; AdminVerificationDialog
  (grant + revoke), AdminBanDialog confirm, AdminReportReviewDialog save, AdminFrameAndNeonDialog
  (neon/nameplate/icon/frame apply + remove/reset), AdminUsersListSection ban + chat chips
  (SmallAdminChip gained an `enabled` param, dimmed via alpha), AdminSupportTicketsSection status
  chips + reply send, AdminReportsSection open-chat, AdminBansWarningsSection unban,
  AdminChannelsSection suspend/delete, AdminVerificationAndAppearanceSection global-defaults apply
  + global-frame switch, AdminWesalTeamSection publish (+ official photo button), AdminWelcomeConfigSection
  save/test, AdminAnnouncementsSection publish, AdminAuditLogsListSection per-log delete + clear-all
  confirm (per-site `clearOpKey` = `logs_clear_<collection>` passed from each call site),
  AdminSettingsSection frame switch + update-config save + resync, AdminSubscriptionRequestsSection
  review confirm, AdminModeratorsSection save/revoke, AdminGlobalAppearanceSection save/reset.
  Buttons that only open a dialog or navigate were left unbound on purpose — the op fires (and is
  gated) at the confirm inside, and runOp drops duplicates regardless.
  Not bound: the frames-animation master Switch in AdminVerificationAndAppearanceSection calls
  WesalFrameLibrary.setFramesAnimationEnabled directly (not a VM op; pre-existing pattern).

## 5) P2-9 (§10.5 deletion disclosure) — CLOSED
- `settings/SettingsScreen.kt`: new `showDeletionInfoDialog` state; entry button
  "Deletion & data retention / الحذف والاحتفاظ بالبيانات" at the bottom of the Privacy dialog
  (:1573 area) opening a bilingual disclosure dialog (Arabic + English paragraphs stacked,
  matching the file's dialog pattern) covering: (a) what deletion removes (profile, photo,
  account data, sign-out everywhere, @username released, irreversible); (b) minimal tombstone +
  identifier hashes retained for abuse prevention / banned-account re-registration, with no chat
  content kept for that purpose; (c) messages sent inside other people's chats are NOT deleted
  from their devices/history.
- The account-deletion confirmation DOES live in SettingsScreen itself (showDeleteAccountDialog),
  so the same disclosure is linked from inside it via a TextButton (:1187). ProfileScreen.kt was
  not edited and needs no change for this row.

## 6) P2-10 (§13.2 measurement) — CLOSED
- NEW `core/util/PerfTrace.kt` — `object PerfTrace`, DEBUG-gated via BuildConfig.DEBUG:
  `mark(tag)` stores SystemClock.uptimeMillis() in a ConcurrentHashMap; `logElapsed(tag, fromTag)`
  writes "WesalPerf" Logcat lines; both no-op in release.
- `WesalApplication.kt:56-80` — `PerfTrace.mark("app_oncreate_start")` as the first statement of
  onCreate; DEBUG-only StrictMode: thread policy detectDiskReads/Writes/Network + penaltyLog,
  VM policy detectLeakedClosableObjects + penaltyLog (imports android.os.StrictMode + PerfTrace added).
- `MainActivity.kt` — `PerfTrace.mark("main_oncreate")` at onCreate entry (:54); new one-shot
  `onResume` once-guard that posts to the decor view and logs
  `PerfTrace.logElapsed("first_frame", "app_oncreate_start")` (exactly one onResume override).

## 7) P1-10 (§13.4 sessions sync wiring) — CLOSED (UI+VM; one cross-agent dependency)
- `settings/SettingsScreen.kt` VM :152-166: `sessionsSyncState: StateFlow<ChatListSyncState>`
  = `sessionsRefreshKey.flatMapLatest { userRepository.observeSessionsSyncState() }`
  (stateIn, initial ChatListSyncState() = LOADING), collected alongside the existing deduped
  `sessions` flow, which is unchanged. `retrySessionsSync()` bumps the refresh key to restart
  collection. **CROSS-AGENT**: `observeSessionsSyncState(): Flow<ChatListSyncState>` does not
  exist in the tree yet; coded against the exact assigned signature (ChatListSyncState already
  exists in domain/model with status LOADING/READY/ERROR + errorMessage). Won't compile until
  the repository sibling change lands.
- Sessions dialog (:1747-1790): LOADING → CircularProgressIndicator + "Loading sessions…";
  ERROR → errorMessage (fallback bilingual text) + full-width Retry OutlinedButton calling
  retrySessionsSync(); READY → existing session list rendered unchanged below.

## 8) P2-3 (§3.3 remainder — Coil disk-cache half) — CLOSED (follow-up addition)
- `WesalApplication.kt:198-202` — in `rememberSignedInAccountLocally()`, the uid→uid switch
  branch already cleared Room caches + Coil memory cache; added the matching disk-cache clear
  right next to it, same runCatching style:
  `runCatching { coil.Coil.imageLoader(this@WesalApplication).diskCache?.clear() }`
  with an explanatory comment. (The Room ownerUid half of §3.3 belongs to another agent's files.)

## Verification
- Python brace/paren/bracket counter (strings/comments stripped): all 7 Kotlin files BALANCED
  (SettingsScreen 547/547, AdminVerificationScreen 1361/1361, UserPreferencesDataStore 210/210,
  WesalApplication 43/43, MainActivity 49/49, PerfTrace 5/5, BatteryExemptionCard 17/17).
- Greps confirm: 34 runOp call sites, 24 busyOps call-site passes, single onResume, token no
  longer rendered/copied anywhere in SettingsScreen.
- NOT verified: actual compilation (no Gradle/Android SDK in this VM) — expected to be blocked
  only by the two flagged cross-agent functions (updateOfficialChatIdentity,
  observeSessionsSyncState) until the sibling changes land.
