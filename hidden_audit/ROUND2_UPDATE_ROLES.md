# WESAL — Round 2 Investigation: Forced App Update & Moderator Role

Date: 2026-11-27. READ-ONLY investigation (no app code edited). All paths relative to
`WesalAndroid/app/src/main/java/com/wesal/messenger/` unless stated otherwise.

---

## A) FORCED APP UPDATE

### A.1 Current versioning — ⚠️ BLOCKER FOUND

- `WesalAndroid/app/build.gradle.kts:21` — `versionCode = 1` (hard-coded, never incremented).
- `WesalAndroid/app/build.gradle.kts:24` — `versionName = "1.0.0-$buildSha"` where `buildSha` is the
  first 7 chars of `GITHUB_SHA` (or `"local"`). So every CI build has a *different versionName string*
  but the **same versionCode 1**.
- `buildConfig = true` (`build.gradle.kts`, `buildFeatures` block), so AGP auto-generates
  `BuildConfig.VERSION_CODE` (Int) and `BuildConfig.VERSION_NAME` (String) — no manual declaration
  needed. The app already consumes BuildConfig values:
  - `BuildConfig.VERSION_NAME` written to Firestore on login/session: `data/repository/AuthRepositoryImpl.kt:910`
    (`"appVersion"`) and `:925` (`"lastAppVersion"`); also `data/repository/UserRepositoryImpl.kt:1159`.
  - `BuildConfig.BUILD_STAMP` (custom field, build.gradle.kts:25) shown in Settings
    (`settings/SettingsScreen.kt:925`) and chat diagnostics (`chat/ChatDetailScreen.kt:571`).
  - `BuildConfig.TURN_URL/USERNAME/CREDENTIAL` in `calls/WebRtcCallManager.kt:123,141-145`.

**Consequences for a forced-update feature:**
1. Comparing `versionName` strings is unreliable (contains a git SHA, not a sortable version).
2. Comparing `versionCode` is the correct mechanism, but today it is always `1` — a remote
   `latestVersionCode > 1` check would flag *every installed copy forever*, and worse,
   **Android will refuse to install a new APK over an old one with an equal/lower versionCode**
   ("App not installed"). Versioning must be fixed *first* (see A.4 step 0).

### A.2 Existing remote-config mechanism — the pattern to copy

There is **no** existing update/version config: searches for `app_config`, `minVersion`,
`latestVersion`, `forceUpdate`, `maintenance`, `checkUpdate`, `updateAvailable` across all `.kt`
return **zero hits**. No Firebase Remote Config dependency either.

But the app already has a proven central-config channel — Firestore `system_config` collection:

- `core/util/Constants.kt:31` — `COLLECTION_SYSTEM_CONFIG = "system_config"`.
- `data/repository/UserRepositoryImpl.kt:1599-1630` — `observeGlobalAppearance()`: a **live snapshot
  listener** on `system_config/global_appearance`, mapping fields into `GlobalAppearanceConfig`
  (`domain/model/WesalModels.kt:173`). Missing doc / error ⇒ emits the default config (fail-open).
- `data/repository/UserRepositoryImpl.kt:1632-1660+` — `updateGlobalAppearance(config)`: admin write
  with permission gate (`isFullSuperAdmin || canCustomizeGlobalTheme`), `SetOptions.merge()`,
  plus an admin audit-log entry. One-shot reads of the same doc at `:2201`, `:2208`, `:2226`.
- Rules already allow it: `WesalAndroid/firestore.rules:125-128` — `system_config/{docId}`:
  **read: any signed-in user**; write: super admin or moderator with `canCustomizeGlobalTheme` /
  `canBroadcastAnnouncements`. A new doc in this collection inherits these rules with **no rules change**.
- Other fixed docs in the same style: `system_config/admin_settings` (read in
  `data/repository/AuthRepositoryImpl.kt:302`) and the official-chat `welcome_config`
  (`AuthRepositoryImpl.kt:830`, `ChatRepositoryImpl.kt:761`).

### A.3 Where a startup check hooks in

- `presentation/MainViewModel.kt:44-45` — `globalAppearance` is already exposed as an **Eagerly**
  `StateFlow` from `userRepository.observeGlobalAppearance()`. This is the exact slot for a sibling
  `appUpdateConfig` flow.
- `MainActivity.kt:52-60` — `setContent` collects `mainViewModel` flows (`appSettings`,
  `globalAppearance`, `startDestination`, `authUid`, …) and hosts `WesalNavHost`. A blocking update
  dialog rendered here (above the NavHost) covers every destination, including the login flow —
  important because the update must also reach logged-out users.
- Note: `observeGlobalAppearance()` emits defaults until the user is signed in
  (`UserRepositoryImpl.kt:1600-1601`: `uid == null → flowOf(default)`), because its listener is keyed
  off auth state. Rules require sign-in to read `system_config`, so a pre-login update check is
  impossible with current rules; checking **immediately after sign-in / at Home** is the pragmatic
  hook (the config flow starts the moment `authUid` becomes non-null). If pre-login blocking is ever
  wanted, the rules read for one specific doc would need relaxing — not recommended.

### A.4 Recommended implementation (smallest robust design)

**Step 0 — fix versioning (prerequisite, in `WesalAndroid/app/build.gradle.kts`):**
- Derive `versionCode` from CI run number, e.g.
  `versionCode = (System.getenv("GITHUB_RUN_NUMBER")?.toIntOrNull() ?: 1) + OFFSET`, with `OFFSET`
  chosen so the first new build exceeds 1 (e.g. `+ 100`), and set `versionName = "1.1.0"` manually per
  release. Without this, forced update cannot work and side-load updates won't install.

**Step 1 — config doc:** `system_config/app_update` (same collection ⇒ existing rules apply):

| field | type | meaning |
|---|---|---|
| `latestVersionCode` | number | versionCode of the newest published build |
| `minSupportedVersionCode` | number | below this ⇒ mandatory (blocking) |
| `apkUrl` | string | direct download URL (see A.5) |
| `messageAr` / `messageEn` | string | owner-written notice text |
| `mandatory` | bool | if true, even `latest`-band users below `minSupported` can't dismiss (same as min check; keep both for a simple "force everyone below latest" switch) |
| `enabled` | bool | master switch, default false |
| `updatedAt`, `updatedByUid` | number/string | audit, mirroring `global_appearance` |

**Step 2 — client (mirror the GlobalAppearance trio exactly):**
- Model `AppUpdateConfig` in `domain/model/WesalModels.kt` next to `GlobalAppearanceConfig:173`.
- Repository: `observeAppUpdateConfig()` + `updateAppUpdateConfig()` in `UserRepositoryImpl`
  (copy of `:1599`/`:1632`), declared in `domain/repository/WesalRepositories.kt` beside
  `observeGlobalAppearance`. Reuse the same write-permission gate.
- `MainViewModel`: expose `appUpdate: StateFlow<AppUpdateConfig>` Eagerly (like `:44-45`) and a
  derived `updateRequired` = `enabled && (BuildConfig.VERSION_CODE < minSupportedVersionCode ||
  (mandatory && BuildConfig.VERSION_CODE < latestVersionCode))`.
- `MainActivity` (inside `setContent`, above `WesalNavHost`): if `updateRequired`, show a
  **non-dismissable** `AlertDialog` (no dismiss-on-backdrop, no close button) with the owner's
  message and one button "تحديث الآن / Update now" firing
  `Intent(Intent.ACTION_VIEW, Uri.parse(apkUrl))`. If `VERSION_CODE < latestVersionCode` but not
  mandatory, optionally show a dismissable version of the same dialog once per session.

**Step 3 — failure behaviour (fail-open, by design):**
- Offline, config doc missing, listener error, or empty `apkUrl` ⇒ emit default config
  (`enabled=false`) ⇒ **no dialog, app fully usable** — identical to how
  `observeGlobalAppearance()` degrades at `UserRepositoryImpl.kt:1606-1609`. A config typo can never
  brick the installed base; the owner fixes the doc and the live listener picks it up within seconds
  (snapshot listener, no app restart needed).
- Users already on `latestVersionCode` see nothing — the comparison is purely local.

**Step 4 — admin UI:** Add the fields to the existing **ADMIN_SETTINGS** section
(`AdminSection.ADMIN_SETTINGS`, `admin/AdminVerificationScreen.kt:110`, rendered by
`AdminSettingsSection` at `:1316`) as an "تحديث التطبيق الإجباري" card: numeric field for
`latestVersionCode`, numeric field for `minSupportedVersionCode`, URL field, message field,
mandatory + enabled switches, save button calling `updateAppUpdateConfig()`. Access gating already
fits: `ADMIN_SETTINGS` is allowed for `canManageAdmins || canCustomizeGlobalTheme`
(`AdminVerificationScreen.kt:134`), and the rules write-gate for `system_config` matches. (Extending
`GLOBAL_APPEARANCE`/`AdminGlobalAppearanceSection` at `:4473` would also work mechanically since it
already writes to `system_config`, but update control is a settings function, not appearance —
ADMIN_SETTINGS is the cleaner home.)

### A.5 Distribution constraint — what URL the owner pastes

- `.github/workflows/build-apk.yml:115-121` uploads the APK only as a **workflow artifact**
  (`actions/upload-artifact@v4`, name `WESAL-Messenger-debug-apk`, `retention-days: 30`).
  **Artifact download URLs require a GitHub login and expire in 30 days** — unusable as `apkUrl`
  for end users. There is **no GitHub Releases usage anywhere** in either workflow
  (no `gh release`, no `softprops/action-gh-release`, no tag steps in `build-apk.yml` or
  `auto-patch.yml`).
- Recommendation: add a release step to `build-apk.yml` (on manual dispatch or tag) using
  `gh release create`/`softprops/action-gh-release` to attach `app-debug.apk` to a GitHub Release;
  release-asset URLs are public, permanent, and direct-download — the owner pastes that URL into
  the admin card. Interim option: the app already ships a stable short link,
  `Constants.APK_DOWNLOAD_URL = "https://tinyurl.com/wesal-Messenger"` (`core/util/Constants.kt:69`,
  used by `core/util/WesalShareUtils.kt` and shown in the admin panel at
  `AdminVerificationScreen.kt:3126`) — the owner can repoint that tinyurl at each new APK and paste
  the tinyurl as `apkUrl` with zero workflow changes, at the cost of trusting the redirect service.

---

## B) MODERATOR (مشرف) ROLE

### B.1 What roles exist in code

There is **no single `role` field** on the user model. Roles are layered:

1. **Super admin (owner class)** — identity-based, not a user field:
   `Constants.SUPER_ADMIN_EMAILS` / `CONFIRMED_SUPER_ADMIN_UIDS` / numeric IDs 10001 & 10002
   (`core/util/Constants.kt:52-63`), plus a `super_admins/{uid}` Firestore doc checked in
   `UserRepositoryImpl.isSuperAdmin()` (`:1460-1472+`) / `observeIsSuperAdmin()` (`:1432`).
   Rules mirror this in `firestore.rules:13-19` (`isSuperAdmin()`).
2. **Moderator / "مشرف مساعد" (delegated admin)** — a doc `moderators/{uid}` in collection
   `Constants.COLLECTION_MODERATORS = "moderators"` (`Constants.kt:34`) holding an
   `AdminPermissions` record (`domain/model/WesalModels.kt:126-152`): nine granular flags
   (`canManageVerification`, `canManageFramesAndNeon`, `canManageLibrary`,
   `canManageUsersModeration`, `canInspectPrivateData`, `canManageReports`,
   `canBroadcastAnnouncements`, `canCustomizeGlobalTheme`, `canManageAdmins`) + `active` +
   `grantedByUid`. `isFullSuperAdmin` is **forced false** when a moderator doc is written
   (`UserRepositoryImpl.kt:1576` in `setModeratorPermissions`).
   Client resolution: `observeMyAdminPermissions()` (`UserRepositoryImpl.kt:1486`) and
   `getCurrentAdminPermissions()` (`:1508-1517`) — super admin ⇒ `AdminPermissions.fullSuperAdmin()`,
   else the `moderators/{uid}` doc, else `AdminPermissions(active=false)`.
   Rules mirror: `isActiveModerator()` (`firestore.rules:22-25`, requires doc + `active == true`),
   `hasModPermission(key)` (`:27-32`), `isAdminOrMod()` (`:38-40`).
3. **Channel moderators** — a separate, per-channel role: `channels/{id}.moderatorIds` array +
   `ChannelRole` (`OWNER/MODERATOR/SUBSCRIBER`, `domain/model/WesalModels.kt:594` `roleFor(uid)`;
   managed in `data/repository/ChannelRepositoryImpl.kt:604-614`, owner-only assignment; UI in
   `channels/ChannelDetailScreen.kt:163,673-782`). Unrelated to the global moderator doc.
4. **Group admins** — per-group membership roles inside group docs (no global meaning); nothing in
   the global permission system reads them.

`WesalUser` itself carries only `adminPermissions: AdminPermissions?` as a transient/attached field
(`WesalModels.kt:256`) — populated for admin-panel lists, not a stored role.

### B.2 What moderators can currently do

- **Admin panel access**: Settings shows the panel entry to anyone with
  `adminPermissions.hasAnyAccess()` (`settings/SettingsScreen.kt:983-989`); the panel itself states
  it is for approved admins (10001/10002) "والمشرفين المصرّح لهم" (`AdminVerificationScreen.kt:1029`).
- **Per-section gating** (`AdminSection.isAllowedFor`, `AdminVerificationScreen.kt:124-140`):
  all 23 sections (OVERVIEW 1 … SUPPORT_TICKETS 23, enum at `:99-121`) map to the nine flags;
  e.g. REPORTS/CONTENT_MOD/CONTENT_REVIEW → `canManageReports`; BANS_WARNINGS/HIDDEN_* →
  `canManageUsersModeration`; MODERATORS → `canManageAdmins`; GLOBAL_APPEARANCE →
  `canCustomizeGlobalTheme`; OVERVIEW/STATISTICS/USERS/SEARCH are open to any active moderator.
- **Management**: super admins (or mods with `canManageAdmins`) grant/revoke via
  `setModeratorPermissions()` (`UserRepositoryImpl.kt:1542-1597`), UI in section 21
  `AdminModeratorsSection` (`AdminVerificationScreen.kt:4329-4451`) with per-flag switches
  (`:4343-4360`). Protected admin accounts (10001/10002, super-admin emails) cannot be demoted
  (`:1551-1553`). All changes are audit-logged (`MODERATOR_UPDATED`/`MODERATOR_REVOKED`).
- **Rules backing** (`firestore.rules`): `moderators` read = any signed-in user, write =
  super admin / `canManageAdmins` (`:119-122`); audit-log collections readable by `isAdminOrMod()`
  (`:145-162`); announcements write = `canBroadcastAnnouncements` (`:167`); reports read/update =
  `canManageReports` (`:436`); user private subcollection readable with `canInspectPrivateData`
  (`:244`); several chat/group/channel rules grant `isAdminOrMod()` moderation reach (`:273,281,299,
  306,312,346,361,455,472-492`).

### B.3 Where a moderator is treated as a regular user / blocked

Relative to the owner's actual ask — *"when someone is a moderator, everything works: audio,
messages, all features"* — the findings split in two:

**(a) Normal user features (calls, messages, media): NO moderator-specific blocking exists.**
No code path in chat, calls, stories, or groups reads `AdminPermissions`/moderator status at all
(grep: `observeMyAdminPermissions` consumers are only `UserRepositoryImpl`, `SettingsScreen.kt:111,434`
and the admin panel). A moderator's messaging/calling works exactly as a regular user's — it rises
or falls with the *general* call/message stack (the Round-1 WebRTC/TURN and outbox issues), not with
their role. There is no "moderator mode" that could silently degrade audio or sending.

**(b) Real asymmetries where moderators are second-class vs super admins:**

1. **Ban gate does not exempt moderators.** Rules `isCurrentlyBanned()` (`firestore.rules:69-78`)
   exempts only `isSuperAdmin()`. If a moderator's user doc is ever flagged `isBanned` (admin error,
   or a mod-with-`canManageUsersModeration` banning another mod), that moderator loses
   chats/messages/groups/stories/calls at rules level (`:270,275,…`) exactly like a regular user —
   including losing the very surfaces they moderate — while a super admin would keep working.
   Client-side ban handling (`presentation/MainViewModel.kt:95,121`) likewise has no moderator
   exemption. **Recommend:** add `&& !isActiveModerator()` to the exemption, or at minimum forbid
   banning accounts that hold a `moderators/{uid}` doc (client already forbids it only for
   protected numeric IDs / super-admin emails, `UserRepositoryImpl.kt:1551-1553` pattern).
2. **Nameplate/animated-icon self-customization is numeric-ID-only.** Per the owner's own Round-1
   rule, `UserRepositoryImpl.updateSelfCustomization` refuses everyone except 10001/10002 — this
   includes moderators, even ones with `canManageFramesAndNeon` (they can grant frames/icons to
   *others* via the admin panel but cannot change *their own* except through that same panel grant
   flow). This is by design, flagged here only so it isn't mistaken for a bug.
3. **`system_config` writes from moderators are flag-narrow.** A moderator can write the doc only
   with `canCustomizeGlobalTheme` or `canBroadcastAnnouncements` (`firestore.rules:127`), while the
   client gates specific writers per feature (e.g. `updateGlobalAppearance` requires
   `canCustomizeGlobalTheme`, `UserRepositoryImpl.kt:1635`). A moderator granted only
   `canManageReports` who somehow reaches an appearance/update write path will get a rules denial —
   consistent, but worth mirroring if the A.4 update card reuses the ADMIN_SETTINGS gate
   (`canManageAdmins || canCustomizeGlobalTheme`): a `canManageAdmins`-only moderator passes the
   *client* section gate yet would be **denied by rules** on `system_config` write unless also given
   one of the two rules flags. Align the update card's write gate with the rules (require
   `canCustomizeGlobalTheme` server-side path) or extend the rules line for the `app_update` doc.
4. **No moderator visibility outside the panel.** Nothing in chat lists, profiles, or groups badges
   a global moderator (no `isModerator` field on `WesalUser`; `WesalModels.kt:229-256` has
   `isVerified` + transient `adminPermissions` only). If the owner expects users to *see* who is a
   مشرف, that is unimplemented — would need the client to check `moderators/{uid}` when rendering
   a profile (the collection is world-readable to signed-in users, `firestore.rules:120`, so this is
   feasible without rules changes).

### B.4 Bottom line for the owner

The moderator system is real and functional for *admin-panel* work (granular, audited, rules-backed).
For the owner's stated concern — a moderator's **audio/messages/everything must work** — nothing in
the role layer blocks them; any call/message failure a moderator experiences is the same general
stack failure any user hits. The one genuine role-level hazard is the ban-gate asymmetry (B.3.1):
a banned-flagged moderator is cut off from chats/calls by rules while a super admin is not.

---

## Summary of recommendations

| # | Action | Where |
|---|---|---|
| A0 | Make `versionCode` increase per CI build (run-number derived); bump `versionName` per release | `WesalAndroid/app/build.gradle.kts:21,24` |
| A1 | New config doc `system_config/app_update` (fields in A.4) — no rules change needed | Firestore, rules already cover it (`firestore.rules:125-128`) |
| A2 | Client: `AppUpdateConfig` + observe/update pair copied from GlobalAppearance; blocking dialog in `MainActivity` above NavHost; fail-open on any error | `WesalModels.kt:173`, `UserRepositoryImpl.kt:1599/1632`, `MainViewModel.kt:44`, `MainActivity.kt:52` |
| A3 | Admin card in ADMIN_SETTINGS section to edit the update fields; align its permission gate with rules write flags | `AdminVerificationScreen.kt:110,1316` |
| A4 | Publish APKs as GitHub Release assets (artifact links need login + expire in 30 days); owner pastes the release URL — or repoint the existing tinyurl | `.github/workflows/build-apk.yml:115-121`, `Constants.kt:69` |
| B1 | Exempt active moderators from `isCurrentlyBanned()` (or forbid banning moderator accounts) | `WesalAndroid/firestore.rules:69-78` |
| B2 | (Optional, only if owner wants it) visible moderator badge — read `moderators/{uid}` at profile render | profile/chat UI; rules already permit read (`firestore.rules:120`) |
