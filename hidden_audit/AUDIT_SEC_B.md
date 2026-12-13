# AUDIT — Section B (B4 profile menus · B5 contacts · B14 profile visitors · B15 auth)

Static verification only (no Android SDK on this machine). Every edited file was
brace/paren/bracket-balanced after editing and its new constructions checked
against existing codebase patterns. No tests were modified. No git commit/push.
Note: the working tree already contained unrelated uncommitted changes from
parallel work when this audit started; only the fixes listed below are mine.

---

## B4 — Profile ⋮ menus

### Own profile (`profile/ProfileScreen.kt`) — checked
- There is **no ⋮ menu on the own-profile screen at all**: the TopAppBar has only
  Back + a QR icon (`ProfileScreen.kt:575-583`) which opens AccountShareScreen —
  working (see QR below). The screen is an editor; its actions were all traced:
  - Cover/avatar tap → source sheet → crop → `saveImages` → repository write,
    success/failure both surfaced via `uiStatus` ✓ working.
  - Save-cover-to-gallery / delete-cover / delete-avatar buttons → real effects
    with Toast/result handling ✓.
  - "Change Avatar", avatar download, frame picker (`applyMyFrame`, onSuccess +
    onFailure ✓), Copy ID (numeric only, honest Toast when unavailable ✓),
    Share via WhatsApp, birth-date picker, hide-birth-date switch (local state,
    persisted by the main Save button ✓), social-link open/clear (local state,
    persisted by Save ✓), business-hours editor, main Save (`saveFullProfile`,
    full success/failure surfacing ✓), country+phone save (`updateCountryPhone` ✓),
    remove phone (`removeOptionalPhone` ✓), visitors section (see B14).
  - **FIXED — placebo privacy switches:** `ProfileViewModel.updatePrivacy`
    discarded the repository `Result` entirely
    (`ProfileScreen.kt:296-313`, fix at :298). The two switches that call it —
    "Allow recording my profile visits" (:1268) and "Hide phone number" (:1360) —
    flipped visually even when the Firestore write failed, and since the switch
    state is derived from the observed user doc it silently snapped back with no
    explanation. Now failures surface via `uiStatus` as an error message.

### Other-user profile (`profile/UserProfileDetailScreen.kt`) — checked + fixed
Traced every ⋮ item and in-page action to its effect:
- Share Contact → builds name/ID/@handle/invite link, `WesalShareUtils.shareGeneral` ✓ real.
- Edit Name in Phonebook → permission gate → dialog with editable name **and**
  phone → `editPhonebookContact` → `PhoneContactsHelper.findContactIdByPhone` +
  `upsertDeviceContact` (real device ContactsContract write), all lookup outcomes
  (Found / NotFound / NoPhone / PermissionDenied) produce distinct honest messages ✓.
- Delete from Address Book → confirm dialog → `deletePhonebookContact` →
  `deleteDeviceContact` incl. duplicate-number sweep ✓.
- Verify Security Code → dialog shows a SHA-256 fingerprint QR of uid-pair +
  publicKey — display-only by design (comparison happens out-of-band) ✓ not a write.
- Add to List → dialog → `addOrRemoveCustomList` / `createListAndAdd` → real
  `contact_lists` writes ✓.
- Star (favorite) → `toggleFavoriteInList` → real list writes ✓.
- Message / Call / Video buttons, accept/reject/send contact request, mute,
  disappearing timer, clear chat — all reach repository calls ✓.
- **FIXED — silent failures (success-only handlers):** the following ViewModel
  functions had **no `onFailure` at all**, so a failed write was
  indistinguishable from success:
  - `toggleMuteDirectChat` — fix `UserProfileDetailScreen.kt:199`
  - `setDisappearingTimer` — fix at :215 (onFailure added after the onSuccess block)
  - `toggleFavoriteInList` (all 3 branches) + `addOrRemoveCustomList` — fix at :230
  - `toggleBlock` — fix at :341
  - `reportUser` — fix at :355 (worst case: the report dialog closed either way,
    so a failed report looked submitted)
  All now set `_statusMessage`, which the screen already renders as a Snackbar.
- **FIXED — ⋮ menu was missing remove-contact / block / report (owner:
  «أدوس على التلات نقط أقدر احذفهم أقدر أضيفهم — كل حاجة»):** block and report
  existed only as rows far down the page, and **removing a contact existed
  nowhere on this screen** (an ACCEPTED contact could never be removed from the
  profile). Added to the ⋮ menu (`UserProfileDetailScreen.kt:560-606`):
  - "Remove Contact" (shown when any request relation exists) → new
    `removeContactRequest()` (:269) → `UserRepository.cancelOrRemoveContactRequest`
    → deletes the `contact_requests` doc (repository requires caller ∈
    participants) — the same real effect the contacts screen's cancel uses.
    Removes an ACCEPTED contact or cancels a PENDING outgoing request.
  - "Block User / Unblock User" → same `toggleBlock` handler as the in-page row.
  - "Report User" → opens the same report dialog as the in-page row.
  "Add contact" from this screen already exists as the Send/Accept request
  buttons in the body (real `contact_requests` writes) ✓.

### Account share / QR (`profile/AccountShareScreen.kt`) — checked + fixed
- Copy ID, Copy Link, Share via WhatsApp, Share via other apps, Save QR,
  Share QR, manual ID/link entry, and QR scan (`WesalQrScannerDialog` →
  extract `id=` → `onOpenInviteId` → InviteLanding) all traced and real ✓.
- **FIXED — infinite spinner:** when the user doc had loaded but carried neither
  `numericId` nor `publicId`, the QR card showed a `CircularProgressIndicator`
  forever (`AccountShareScreen.kt:184`). Now: spinner only while `user == null`;
  a loaded-but-ID-less account gets an explanatory message instead.

---

## B5 — Contacts (`contacts/NewChatContactsScreen.kt`, `ContactsViewModel.kt`, `PhoneContactsHelper.kt`)

### Checked / working
- Top bar: Add-contact (✚, permission-gated → add/edit dialog → 
  `saveDeviceContact` → `PhoneContactsHelper.upsertDeviceContact`, real
  ContactsContract batch insert/update, then resync ✓); Refresh →
  `syncDeviceContacts` ✓; ⋮ menu: Contacts Settings (opens app-details settings
  intent ✓), Invite a Contact (WhatsApp share ✓), Refresh ✓, Help & Support
  10001 (`openSupportChat10001` → real chat open, failure → `state.error` ✓).
- Per-row (non-WESAL device contacts): **WhatsApp invite** →
  `shareViaWhatsApp` with the contact's E.164 + invite counter ✓; **Edit (✏)**
  → permission gate → dialog prefilled with that contact → `saveDeviceContact(
  name, phone, contactId)` → update branch of `upsertDeviceContact` keyed by
  CONTACT_ID ✓ correct store/id; **Delete (🗑)** → permission gate →
  `deleteDeviceContact(contactId)` → RawContacts delete + duplicate-number
  sweep in the helper ✓.
- Search: the field calls `viewModel.search()` (250 ms debounce → 
  `userRepository.searchUsers` for global results, failure → `state.error` ✓)
  AND local lists are filtered in the composable (`filteredWesalContacts`,
  `filteredNonWesalContacts`, `filteredReferrals` — name / @handle / numeric ID
  / phone digits) ✓ actually filters.
- Incoming/outgoing request rows: accept/reject/cancel all reach
  `contact_requests` writes with failure → `state.error` ✓. Lists tab
  (create/delete lists), Events tab (create/delete/RSVP), Broadcast tab
  (checkbox selection → `sendBusinessBroadcast` with per-recipient results) ✓.
- QR scan/share entries: **there is no QR entry on the contacts screen itself** —
  QR share/scan lives in Profile → AccountShareScreen (audited in B4, working).
  Nothing dead to fix; noted so nobody looks for it here.
- `InviteLandingScreen.kt`: inviter resolution (unfiltered lookup so hidden
  admin accounts resolve), Start Chatting / Accept / Send Request all wired
  with `actionInProgress` disabling + feedback on failure ✓. The one
  `OutlinedButton(onClick = {}, enabled = false)` at :301 is the deliberately
  disabled "request pending" state display, not a dead button.
- `ContactsInviteActivity.kt`: permission request, device-contact load,
  hash matching, per-row WhatsApp invite with in-session invited marking,
  search filter ✓ all real.

### Fixed
- **FIXED — failed delete looked successful:** `ContactsViewModel.deleteDeviceContact`
  optimistically removes the row from UI state, but on failure it only set an
  error string and never resynced — the contact stayed hidden (apparently
  deleted) until a manual refresh, while still existing on the device
  (`ContactsViewModel.kt:216`). Failure now also calls `syncDeviceContacts()`
  so the true row reappears alongside the error.

### Known gaps (not fixed, with reason)
- WESAL-matched rows (`WesalContactDirectoryRow`) have chat/call/request actions
  but no direct ✏/🗑: `MatchedWesalContact` carries only `deviceName + user`
  (no device `contactId`), so a correct row-level phonebook edit/delete cannot
  be wired without changing the ViewModel's data model. The same edit/delete
  phonebook actions **do** exist one tap away on that user's profile ⋮ menu
  (B4). Flagged for the parent: extend `MatchedWesalContact` with `contactId`
  if direct row actions are wanted.
- `ContactsViewModel.unblock()` (:369) is dead code — no UI calls it and it
  swallows its result. Not user-facing; left in place, noted here.

---

## B14 — Profile visitors — VERDICT + rules staging

**Verdict: the feature is silently dead today (with the currently deployed
rules). It does not crash and does not show an error — it shows an empty list /
"0 visits" forever.**
- Write path: `UserProfileDetailViewModel.recordVisitOnce` →
  `UserRepositoryImpl.recordProfileVisit` (`UserRepositoryImpl.kt:1637`) wraps
  the whole `set()` to `users/{targetUid}/profile_visitors/{myUid}` in
  `runCatching` and discards the result — a PERMISSION_DENIED is swallowed.
- Read path: `observeProfileVisitors` (`UserRepositoryImpl.kt:1668`) maps any
  snapshot-listener error to `trySend(emptyList())` — PERMISSION_DENIED becomes
  an empty list, indistinguishable from "nobody visited".
- Clear path: `clearProfileVisitors` would actually fail visibly
  (`ProfileViewModel.clearVisitors` surfaces the error), but there is never
  anything to clear.
- Root cause confirmed: `firestore.rules` had **no `match` for
  `profile_visitors`** anywhere (grep: zero hits) → deny-by-default for every
  read/write under `users/{uid}` except the explicitly matched `sessions` and
  `private` subcollections.
- (Repository/ViewModel files are read-only / outside my edit list for the
  error-swallowing itself; the rules fix below is the unblock. Making the
  listener surface an error state would require editing `UserRepositoryImpl.kt`
  + ProfileScreen state — described here, not done.)

**⚠️ RULES STAGED IN REPO ONLY — NOT DEPLOYED ⚠️**
Added inside `match /users/{userId}` in `WesalAndroid/firestore.rules`
(after the `private` block; new block at **firestore.rules:465**):

```
match /profile_visitors/{visitorId} {
  allow read: if isOwner(userId);
  allow create, update: if isSignedIn() &&
    visitorId == request.auth.uid &&
    request.resource.data.visitorUid == request.auth.uid;
  allow delete: if isOwner(userId);
}
```

This matches the client exactly: doc id == visitor uid, `visitorUid` field ==
caller; the profile owner can read their own visitors and delete them
(`clearProfileVisitors` batch-deletes own docs); a visitor can write **only
their own** visitor doc; nobody can read another user's visitors (visitors
themselves get no read). **Nothing was deployed** — the feature stays dark
until the owner deploys `firestore.rules`. Brace balance of the rules file
verified after the edit (94 `{` / 94 `}`).

---

## B15 — Auth screens (`authentication/**`) — checked + fixed
(Transport layer `SupabasePhoneClient` / `PhoneOtpLogic` not touched, per scope.)

### Checked / working
- `AuthViewModel.kt`: every operation is bounded — `authCall` 20 s /
  `phoneAuthCall` 60 s `withTimeoutOrNull` wrappers guarantee `isLoading` /
  `isPhoneBusy` always resolve with a visible timeout error (the owner's
  "spins forever" symptom is addressed at this layer). Email sign-in/sign-up
  validation, remember-me vault save/remove after success, password reset,
  Google sign-in, support-10001 flow (with the honest pending-after-login
  fallback when anonymous auth is unavailable), phone OTP send/verify/resend
  (countdown-gated), `completeProfile` validation — all set `errorMessage` on
  every failure path ✓ no silent hangs found in the ViewModel.
- `PhoneLoginScreen.kt`: sign-in/sign-up segmented toggle, password visibility
  toggles, terms row + terms dialog (Accept actually sets `termsAccepted`),
  forgot-password, remember-me row, submit CTA (spinner visible on the disabled
  state), Google button (full Credential Manager flow; cancellation /
  no-credential / missing client-id / generic failure all → `setAuthError` ✓),
  phone OTP send/verify/resend/change-number, support-10001 button, saved
  accounts (Google → picker; email+credential → fast switch; email-only →
  prefill) ✓.
- `VerifyPhoneScreen.kt` + `VerifyPhoneViewModel.kt`: mandatory gate; send /
  verify bounded by a 60 s `gateCall` timeout with visible error; resend
  countdown-gated; change-number resets to step 0; sign-out is the only exit
  and is wired ✓. Back button deliberately swallowed (documented gate design).
- `ProfileSetupScreen.kt`: photo source sheet/crop/remove, country picker with
  search, DOB picker, location-permission ask with 48 h grace, inviter field,
  submit gated by `canSubmit` (name + WESAL ID + phone + DOB validity) and
  errors rendered in-form ✓.

### Fixed
- **FIXED — dead tap on phone-registered saved accounts:**
  `PhoneLoginScreen.kt:905`. Saved-account rows branched on Google / email
  only; phone accounts (`SavedWesalAccount.provider == "phone"`, written by
  `AuthRepositoryImpl` with `provider = "phone"` and an empty email) matched
  **no branch — tapping the row did literally nothing**. Now the row detects
  the country from the stored E.164 (`CountryCatalog.detectFromE164`, the same
  helper VerifyPhone uses), prefills the phone-OTP form via
  `selectCountry`/`updatePhoneInput`, and shows a Toast telling the user to
  tap "Send the Code" — a real route back into that account.

### Deliberately not fixed
- Nothing else in B15 was found dead or hanging; no changes made to
  `VerifyPhoneViewModel`/`AuthViewModel` (both already surface every failure).

---

## Totals
- Areas audited: 4 (B4, B5, B14, B15) — every clickable in scope enumerated
  and traced handler → ViewModel → repository → Firestore/device effect.
- Fixes applied: **7** (6 code + 1 rules staging), across 6 files.
- Still broken (needs action outside my scope): profile visitors remain dark
  **until the staged firestore.rules are deployed**; WESAL-row direct
  phonebook edit/delete needs a `MatchedWesalContact.contactId` model change
  (flagged above); `recordProfileVisit`/`observeProfileVisitors` error
  swallowing in read-only `UserRepositoryImpl.kt` means future rules problems
  will again fail silently — recommend surfacing a visitors error state.
