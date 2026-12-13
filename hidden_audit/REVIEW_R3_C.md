# REVIEW — Round 3, Pass 1 (Domain C: startup + contacts/referral)

Date: 2026-11-27. Base: working tree vs HEAD `6a02bef`. Intent sources: ROUND3_STARTUP.md,
ROUND3_CONTACTS_REFERRAL.md, FIXLOG_R3_C.md, FIXLOG_R3_D.md.
**Verdict: PASS WITH FIXES — 2 defects found, both fixed by me (1 compile error, 1 cross-agent
rules conflict that would have silently killed the referral feature).**

## Fixes applied by this review

### FIX 1 (compile error) — `UserRepositoryImpl.observeMyReferrals` missing `@OptIn`
The new function (UserRepositoryImpl.kt:3382) calls `observeAuthUid().flatMapLatest { … }`.
`flatMapLatest` is `@ExperimentalCoroutinesApi` (RequiresOptIn, ERROR level). Every other
flatMapLatest call site in the file carries `@OptIn(ExperimentalCoroutinesApi::class)`
(lines 246, 1243, 1368, 1436, …) and there is no file- or class-level opt-in — the new
function had none, so the file would not compile. Added the annotation directly above
`observeMyReferrals()`, matching the file's pattern.

### FIX 2 (cross-agent conflict) — round-3 rules denied the client's own referral stamp
Impl A added `referredByUid`/`referredByNumericId` to the owner-update PROTECTED key list in
`firestore.rules` ("create-only"). But Impl D's stamp is **not** part of the create: the
skeleton doc is created first, and `AuthRepositoryImpl.stampReferralAttribution` writes the
fields afterwards as a fire-and-forget owner merge-**update** (deliberately, so sign-in never
waits on inviter resolution). Under the round-3 rules that update's affectedKeys hit the
protected list → PERMISSION_DENIED → attribution silently never lands (the stamp is
fail-silent by design, so nobody would ever see the failure). With round-2 rules still
deployed the stamp works; the conflict bites exactly on the planned deploy path.
Fix (firestore.rules, users update rule): removed the two keys from the blanket protected
list and added a stamp carve-out next to the frame carve-out — the owner may touch
`referredByUid`/`referredByNumericId` ONLY while the stored values are still `''`/`0`
(exactly the one-time stamp); once set, any further owner change is denied, preserving the
hardening intent (attribution can never be re-pointed). Comment updated to match.
Balance re-verified after edit: 89/89 braces, 443/443 parens, 25/25 brackets.
**Parent note:** this hunk sits in the rules file owned by Impl A's reviewer — pass 2 should
re-verify it. Alternative fix (folding the fields into the create write) was rejected: it
would put inviter resolution (network) on the registration path, violating the round-2
"sign-in never waits on side effects" rule.

## Verified OK

### Startup
- **Drawable/themes**: `wesal_window_background.xml` is valid (rectangle shape, linear
  gradient angle 270 = top→bottom, all three `@color` stops defined in colors.xml:
  `wesal_gradient_top/center/bottom`; `wesal_splash_bg` also defined). Wiring complete:
  `Theme.Wesal` windowBackground → drawable (values/themes.xml); compat Splash gets the
  drawable as windowBackground + `wesal_splash_bg` as the colour-only splash background;
  values-v31 Splash same. Manifest confirms the application uses `Theme.Wesal` and
  MainActivity `Theme.Wesal.Splash` — no manifest change needed, none made.
- **Lazy providers (WesalApplication)**: both fields converted to
  `Provider<ChatRepository>` / `Provider<WesalDao>` (`javax.inject.Provider` imported);
  ALL call sites updated — `chatRepositoryProvider.get().sendTextMessage(...)` (outbox
  flush) and `wesalDaoProvider.get().clearAllChats()/clearAllMessages()` (account-switch
  cache clear). Grep confirms zero remaining direct `chatRepository.`/`wesalDao.` usages
  in the file and no external references to the renamed fields (AuthRepositoryImpl's
  `database.wesalDao()` calls are the Room database accessor, unrelated).
- **IdleHandler channels**: `Looper.myQueue().addIdleHandler { createNotificationChannels(); false }`
  in onCreate (main thread — valid), one-shot. Risk assessed: WesalFirebaseMessagingService
  creates its tone-derived channels on demand before posting; the base channels
  (CHANNEL_CALLS etc.) depend on this idle pass. A data message posted in the first
  milliseconds of an FCM-woken cold process, before the main thread first idles, could be
  dropped by NotificationManager for a missing channel — practically negligible (FCM
  delivery itself transits the main looper, and the handler runs at first idle during
  startup). Accepted; no fix.
- **Loading removal**: zero remaining references to `StartDestination.Loading` or
  `WesalLoadingScreen` anywhere. `WesalNavHost`'s `when (startDestination)` has an
  `else -> Routes.PHONE_LOGIN` arm, so the sealed interface stays exhaustive-safe.
  MainActivity composes the NavHost unconditionally; the forced-update dialog block below
  it is byte-untouched by the diff (still rendered above the NavHost, fail-open logic
  intact). The 18 removed imports are all genuinely unused now (per-symbol grep counts
  in MainActivity.kt: Box/Column/Spacer/dp/MaterialTheme/CircularProgressIndicator/
  painterResource/ContentScale/clip/Alignment/Arrangement/fillMaxSize/RoundedCornerShape/
  background all 0; FontWeight kept and still used by WesalUpdateDialog).
- **crossfade(true) → (false)** in `newImageLoader()` — intentional per the startup plan
  (removes the global fade cost); noted as a deliberate visual-behaviour change.
- The App Check hunk inside `configureAppCheck()` was NOT reviewed here (other reviewer's
  domain, per task split).

### Referral
- **Create-only stamping**: the capture + `stampReferralAttribution()` call sit strictly
  inside the `!snapshot.exists()` branch of `ensureUserSkeletonExists`; the stamp re-reads
  the doc and skips if either field is already set. Existing users can never be stamped or
  re-pointed by later sign-ins. ✔
- **Capture race**: pending invite is read from `prefs.settingsFlow.first()` bounded at 2 s
  inside the creation branch. NavHost clears the pref only when a *signed-in* user reaches
  HOME (WesalNavHost.kt:104-109) — i.e. after the sign-in flow (which awaits the skeleton
  check) has had its read. Normal flow: the read wins. Residual narrow loss case: app
  killed between FirebaseAuth success and skeleton creation; on relaunch the destination
  is Home immediately, so the consume effect can clear the pref before the background
  ensure-call reads it → attribution lost (never mis-attributed). Wrong-inviter stamping
  is otherwise only possible via a stale pending invite on a shared device — inherent to
  the device-local design and documented as best-effort. Accepted.
- **Self-referral**: rejected by `inviter.uid == newUid` before any write. ✔ (uid is the
  right key; the inviter is resolved to a full user doc first.)
- **Resolution mirror**: `resolveInviterByInviteId` faithfully mirrors
  `UserRepositoryImpl.findUserByPublicIdOrUid` (numeric-ID query → publicId handle query →
  raw-uid doc get, same `WesalIdUtils` helpers); the only difference is direct
  `get().await()` instead of cache-or-server, which is equivalent for resolution.
- **Link format**: `buildInviteMessage` appends `buildSingleInviteLink(cleanId)` =
  `{WEB_BASE_URL}/join?id=<id, Uri-encoded, @ stripped>`; `MainViewModel.handleIncomingUri`
  parses exactly that (`/join` path or wesal://join host, `id` query param, `@` stripped)
  into `setPendingInviteId`. Callers pass the sender's publicId; the resolver also accepts
  numeric IDs and uids, so the chain is robust to either. ✔
- **observeMyReferrals + rules**: users read rule is the broad `allow read: if isSignedIn()`
  (firestore.rules:245), so the `whereEqualTo("referredByUid", uid)` query is provably
  within the rule — no rules-read problem. Single-field equality: no composite index.
  Impl filters deleted accounts and sorts newest-first in memory. On listener error it
  emits `emptyList()` but keeps the listener registered (fail-open UI, may recover) —
  acceptable.
- **Model/interface**: `referredByUid`/`referredByNumericId` appended at the END of the
  `WesalUser` constructor with defaults (source-compatible with all existing constructions);
  parser reads them leniently (number or numeric string). Interface line added once; the
  impl is the only `UserRepository` implementation.
- **Contacts UI**: `ContactsViewModel.myReferrals` StateFlow mirrors the other flows;
  the «سجّلوا من خلالي (N)» section in NewChatContactsScreen renders only when non-empty,
  is search-filtered like sibling sections (remember keys cover the query), and reuses
  `WesalContactDirectoryRow` with the standard profile/chat/request/call wiring.

### Contacts add/delete
- **Sealed lookup**: `PhoneContactLookup` (Found/NotFound/PermissionDenied/NoPhone) has
  exactly two callers (grep-verified), both in UserProfileDetailViewModel, and both handle
  every branch: `editPhonebookContact` uses an exhaustive `when` expression (Found →
  contactId; PermissionDenied → message + return; else → insert branch), and
  `deletePhonebookContact` uses an exhaustive statement `when` over all four outcomes,
  each with its truthful message (NoPhone no longer masquerades as "not saved").
- **Delete sweep**: the Found branch passes BOTH `lookup.contactId` and `rawPhone` to
  `deleteDeviceContact(context, contactId, rawPhone)` — signature verified
  (`rawPhone: String? = null`); the sweep inside uses the same
  `PhoneUtils.normalizePhoneCandidates` normalization as the new lookup. ✔
- **Lookup normalization**: target and stored numbers are both expanded via
  `PhoneUtils.normalizePhoneCandidates(raw, resolveDeviceDialCode(context))` (both helpers
  verified to exist with those signatures) and intersected; the legacy digit rule remains
  only as a fallback; `SecurityException` → PermissionDenied instead of being swallowed.
- **Dialog phone field**: `phoneInput` is `remember { mutableStateOf(target.phoneNumber) }`
  inside the dialog block — same pattern as the pre-existing `nameInput`, so the state
  survives recomposition while the dialog is composed; the confirm button passes the
  TYPED `phoneInput` (not `target.phoneNumber`) to `editPhonebookContact(phoneInput,
  nameInput)` — parameter order (rawPhone, newName) verified against the ViewModel and
  the `upsertDeviceContact(context, displayName, phone, existingContactId)` call inside
  it. Column/Arrangement come from the file's existing
  `androidx.compose.foundation.layout.*` wildcard import. ✔

## Remaining risks (no action taken)
1. The two rules hunks I touched (protected-list trim + stamp carve-out) should be
   re-verified in pass 2 alongside Impl A's rules changes; rules take effect only on the
   owner's console deploy, and the Rules Playground compile check is still advised.
2. Narrow pending-invite loss race after a mid-registration process kill (see above) —
   attribution lost, never wrong; acceptable for a best-effort feature.
3. Theoretical first-idle FCM channel race (see above) — negligible in practice.
4. CI (build-apk.yml) remains the compile gate; §§14–15 device acceptance remains
   owner-side.
