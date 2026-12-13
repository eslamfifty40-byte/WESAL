# FIXLOG — R17 Full Review Assembly + Fixes — 2026-11-28

**Branch:** `release/r17-full-review` (from `main` 52ca7da, r16).
**CI:** run **46126145494 — SUCCESS** (verified by direct `gh run view
46126145494 --json status,conclusion` → `{"status":"completed","conclusion":"success"}`).
Head SHA 5505f6a. One earlier run (46125783898) failed on a single compile
error — missing `shouldShowRationale` import in the new dictation code —
fixed by one import commit and re-verified green.
**NOT published, NOT merged to main.** No release created, no console
deploy, no Firestore rules deploy. The parent run owns publish + the
referral rules arm + `app_update`.

## Step 1 — Assembly (exact order, all verified)

1. Dirty worktree on `fix-keyboard-covers-composer` stashed with
   `git stash push -u` — ONLY the Supabase paths (`supabase/config.toml`,
   `schema.sql`, `functions/_shared/msg.ts`, `functions/msg-health/`).
   `preview_royal_frame_1536.png` and `hidden_audit/` left untouched.
   Tree clean afterwards.
2. Branch `release/r17-full-review` created from `main` (52ca7da — main
   confirmed frozen at 52ca7da before assembly).
3. Merged `referral-invitee-gift` (04411fe) then
   `fix-keyboard-covers-composer` (2e95d7b). Both merged cleanly, no
   conflicts. Merge commits 391e78f / 3c34e05.
4. Stash popped onto the assembly branch and committed as 7579e10:
   "Record deployed Supabase Stage 0 sources (live since 2026-11-27
   23:10: six tables + three RPCs, msg-health v1, ai-assistant v2
   timeout)". Server sources only — no APK change.

## Step 2 — Fixes (one commit each)

### F1 (G-01) Call duration after answer — FIXED (c68cc07)
- **Gap vs the review:** a timer already existed, but it started only on
  WebRTC CONNECTED and replaced the state label with a bare `mm:ss`.
- `calls/CallActivity.kt`: the count now starts when the observed call
  doc becomes ACTIVE (callee ack — `submitAnswer` stamps it;
  `listenToCallAndCandidates` gained an `onActive` callback, fired once
  per side). The status line renders `متصل • 01:23` — state word kept
  next to the time. The count keeps running through a mid-call media
  drop (the ICE effects own the label then) and stops when the call ends.
- `core/util/DateTimeUtils.kt`: new pure
  `formatCallStatusWithDuration(stateText, seconds)`; unit test
  `callStatusWithDuration_keepsStateWordNextToTime` in
  `CoreDomainUnitTest.kt` (00:00 / 01:24 / 61:01 / negative → 00:00).
  The CI unit-test step passed; the individual test name is not printed
  in the CI log, so the pass is claimed at step level only.

### F2 (G-02) Dictation in the normal chat composer — FIXED (9477967 + fixup 5505f6a)
- `chat/ChatDetailScreen.kt`: reuses `core/util/DictationLogic.kt`
  exactly as `aiassistant/AssistantChatScreen.kt` does (continuous
  listening, auto-restart on pause/transient errors, honest Arabic
  notices on hard failure / permanently-denied permission). A
  KeyboardVoice button inside the message field inserts recognised
  text (ar-EG) for review before sending, with a `بيسمعك… اتكلم
  دلوقتي` placeholder while listening. Hold-to-record voice-note
  button untouched; sending stops dictation.
- Fixup 5505f6a: added the missing
  `com.google.accompanist.permissions.shouldShowRationale` import
  (CI 46125783898 failed compile on that one reference).

### F3 (G-06) Support-ticket admin UI — ALREADY DONE on main, no code
- The review's "zero UI callers" claim is stale. On main (52ca7da),
  `AdminVerificationScreen.kt` already has the full section:
  `AdminSection.SUPPORT_TICKETS` (enum entry 23, permission-gated),
  ViewModel `supportTickets` / `selectedSupportTicketId` /
  `supportTicketMessages` / `replySupportTicket` /
  `setSupportTicketStatus`, list with status filters, thread view with
  messages, reply field, and OPEN/IN_PROGRESS/RESOLVED/CLOSED chips.
  Verified by grep on `git show main:`.

### F4 (G-07) QR scan + share/save wiring — ALREADY DONE on main, no code
- The review's "zero call sites" claim is stale. On main,
  `profile/AccountShareScreen.kt` already has a "Scan a Friend's QR
  Code" button wired to `WesalQrScannerDialog` (resolves the payload
  through the same invite path as a typed ID) plus "Save QR" and
  "Share QR" buttons wired to `saveQrBitmapToGallery` /
  `shareQrBitmapViaFileProvider` in `WesalQrCodeBox.kt`. Verified on
  `git show main:`.

### F5 (G-36) Force hidePhoneNumber for the two admin IDs — FIXED (975c692)
- `data/repository/UserRepositoryImpl.kt` (`toWesalUser()`): the numeric
  ID is now read before the redaction; `hidePhone` is true whenever
  the ID is in `Constants.ADMIN_NUMERIC_IDS` (10001/10002), regardless
  of the stored toggle. Other users untouched; self views
  (`includePrivateUnredacted`) still show the owner his own number.
- Note: during this edit a second edit briefly dropped the gift-frame
  revert block; it was restored immediately and the committed diff
  (verified with `git diff`) is exactly the hoist + force-hide.

### F6 (G-25) Chats-list loading/error state — ALREADY DONE on main, no code
- The review's "no loading/error state" claim is stale. On main,
  `ChatsListViewModel` exposes `chatListState` (`ChatListSyncState`:
  LOADING/ERROR + `errorMessage`) with `retryChats()`, and
  `ChatsListScreen.kt:293-397` renders a loading column
  (LinearProgressIndicator + `جاري تحميل المحادثات…`), an error column
  (reason + `إعادة المحاولة`), and only then the empty state. The
  r13 decision to avoid a full-screen loading takeover is preserved.

### F7 (G-13b) FLAG_SECURE on MainActivity — FIXED (11fcc48)
- Verified first: Home/ChatsList are Compose destinations inside the
  single host `MainActivity` (manifest); `CallActivity` /
  `IncomingCallActivity` set the flag themselves as separate windows.
- `MainActivity.kt`: `FLAG_SECURE` set in `onCreate` (fail-secure
  default) and then driven by a keyed `DisposableEffect` on the
  owner's screenshot-protection toggle from the user doc
  (`MainViewModel.screenshotProtectionEnabled`, default ON until the
  doc loads). The toggle still works — turning protection off clears
  the flag. Keyed effect (not a re-asserting SideEffect) so it cannot
  fight the per-chat flag effects for hidden chats / view-once.
  Covers the Home / chats-list Recents thumbnail leak.

### F8 (G-29 code half) Profile-visitors error-swallowing — FIXED (eaf7809)
- `observeProfileVisitors()` swallowed listener errors into
  `trySend(emptyList())`, so a rules denial read as "no visitors".
  The swallowing was NOT load-bearing (no crash path depended on the
  empty emission).
- `domain/repository/WesalRepositories.kt`: new
  `observeProfileVisitorsError(): Flow<String?>`.
  `data/repository/UserRepositoryImpl.kt`: listener errors now set the
  error state (`ErrorCopy.friendly`, Arabic) and keep the last good
  list; a later good snapshot clears it.
  `profile/ProfileScreen.kt`: ViewModel retry key re-subscribes the
  listener; the visitors sheet shows the reason + `إعادة المحاولة`
  instead of "no visits recorded yet".
- The rules half (deploy the staged `firestore.rules:465` arm) is the
  parent's console job, not this branch.

### F9 (G-31 cheap ones)
- **(a) Blocked-users dialog raw UIDs — FIXED (228138d).**
  `settings/SettingsScreen.kt`: each blocked UID now resolves once via
  `getUserOnce()` (cached in the ViewModel) and the row shows the
  display name / @publicId + WESAL numeric ID; an unresolvable
  (deleted) account renders as `مستخدم محظور` and can still be
  unblocked by UID — the UID itself is never displayed.
- **(b) AccountShareScreen neonEnabled=false — ALREADY FIXED, no code.**
  All four neon sites respect the flag: avatar guards `neonColor`
  (`:116`), `WesalNameWithBadge` receives `neonEnabled` and applies
  it (`WesalComponents.kt:1284` `neonOn = neonEnabled && preset !=
  NONE`), and both `wesalNeonTextStyle` calls guard the key
  (`:143,158`).
- **(c) STORY/CHANNEL_POST tone — ALREADY FIXED, no code.**
  `WesalFirebaseMessagingService.kt:94-104` already routes STORY and
  CHANNEL_POST through the user's chosen-tone channel. The listener
  service (`WesalListenerService.kt`) has no story/channel-post path
  at all (calls + chat messages only), so there is nothing to fix there.

### F10 (G-18) Star/favourite top button on the chats bar — HELD
- No profile-favourite state exists anywhere (zero hits for
  favourite/isFavourite/toggleFavourite). Message starring exists
  (local per-uid starred messages, `toggleStarMessage` in
  `ChatDetailViewModel`, dialog owned by `StoriesScreen` Updates tab,
  opened from its own overflow menu) — but wiring a chats-bar button
  to it would need cross-tab dialog state or extracting the starred
  list into a shared destination. Not a clean wire; held for a design
  decision (what the button should open: starred messages list? a
  favourites filter?) rather than guessed.

### F11 (G-13a) Hidden-chats no-password bypass — ALREADY CLOSED, no code
- Inspected `SettingsScreen.kt` hidden-lock dialog: it deliberately
  has NO "open hidden chats" entry point (comment at the dialog says
  so) — it only manages the password. The only unlock path is
  `ChatsListViewModel.updateSearchQuery`, which requires
  `hasHiddenPassword() && verifyHiddenPassword(query)`. With no
  password set, hidden chats cannot be opened at all. There is no
  bypass to close. (The "Clear Lock & Unhide All" recovery action in
  the dialog is the documented recovery behaviour — it unhides
  everything rather than opening anything locked — and was left as is.)

### F12 — skimmed, nothing else safe
- Skimmed `FIXLOG_R6_DEVICE_TEST.md` §"What remains for the parent"
  (push/CI + device-acceptance items — process, nothing codeable)
  and the claims-correction section of `REVIEW.md` (P0 B4/B5 and the
  P2 duplicate-@Composable / conditional-remember defects — all
  recorded as fixed in that review). No other small safe fix found in
  this batch.

## Items deliberately NOT touched (per task)
- No release published, nothing merged to main, no Firebase console,
  no Firestore rules deploy, no Stage 2 work.
- Numeric-ID search range NOT narrowed (G-27): code range
  10000–1,000,000 stays — Saad Mohamed's ID 789671 must stay findable.
- Package name / Firebase project / google-services.json untouched.
- No paid dependency introduced.

## Held / still open (for the parent run)
- F10 star/favourite top button — needs a design decision (above).
- Referral rules console deploy (`isWelcomePackageWrite()` arm, narrow
  arm only) — required before badge-carrying self-writes work live.
- r13 parent actions (stories `isOfficial` rules arms, `ai-assistant`
  timeout deploy, `app_update` retarget) — parent/owner console steps.
- Publish decision + cert / dual-asset / tinyurl verification — parent run.
- Owner device test remains the only verdict for everything here.

## Verification
- `git log main..HEAD`: 2 merges + Supabase commit + 6 fix commits +
  1 fixup commit (see above). Working tree clean except untracked
  `hidden_audit/` and `preview_royal_frame_1536.png` (never staged).
- CI run 46126145494: `status: completed, conclusion: success`
  (direct `gh run view`, head 5505f6a). Job "Unit Tests & Debug APK"
  (compile + unit tests + debug APK build) green.
- Nothing in this run was claimed to work on the owner's device.

---

## Parent addendum — 2026-11-28 (F10 + publish)

### F10 (G-18 §9.6) — completed by the parent
The fix agent held F10 for a design decision ("what does the button open"). Re-inspection showed no decision was needed: the starred-messages store (`starred_messages_json`, per-uid DataStore) and viewer (`StarredMessagesDialog`, `StarredMessageEntry`) already exist on the Updates tab. Commit **87fddf1** (parent, on `release/r17-full-review`):
- `ChatsListViewModel`: `starredMessages` flow (same parse as `StoriesViewModel`) + `removeStarredEntry()`.
- `ChatsListScreen`: star button in the header Row after the search field (count badge when non-empty, always visible), opening the same dialog with `onOpenChat` wired through.
- `StoriesScreen.kt`: `StarredMessagesDialog` made non-private (one word); the dialog itself unchanged.

### Publish record
- Main fast-forwarded 52ca7da → 87fddf1, pushed. Release **v1.0.0-r17** created on main.
- CI run **46127389526** (number 220, head 87fddf1): completed/success — direct `gh run view`. versionCode **320**.
- Cert: v2 signer SHA-256 **d59680f8722aae9bc3c744a5f5b4a95761e008c00205f7eaba794bd8d927dc0d**, identical in the r17 and r16 APKs (openssl-verified).
- Assets: `WESAL.apk` + `WESAL-Messenger.apk`, sha256 `95ab230fe10a1a9e0ff659768294a788cc8e75d2761429b8c90934f14a16b4e8`, 61,941,025 bytes each.
- tinyurl `https://tinyurl.com/wesal-Messenger` verified serving the r17 APK byte-for-byte.
- Console work (rules arms + `system_config/app_update` → 320) BLOCKED at Google sign-in in this detached run: the browser reached the Firebase console, chose eslamfifty40@gmail.com, and stopped at the password page — no saved google.com login exists and no user was present to type it. Nothing deployed, nothing verified; the sign-in tab was left open. Outcome + consequences recorded in `FULL_REVIEW_2026-11-28.md` (Parent Addendum, console section).
