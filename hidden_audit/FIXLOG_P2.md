# WESAL Phase-2 Fix Log (Sections 5–13 + owner admin-only customization rule)

Started 2026-11-27. Constraint: lose nothing — Firebase project, package, user IDs/data, features and tests preserved. P0 (calls/messaging/login/contacts) already done — not redone. No gradle run (no Java in VM), no GitHub push, root Sabq files untouched, no secrets logged.


---

## LAUNCH / SPLASH (owner-reported) — FIXED
- **Problem:** On Android 12+ the system launch screen showed the adaptive launcher icon small in the centre on a dark background. `res/values/themes.xml` (`Theme.Wesal.Splash`) only set the AndroidX *compat* attributes (`windowSplashScreenAnimatedIcon` etc.), which the platform splash on API 31+ ignores — there was no `values-v31` theme, so the platform fell back to the launcher icon.
- **Fix:** NEW `WesalAndroid/app/src/main/res/values-v31/themes.xml` defining `Theme.Wesal.Splash` with the PLATFORM attributes:
  - `android:windowSplashScreenBackground` = `@color/wesal_black` (identical to `Theme.Wesal`'s `android:windowBackground`, so the starting window matches the first app frame),
  - `android:windowSplashScreenAnimatedIcon` = `@android:color/transparent`,
  - `android:windowSplashScreenIconBackgroundColor` = `@android:color/transparent`,
  - `android:windowSplashScreenAnimationDuration` = 0, same `postSplashScreenTheme`.
- `MainActivity` untouched: `installSplashScreen()` + `setKeepOnScreenCondition { false }` already in place (splash is never held).
- **Honest note:** Android always shows a system starting window — it cannot be removed entirely. With a transparent icon and a background equal to the app background, that window becomes an invisible plain transition straight into the home UI: no icon, no dark splash picture.

## §4 SEARCH leftovers — FIXED
Files: `core/util/WesalIdUtils.kt`, `data/repository/UserRepositoryImpl.kt` (`searchUsers`), `groups/GroupsScreen.kt`.
- Added `WesalIdUtils.isSpecSearchNumericId()` = exact spec range **10000..100000** for SEARCH.
- `searchUsers` reworked:
  - Numeric queries are now **exact-only within 10000..100000** (was: up to 1,000,000 with contains/prefix matching + a hardcoded "1001" special case that surfaced admin 10001/10002 — all removed). Out-of-range numeric input falls through to public-ID/name lookup only.
  - Name search: bounded pagination over the users collection, **5 pages × 120 = up to 600 users scanned** (was: first 120 newest only), matching the existing name/nameLowercase/nameWords fields (prefix + contains).
  - Errors no longer swallowed: individual lookup failures are tolerated, but if EVERY lookup fails the function throws `IllegalStateException` so callers surface an error instead of a fake "no results". `GroupsScreen` search call wrapped in `runCatching` (Contacts/CallHistory already were).
- **Deliberate exception (documented tension):** the exact resolvers `findExactUserByNumericId` / `findUserByPublicIdOrUid` (used by invite links, QR landing, contact-request targeting) keep the wider 10000..1,000,000 acceptance range, because production IDs were allocated up to 1,000,000 — restricting those resolvers to the spec's search range would strand existing accounts, violating the owner's lose-nothing constraint. The spec range is enforced where the spec puts it: in *search*.

## §5 PROFILE / COVER / FRAMES — VERIFIED (no change needed) + one documented remainder
- Verified in `UserRepositoryImpl.updateProfileImages` / `removeProfileCover` / `removeProfilePhoto`: cover & avatar changes upload to Firebase Storage (`avatars/{uid}/…`), the returned download URL is written to the user doc (public + private mirror), and the write is **read back from the server** for verification before success is reported. Deletes clear both public and private references. Frame choice persists in the user doc (`frameId`/`frameExpiresAt`), not in temp paths. Royal default frame work (parent, earlier) untouched.
- **Remainder (kept deliberately, P1-11):** `ImageEncode.uploadProfileMediaToStorageOrSmallFallback` still falls back to a small base64 copy stored in Firestore if the Storage upload fails. It is a database reference (not a temp/local path) and prevents avatar saves from hard-failing while the deployed storage rules are unverified (see P0 storage.rules note). Removing it before the owner confirms the deployed rules would risk breaking profile saves — left for a follow-up once deployment is verified.

## §6.1 VERIFICATION BADGE SHAPES — FIXED
Files: `core/util/WesalFrameCatalog.kt`, `presentation/components/WesalVerifiedMark.kt`.
- Root cause: seal types carried colour/glow only; every surface rendered the same starburst silhouette (or, in two places, the stock blue check).
- Added `VerificationSealShape` enum (STARBURST, CIRCLE, SHIELD, DIAMOND, HEXAGON, OCTAGON) and a `shape` property on `VerificationSealType`, assigned per type (RED/CRIMSON/RUBY=SHIELD; GOLD/ROYAL_BLUE/PLATINUM/BRONZE/ORANGE=OCTAGON; GREEN/SILVER/EMERALD/PEARL=CIRCLE; CYAN/ROSE/SAPPHIRE/COSMIC=DIAMOND; BLACK/PURPLE/OBSIDIAN=HEXAGON; remainder STARBURST).
- `WesalVerifiedMark` now draws the seal's own shape path (all five silhouettes implemented) with the existing colour/glow/check rendering.
- Coverage verified: profile, chat list, chat header, search results and contacts all render through `WesalVerifiedMark` and pass the user's `verificationType`. The only two remaining `Icons.Default.Verified` usages are NOT per-user badges (ChatDetail official-chat banner; HomeScreen admin button) and were left as-is.

## §7 QR — FIXED
File: `profile/AccountShareScreen.kt`.
- Root cause: `WesalQrScannerDialog` existed but was never invoked — the "scan" button was decorative.
- Wired the scanner into AccountShareScreen: a successful scan extracts the `id=` value from the WESAL invite payload and routes through the existing `onOpenInviteId` → `InviteLandingScreen`, which already handles deleted / hidden-from-search / not-found accounts with proper messages.
- Payload verified: the generated QR encodes only the public numeric/public WESAL ID invite link — no tokens, emails, phone numbers or private data.
- Also completed the half-finished share surface: added **Save QR to gallery** (`saveQrBitmapToGallery`) and **Share QR image** (`shareQrBitmapViaFileProvider`) buttons next to the existing copy-link / share-link actions.

## §8 HIDDEN CHATS — FIXED
Files: `chat/ChatsListScreen.kt`, `WesalAndroid/firebase/functions/src/index.ts`.
- **Recents exposure:** while the hidden-chats view is unlocked on screen, the window now sets `FLAG_SECURE` (via `DisposableEffect`, cleared on close/dispose) — hidden chats no longer leak into Android Recents thumbnails or screenshots of that surface. Password-only-via-search behaviour unchanged.
- **Dead server branch removed honestly:** the Cloud Function notification path contained a suppression branch keyed on a `hiddenChatIds` field that **no client code ever writes**. Chosen fix: remove the dead branch (with an explanatory comment) rather than start writing the field — user docs are readable by any signed-in user under the current rules, so storing the hidden-chat list in the user doc would *leak* exactly what §8 tries to protect. Suppression of hidden-chat notifications remains client-side in `WesalFirebaseMessagingService` (DataStore-backed), which is where the list safely lives.

## §9 ADMIN INBOX (verification / reports / support) — FIXED (support was missing)
Files: `admin/AdminVerificationScreen.kt` (+ repository already complete in `UserRepositoryImpl`).
- Verified already-working paths: verification/subscription requests → `AdminSection.SUBSCRIPTION_REQUESTS` (`AdminSubscriptionRequestsSection`); abuse reports → `AdminSection.REPORTS` (`AdminReportsSection`). Both land in the panel today.
- **Support tickets were the gap:** `observeAllSupportTickets()` / `replySupportTicket()` / `updateSupportTicketStatus()` were fully implemented in the repository with **zero UI callers** — user support requests never reached any admin.
- Added end-to-end admin UI:
  - `AdminSection.SUPPORT_TICKETS` (new section #23, icon SupportAgent; visible to full super admin, or delegated admins with `canManageReports`/`canManageUsersModeration`).
  - VM: `supportTickets` flow, ticket selection, `supportTicketMessages` thread flow, `replySupportTicket()`, `setSupportTicketStatus()`.
  - `AdminSupportTicketsSection`: status filter chips (ALL/OPEN/IN_PROGRESS/RESOLVED/CLOSED), ticket cards showing **reference number**, subject, requester name + public/numeric ID, status, last reply preview and time; thread view with the original message, admin/user bubbles, reply box, and status change chips. Replies/status go through the existing repository methods (which stamp admin identity server-side fields as before).

## §10.3 BAN ENFORCEMENT (rules) — FIXED as far as repo code allows
File: `WesalAndroid/firestore.rules` (WESAL's own rules; root Sabq rules untouched).
- Added `isCurrentlyBanned()` helper: signed-in, not super admin, own user doc exists, `isBanned == true`, and (`banExpiresAt` absent/0 = permanent, or `banExpiresAt > request.time`). Absent field/doc ⇒ **not banned** (no lock-out of legitimate/legacy users).
- Applied `!isCurrentlyBanned()` to read/create/update on: `chats`, `chats/messages`, `groups`, `stories`, `calls` (+ ICE `candidates`). The `users` collection is intentionally NOT gated, so a banned user can still read their own doc and see ban status/reason, and admin/mod flows are untouched.
- **Honest limits:** (1) Firestore rules cannot revoke an already-issued Firebase Auth ID token or inject custom claims — true instant token revocation needs an Admin SDK backend/Cloud Function, which this repo does not currently deploy for WESAL (the functions folder is not wired to the WESAL project in any firebase.json). Until then, a banned user's existing token stays technically valid for non-gated collections (e.g. reading public user docs) until it expires (~1h); all social write/read surfaces above are closed immediately. (2) Rules must be compile-checked in the Firebase console Rules Playground and deployed by the owner (no CLI credentials in this VM). (3) Minor remainder: `stories/{id}/viewers` create is not ban-gated (view receipts only).

## §11 THEMES — VERIFIED + preview added
Files: `admin/AdminVerificationScreen.kt`.
- Verified: admin edits `system_config/global_appearance` via `updateGlobalAppearance`; every device observes it via `observeGlobalAppearance` and applies it centrally — the reach-all-devices path was already implemented (audit §11.3).
- Added the missing piece: a **live preview card** in `AdminGlobalAppearanceSection` rendered from the *draft* colours (background/surface/text/primary/accent/icon tint, with 0 = fall back to current palette) — a mock chat row + primary/accent pills — shown before the save row, plus a warning when the theme is disabled.

## §12 GROUP-ADD PRIVACY — VERIFIED client-side (already enforced); server remainder logged
- Verified: `GroupRepositoryImpl.filterAllowedGroupMembers` (honours each user's `GroupAddPrivacy`: EVERYONE / CONTACTS_ONLY / NOBODY + block check) is enforced in BOTH `createGroup` and `addMembers`, with clear Arabic errors naming the blocked adds. Self-join via invite/QR and join-request approval are consent-based by design and were not "added by others" paths.
- **Server remainder:** `firestore.rules` groups update allows group admins to change `memberIds` without checking each added member's privacy setting — rules cannot cheaply express per-user privacy+block checks for arbitrary member lists. Client enforcement covers all official-app paths; a modified client could bypass it. Closing this fully needs a callable Cloud Function for group membership changes (backend not deployed for WESAL yet).

## §13 PERFORMANCE / CHATS LIST STATE + MANIFEST — FIXED
Files: `domain/model/WesalModels.kt`, `domain/repository/WesalRepositories.kt`, `data/repository/ChatRepositoryImpl.kt`, `chat/ChatsListViewModel.kt`, `chat/ChatsListScreen.kt`, `app/src/main/AndroidManifest.xml`.
- Root cause: the chats snapshot listener swallowed errors (`error -> trySend(emptyList())`), so a broken listener looked exactly like "no chats", forever, with no loading or error state anywhere.
- Added `ChatListSyncState`/`ChatListSyncStatus` (LOADING/READY/ERROR) + `ChatRepository.observeChatListState()`; `ChatRepositoryImpl` now publishes state from the same listener (first snapshot → READY, listener error → ERROR with the real message).
- `ChatsListViewModel`: the four separate `observeChats()` subscriptions (chats, message requests, archived count, hidden count) were consolidated into ONE shared source keyed by a retry counter; exposes `chatListState` + `retryChats()`.
- `ChatsListScreen` empty branch: LOADING → spinner + "جاري تحميل المحادثات…" (always stops — state is driven by the listener itself); ERROR → reason + "إعادة المحاولة" retry button (re-subscribes); READY + empty → the original friendly empty state.
- Manifest: added legacy `BLUETOOTH` / `BLUETOOTH_ADMIN` with `maxSdkVersion="30"` alongside `BLUETOOTH_CONNECT` (audit note: nearby-device flows on API 26–30). `versionCode` intentionally left at 1 (release versioning is the owner's call).

## B) OWNER RULE — CUSTOMIZATION IS ADMIN-ONLY — FIXED
Files: `profile/ProfileScreen.kt`, `domain/repository/WesalRepositories.kt`, `data/repository/UserRepositoryImpl.kt`, `admin/AdminVerificationScreen.kt`.
- **Removed** the self-service "تخصيص المظهر والأيقونة" card (26 nameplate colours + animated icon picker) from ProfileScreen — regular users no longer see or use it. Replaced with a small read-only note (shown only when the user actually has a granted icon / non-default colour) explaining the colour/icon is set by WESAL admins. Users keep whatever an admin granted them; rendering of granted colour/icon is unchanged everywhere.
- Removed the now-dead `ProfileViewModel.updateSelfCustomization` helper.
- **Repository hardening:** `UserRepositoryImpl.updateSelfCustomization` now refuses nameplate/icon changes unless the caller's own numeric ID is in `Constants.ADMIN_NUMERIC_IDS` (10001/10002) — the legacy self path can no longer be used by a regular account even if invoked directly. Other fields (e.g. photoRemovedBg) unaffected.
- **Admin path completed:** frames and icons were already grantable from `AdminFrameAndNeonDialog`; nameplate colour was the missing one. Added:
  - `UserRepository.setAccountNameplateColor(targetUid, colorKey)` (+ impl) following the exact `setAccountIcon` pattern: server-side permission check (`isFullSuperAdmin || canManageFramesAndNeon`), protected-admin target guard, merge-write of `nameplateColor`, and an admin audit-log entry (`NAMEPLATE_COLOR_GRANTED` / `NAMEPLATE_COLOR_RESET`).
  - `AdminVerificationViewModel.applyNameplateColor(...)`.
  - A 5th tab "لون الاسم" in `AdminFrameAndNeonDialog`: colour chips from `WesalNameplateColorPreset`, a live nameplate preview with the target's display name, Apply / Reset actions.

## Verification performed in this phase
- No Gradle build possible in this VM (no Java/Android SDK) — same constraint as P0. All edits were anchored to exact existing code, brace/paren balance of every edited Kotlin file and of `firestore.rules` verified programmatically (0/0), and cross-references (interface↔impl, VM↔dialog call sites, section router) checked by grep.
- NOT done here (by instruction): no GitHub push, no Gradle, root Sabq files untouched, no secrets added anywhere.

## Owner / console items still required (unchanged from P0 + new)
1. Firebase console: confirm which rules/functions are ACTUALLY deployed for project `idyllic-axon-mw1rw` + named DB; deploy `WesalAndroid/firestore.rules` (after Rules Playground compile check) and `WesalAndroid/storage.rules`.
2. Rotate the exposed TURN credentials; set TURN + signing secrets in GitHub Actions.
3. GitHub sign-in for the final push; then verify the Actions APK build passes.
4. Real-device acceptance tests per spec §§14–15 (incl. splash on an Android 12+ device, QR scan of another account, hidden-chats Recents check while unlocked, banned-account behaviour with a test user).
