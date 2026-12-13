# FIXLOG — Round 3, Impl E (invite-message test conflict + manual inviter attribution)

Date: 2026-11-27. Base: HEAD 2f37e2d. Trigger: CI ran 58 unit tests — 57 pass, 1 fails:
`CoreDomainUnitTest.whatsappInviteMessage_containsPlainWesalHandleAndNoBannedUrls`.
The pre-existing test encodes an intentional product rule: the WhatsApp invite message
must contain the plain WESAL handle + the tinyurl APK link and must NOT contain "/join"
(or any WEB_BASE_URL link — that host is a temporary AI-Studio preview host that will die).
Round 3 Impl D violated it by appending the parameterized /join attribution link to
`WesalShareUtils.buildInviteMessage`. **No test was modified or weakened.**

## 1) Revert — WesalShareUtils.buildInviteMessage

- `core/util/WesalShareUtils.kt`: removed the appended `buildSingleInviteLink(cleanId)`
  block (the round-3 "Attribution link" block) from `buildInviteMessage`.
- Verified: `git diff 6a02bef -- WesalShareUtils.kt` is EMPTY — the whole file is
  byte-identical to its 6a02bef state, so the message is exactly the approved template
  (greeting + join-me line + "معرفي: <id>" / "My ID: <id>" + tinyurl), satisfying every
  assertion of the failing test by construction.
- `buildSingleInviteLink` itself is untouched and still used by profile sharing
  (`UserProfileDetailScreen.kt:452`).

## 2) Attribution via manual inviter entry (reliable path for sideloaded installs)

The /join deep-link path only credits the inviter when the invitee already has WESAL
installed; a fresh sideloaded install never receives the link parameter. The reliable
path is asking the invitee at sign-up:

- **UI — `authentication/ProfileSetupScreen.kt`** (the screen whose submit calls
  `completeUserProfile` via `AuthViewModel.completeProfile`): new state `inviterId` and
  ONE optional field after the Bio field, styled like the existing @Username field
  (LTR wrapper, same field colours/shape): Arabic label
  «مين دعاك؟ اكتب معرفه أو رقمه (اختياري)» / English "Who invited you? Enter their ID or
  number (optional)", placeholder "@username / 10001", whitespace stripped, 40-char cap.
  The value is passed as `inviterId` in the existing submit call. The field is optional —
  `canSubmit` is unchanged, so registration is never blocked by it.
- **ViewModel — `authentication/AuthViewModel.kt`**: `completeProfile(...)` gains a
  trailing `inviterId: String = ""` parameter (default keeps any other caller compiling).
  Inside its coroutine, BEFORE the `authRepository.completeUserProfile(...)` call, it
  persists the cleaned value via `prefs.setManualInviteId(...)` (runCatching) — sequential
  in the same coroutine, so the local write is guaranteed to land before the repository
  reads it. (AuthViewModel already injects `UserPreferencesDataStore` as `prefs`.)
- **DataStore — `data/local/UserPreferencesDataStore.kt`**: mirrors the pendingInviteId
  pattern exactly — `AppUserSettings.manualInviteId: String = ""`,
  `GlobalKeys.MANUAL_INVITE_ID = stringPreferencesKey("manual_invite_id")`, the
  settingsFlow mapping line, and the accessor pair `setManualInviteId` (trims, strips a
  leading "@", ignores blanks) / `clearManualInviteId`.
- **Repository — `data/repository/AuthRepositoryImpl.kt`**:
  - `completeUserProfile`: immediately after the profile doc write
    (`docRef.set(updates, …).awaitQueued(8_000L)`) and numeric-ID allocation succeed, it
    reads `prefs.settingsFlow.first().manualInviteId` (bounded 2 s, fail-silent) and, if
    non-blank, invokes the existing `stampReferralAttribution(uid, manualInviteId)`.
    The stamp is fire-and-forget in appScope, so attribution can never block or fail
    profile completion.
  - `stampReferralAttribution` is unchanged in behaviour (re-reads the doc, skips when
    `referredByUid`/`referredByNumericId` are already set, resolves the inviter by
    numeric ID / publicId handle / uid via `resolveInviterByInviteId`, rejects
    self-referral) — extended minimally so a successful stamp also clears the manual id
    (`prefs.clearManualInviteId()` next to the existing `clearPendingInviteId()`); its
    doc comment now names both stored invite sources.
  - The deep-link path is untouched: `ensureUserSkeletonExists` still stamps from
    `pendingInviteId` at doc creation, exactly as Impl D built it. Because the stamp is
    create-only, whichever source lands first wins and the other becomes a no-op.

## 3) Verification (static; CI is the compile + test gate)

- `git diff 6a02bef` for WesalShareUtils.kt: empty (revert exact).
- Brace/paren/bracket net balance = 0 on all 5 edited files:
  WesalShareUtils.kt, UserPreferencesDataStore.kt, AuthRepositoryImpl.kt,
  AuthViewModel.kt, ProfileSetupScreen.kt.
- `git status`: only the 5 intended main-source files are modified; **zero changes under
  `app/src/test`** — CoreDomainUnitTest.kt is untouched.
- Impl D's referrals surface is untouched: no contacts files, no UserRepositoryImpl, no
  rules in this change set — `observeMyReferrals` + the «سجّلوا من خلالي» section remain
  exactly as built, and manual attribution feeds the same `referredByUid` field they read.
- Cross-reference grep confirms the full chain: ProfileSetupScreen → AuthViewModel:476
  `setManualInviteId` → AuthRepositoryImpl:952-956 read + stamp → :537 clear on success.

## Expected CI outcome

All 58 unit tests pass with the test file unchanged: the reverted `buildInviteMessage`
produces no "/join" and no preview-host URL, while referral attribution now works through
BOTH the deep-link pending invite (app already installed) and the manual inviter field
(fresh sideloaded installs).
