# FIXLOG — Round 3, Impl D (contacts + referral attribution + phonebook add/delete)

Date: 2026-11-27. Base: HEAD 6a02bef. Source investigation: ROUND3_CONTACTS_REFERRAL.md.
All changes are static-code level (no Gradle in this VM); CI compiles. Firebase project,
package, IDs untouched; no files deleted. firestore.rules NOT touched by this batch (the
protected-keys hardening for referredBy* belongs to the rules agent).

## Files changed (9)
`domain/model/WesalModels.kt`, `core/util/WesalShareUtils.kt`,
`data/repository/UserRepositoryImpl.kt`, `domain/repository/WesalRepositories.kt`,
`data/repository/AuthRepositoryImpl.kt`, `contacts/PhoneContactsHelper.kt`,
`profile/UserProfileDetailScreen.kt`, `contacts/ContactsViewModel.kt`,
`contacts/NewChatContactsScreen.kt`.

## 1) Referral attribution (was: never implemented — no field, no write, no read, no UI)

- **Model** (`WesalModels.kt`): `WesalUser` gains `referredByUid: String = ""` and
  `referredByNumericId: Long = 0L` (appended at the end of the constructor).
- **Parser** (`UserRepositoryImpl.toWesalUser`): reads both fields leniently —
  `referredByNumericId` accepts a Firestore number (`getLong`) or a numeric string.
- **Invite message** (`WesalShareUtils.buildInviteMessage`): after the existing tinyurl
  APK line, the message now also appends the parameterized join link
  `buildSingleInviteLink(cleanId)` = `{WEB_BASE_URL}/join?id=<sender publicId>`, whenever
  the sender id is known. Every existing share entry point (WhatsApp invite from the
  invite screen, contacts invite rows, profile share, account share) therefore carries
  machine-readable attribution; the tinyurl download link is unchanged.
- **Stamping** (`AuthRepositoryImpl`): inside `ensureUserSkeletonExists`, ONLY in the
  `!snapshot.exists()` (doc-creation) branch, after the skeleton write + saved-account
  upsert: the pending invite id is captured from `prefs.settingsFlow.first().pendingInviteId`
  (bounded 2s, fail-silent) — captured there because WesalNavHost may consume/clear the
  pref as soon as Home opens. Resolution + write run fire-and-forget in the existing
  `appScope` (`stampReferralAttribution`), preserving the round-2 rule that sign-in never
  waits on side effects:
  - `resolveInviterByInviteId()` mirrors `UserRepositoryImpl.findUserByPublicIdOrUid`
    (numeric-ID query → publicId handle query → raw-uid doc get), bounded 8s, fail-silent.
    (Duplicated deliberately: AuthRepositoryImpl must not depend on UserRepository.)
  - Self-referral rejected (inviter.uid == newUid → no stamp).
  - The new doc is re-read (bounded 6s) and the stamp is skipped if either field is
    already set → create-only, never re-pointed by later sign-ins.
  - Stamp = merge-set of `referredByUid` (String) + `referredByNumericId` (Long, parsed
    from the inviter's string numericId) via `awaitQueued()`.
  - On success the pending invite is cleared (`prefs.clearPendingInviteId()`).
- **Referrals surface**: `UserRepository.observeMyReferrals()` (interface in
  `WesalRepositories.kt` + impl in `UserRepositoryImpl.kt`) =
  `users.whereEqualTo("referredByUid", myUid)` snapshot listener mapped via `toWesalUser`,
  deleted accounts filtered, newest first. `ContactsViewModel.myReferrals` exposes it as a
  StateFlow. `NewChatContactsScreen` renders a «سجّلوا من خلالي (N)» /
  "Registered Through Me (N)" section directly above the "Saved Contacts on WESAL"
  section, visible only when non-empty, filtered by the screen's search query like the
  other sections, rows reusing `WesalContactDirectoryRow` (avatar+name+badge, tap →
  chat/profile per the standard row behaviour, request/accept/call actions wired the
  same as the other WESAL rows). Referrals appear regardless of phone book / phoneHash —
  Gmail-only invitees included, which was the owner's core complaint.
- **Rules**: no change needed for function (users create may write referredBy* on the own
  doc; signed-in read covers the inviter's equality query; no composite index needed).
  Hardening (add referredByUid/referredByNumericId to the owner-update protected list) is
  intentionally left to the rules agent per task split.

## 2) Delete-contact fix (profile path)

- `PhoneContactsHelper.findContactIdByPhone` rewritten:
  - Matching now uses the app's shared normalization: both the target and every stored
    number are expanded with `PhoneUtils.normalizePhoneCandidates(raw, deviceDialCode)`
    and intersected — the same rule as loadDeviceContacts / hash matching / the delete
    duplicate sweep. The old raw-digit rule (exact equality or last-8 suffix) remains
    only as a fallback.
  - Return type is now the sealed `PhoneContactsHelper.PhoneContactLookup`:
    `Found(contactId) / NotFound / PermissionDenied / NoPhone`. A `SecurityException`
    from the provider is reported as `PermissionDenied` instead of being swallowed by
    the old `runCatching` into the same null as not-found. (Only callers were the two
    UserProfileDetailScreen ViewModel functions; both updated.)
- `UserProfileDetailScreen.deletePhonebookContact`:
  - `Found` → `deleteDeviceContact(context, contactId, rawPhone)` — rawPhone is now
    passed through, so duplicate phone-book copies of the same number are swept
    (previously omitted; mirrors the correct ContactsViewModel flow).
  - `NoPhone` (account exposes no number — hidden phone / Gmail-only) → honest message
    «رقم هاتف هذا الحساب غير ظاهر، فلا يوجد رقم لحذفه من دفتر الهاتف» instead of the
    false «غير محفوظ» claim.
  - `PermissionDenied` → «اسمح بالوصول إلى جهات الاتصال أولاً من إعدادات التطبيق».
  - `NotFound` → the original «هذا الرقم غير محفوظ في دفتر الهاتف» (now truthful).

## 3) Add-contact fix (profile path)

- The «تعديل الاسم في دفتر الهاتف» dialog in `UserProfileDetailScreen` now has TWO
  fields: name (as before) plus an editable phone field prefilled from
  `target.phoneNumber` (blank/editable for hidden-phone and Gmail-only accounts).
  Confirm passes the typed phone to `editPhonebookContact(phoneInput, nameInput)`, so
  the insert branch's «رقم الهاتف مطلوب» validation can actually be satisfied from the
  profile screen — the owner can type the number he knows.
- `editPhonebookContact` consumes the new lookup result: `Found` → update that contact;
  `PermissionDenied` → clear Arabic permission message, no write attempted;
  `NotFound`/`NoPhone` → insert branch with the dialog's phone.
- The contacts-screen add/edit dialog already had both fields and is unchanged.

## Verification performed
- Brace/paren/bracket balance = 0 net on all 9 edited Kotlin files (string/comment-
  stripped scan).
- Greps: `observeMyReferrals` present exactly once in interface, once in impl, once as
  ViewModel caller; `findContactIdByPhone`/`PhoneContactLookup` references consistent
  (helper + the two updated callers, no stale `String?` callers); no other
  `UserRepository` implementations exist in main or test sources that the new interface
  method could break.
- Spot-read after editing: stampReferralAttribution body, referrals section wiring
  (collect → filteredReferrals → header/items at NewChatContactsScreen.kt:66/124/675).

## Known limits (unchanged from the investigation, stated honestly)
- True fresh-install attribution (tinyurl → store → install → first launch) still needs
  Play Install Referrer / a deferred-deep-link service. This batch covers: link opened
  with the app installed, and link opened then registered within the same install
  (pendingInviteId persists in DataStore). The invite message now always carries the
  parameterized link, which is the prerequisite for any future referrer wiring.
- If the inviter's numericId is non-numeric (should not happen), referredByNumericId
  stamps as 0 while referredByUid still stamps correctly — the referrals query keys on
  the uid, so the list works regardless.
