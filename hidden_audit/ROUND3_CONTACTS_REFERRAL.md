# ROUND 3 Investigation — Contacts, Invitations & Referral Attribution (+ Add/Delete Contact)

Repo: ~/workspace/WESAL @ HEAD 6a02bef. Read-only investigation, no edits.
Owner's complaints: (1) he invited someone, the person registered, but never appeared in his
contacts and nothing shows the registration was credited to his invitation; (2) in-app contact
DELETE refuses with «هذا الرقم غير محفوظ في دفتر الهاتف» although the number IS saved;
(3) in-app contact ADD errors «رقم الهاتف مطلوب» with no phone field visible in the form.

---

## 1. The invite system — what the link actually contains

### 1a. The message the owner actually sends carries NO attribution parameter
Every user-facing "invite" entry point builds its text with
`WesalShareUtils.buildInviteMessage()` (`core/util/WesalShareUtils.kt:25-52`). The message is:

```
مرحبًا [name] 👋
انضم إليّ في تطبيق WESAL للمراسلة الفورية.
معرفي: [sender publicId]        ← plain human-readable text only
[sender name]
https://tinyurl.com/wesal-Messenger   ← bare APK URL, no query parameters
```

Callers: `contacts/ContactsInviteActivity.kt:184` (WhatsApp invite from the invite screen,
launched from Home at `presentation/HomeScreen.kt:132`), `contacts/NewChatContactsScreen.kt:202, 773, 891, 906`,
`profile/ProfileScreen.kt:966`, `profile/AccountShareScreen.kt:63`.
The URL is `Constants.APK_INVITE_URL` / `APK_DOWNLOAD_URL` = `https://tinyurl.com/wesal-Messenger`
(`core/util/Constants.kt:57, 70`) — identical for every user. The sender's ID travels only as
readable text in the message body; nothing machine-readable links the install/registration
back to the sender.

### 1b. A parameterized link exists — but almost nobody sends it, and it is not the invite link
`WesalShareUtils.buildSingleInviteLink()` (`WesalShareUtils.kt:10-16`) builds
`{WEB_BASE_URL}/join?id=<publicId>`, where `WEB_BASE_URL` =
`https://ais-pre-dcqe7rfl5fmp57d6kasklc-603239014289.europe-west3.run.app` (`Constants.kt:71`).
Its ONLY caller is `profile/UserProfileDetailScreen.kt:435` — sharing *someone else's* profile
from the "Share Contact" menu item. `profile/AccountShareScreen.kt:60` also builds the same
`/join?id=<numericId|publicId>` URL, but only as the QR/copy "deepLink" on the share-account
screen; the share *message* on that same screen still uses `buildInviteMessage` (bare tinyurl).

### 1c. Deep-link handling exists — for users who already have the app
- Manifest (`app/src/main/AndroidManifest.xml:73-98`): an autoVerify https intent-filter for the
  WEB_BASE_URL host, plus a `wesal://join` / `wesal://channel` scheme filter.
- `MainActivity.kt:211` → `MainViewModel.handleIncomingUri()` (`presentation/MainViewModel.kt:175-192`):
  a `/join` path or `wesal://join` extracts `?id=` (or last path segment), strips `@`, and stores
  it via `prefs.setPendingInviteId()` (`data/local/UserPreferencesDataStore.kt:650`).
- `presentation/WesalNavHost.kt:103-110`: when `pendingInviteId` is set **and `authUid != null`**
  and the route is HOME, it navigates to `invite_landing/{inviteId}` (route declared
  `WesalNavHost.kt:41`, screen at :331-335).
- `contacts/InviteLandingScreen.kt`: shows the *inviter's* profile to the (already signed-in)
  visitor, with actions: send contact request / accept request / open chat
  (`InviteLandingViewModel`, :65-118). It records nothing anywhere.

### 1d. The fresh-install path loses attribution completely
For the owner's real scenario — invitee has no app → taps tinyurl → downloads/installs APK →
registers — the original VIEW intent is consumed by the browser/store, never by the app.
There is **no Play Install Referrer, no deferred deep link, no first-launch intent recovery**
(grep for `installreferrer|InstallReferrer` across code and `app/build.gradle.kts`: zero hits).
So even the parameterized `/join?id=` link cannot survive an install.

---

## 2. Registration — no referrer is read or stored, anywhere

- `domain/model/WesalModels.kt:241` `data class WesalUser` — full field list contains **no**
  `referredBy` / `invitedBy` / `referrer` field (grep across the whole codebase for
  `referredBy|invitedBy|referral|Referral`: zero hits outside this report's subject files).
- `data/repository/AuthRepositoryImpl.kt:472` `ensureUserSkeletonExists()` builds `newUserMap`
  (:493-531) with uid/email/phoneNumber/phoneHash/frame/icon/etc. — no referrer field, and it
  never reads `prefs.pendingInviteId`.
- `AuthRepositoryImpl.kt:737` `completeUserProfile()` — updates name/bio/phone/frame/icon/
  publicId — also never reads the pending invite.
- `pendingInviteId` has exactly four consumers in the app: DataStore storage
  (`UserPreferencesDataStore.kt:53, 216, 650, 658`), `MainViewModel` (store/consume),
  `MainActivity.kt:91, 142` (state plumbing), and `WesalNavHost` (navigation to InviteLanding).
  Registration is not one of them. The pending invite is *cleared* on navigation
  (`consumePendingInvite`), so even the weak signal self-destructs on first Home visit.

**Conclusion: attribution is not "broken" — it was never implemented.** No field, no write,
no read, no list.

---

## 3. Contacts — how the list is built, and why a Gmail invitee can be invisible

- The contacts screen (`contacts/NewChatContactsScreen.kt`) renders exactly two sections from
  `ContactsViewModel.uiState`: `wesalContacts` (registered) first, then `nonWesalContacts`
  (invite suggestions) — matching spec §2 ordering (kw7j.md:59).
- Both sections come from ONE source: the **device phone book**.
  `ContactsViewModel.syncDeviceContacts()` (`contacts/ContactsViewModel.kt:82`) loads device
  contacts via `PhoneContactsHelper.loadDeviceContacts()`, hashes every number's candidate
  forms, and matches them against Firestore with
  `UserRepositoryImpl.findUsersByPhoneHashes()` (`data/repository/UserRepositoryImpl.kt:621`,
  chunked `whereIn` on `phoneHash`, 30/chunk). A device contact with a hash match → WESAL
  section; without → invite section.
- An invitee therefore appears in the owner's contacts **only if ALL of these hold**:
  1. the invitee is saved in the owner's *device* phone book, with a phone number;
  2. the invitee's user doc has a non-blank `phoneHash` — set only when the phone was verified
     at sign-up (`AuthRepositoryImpl.kt:483-487`, email/Gmail sign-ups get `phoneHash = ""`) or
     at profile completion (`completeUserProfile`, and blanked again if the user hides their
     phone: `phoneNumber`/`phoneHash` written as `""` when `hidePhoneNumber` is on);
  3. one of the device number's candidate hashes equals that `phoneHash`;
  4. the invitee is not `hiddenFromSearch`, not banned, not deleted, and `hidePhoneNumber`
     is false (filters in `findUsersByPhoneHashes`, `UserRepositoryImpl.kt:636-644`).
- A person who registered with **Gmail only** (the owner's own scenario), never completed a
  phone, hid their phone, or simply isn't in the owner's phone book **can never appear** — by
  construction, not by a bug in the matching code. (Manual discovery exists —
  `searchUsers()` at `UserRepositoryImpl.kt:497`, find-by-ID — but that is search, not contacts,
  and it shows no referral relationship.)
- **Referrals UI: none.** No screen, section, counter, or admin view lists "who registered
  through me" (grep `referral|Referral|سجلوا`: zero hits in app code).

---

## 4. Verdict + minimal implementation plan (referral)

### Chain status
| Link | Status |
|---|---|
| Invite message carries inviter identity | ❌ ID is plain text; URL is the same bare tinyurl for everyone (`WesalShareUtils.kt:25-52`, `Constants.kt:57,70`) |
| Parameterized `/join?id=` link | ⚠️ Exists (`WesalShareUtils.kt:10-16`) but used only for sharing a *profile*, not for invites |
| Link → app (already installed) | ✅ Deep link parsed, pending invite stored (`MainViewModel.kt:181-191`) |
| Link → app (fresh install) | ❌ No Install Referrer / deferred deep link |
| Pending invite → registration stamp | ❌ Registration never reads it; no `referredBy` field exists |
| Inviter sees "registered through me" | ❌ No data, no UI |
| Invitee appears in contacts | ⚠️ Only via device-phone-book + phoneHash match; impossible for Gmail-only / not-saved invitees |

### Minimal plan (fits existing architecture)
1. **One link everywhere.** Make `buildInviteMessage()` append the sender's parameterized
   link — `buildSingleInviteLink(myWesalId)` (`/join?id=<publicId>`) — alongside/under the
   tinyurl APK link, so every existing share entry point (WhatsApp invite, profile share,
   account share) carries attribution when the recipient already has the app or opens the
   link in a browser session that later installs via the web host.
2. **Field + stamp.** Add `referredByNumericId: String = ""` (and optionally
   `referredByUid`) to `WesalUser` (`WesalModels.kt:241`) + `toWesalUser()` parsing.
   In `AuthRepositoryImpl.ensureUserSkeletonExists()` — only on the `!snapshot.exists()`
   branch — read `prefs.pendingInviteId` (already persisted per-device), resolve it with the
   existing `UserRepository.findUserByPublicIdOrUid()` (`UserRepositoryImpl.kt:447`), reject
   self-referral, and add `referredByNumericId`/`referredByUid` to `newUserMap`. First-write
   only: never overwrite on later sign-ins (the existing-doc branch must not touch it).
3. **Visible surface.** Add a "سجّلوا من خلالي" (Registered through me) section at the top of
   `NewChatContactsScreen` (above the WESAL section) fed by a new
   `UserRepository.observeMyReferrals()` = `users.whereEqualTo("referredByUid", myUid)`
   snapshot listener; rows reuse the existing contact row + open-chat action. This also fixes
   the owner's core visibility problem: referrals appear **regardless of phone book / phone
   hash**, including Gmail-only registrations. (Profile screen is the fallback location;
   contacts fits better — it is where he looked.)
4. **Rules — no change strictly required, two hardening notes.**
   - *Write:* current `firestore.rules` users create (:224-228) forbids only self-granting
     `isVerified/verifiedByUid/deletedPermanent/isBanned`; a new user writing `referredBy*`
     on their own create is allowed. The owner-update protected-key list (:236-261) does not
     include `referredBy*` — acceptable (worst case a user re-points their own attribution;
     it grants them nothing), but the clean move is to add `referredByUid`/`referredByNumericId`
     to that protected list so attribution is create-only, exactly like `grantedFrameIds`.
   - *Read:* `firestore.rules:223` `allow read: if isSignedIn()` covers both get and list, so
     the inviter's `whereEqualTo("referredByUid", …)` query is permitted today; single-field
     equality needs no composite index. Note this also means the field is readable by any
     signed-in user — same exposure class as `phoneHash` today, no new risk category.
5. **Known residual gap (state honestly):** true fresh-install attribution (tinyurl → store →
   install → first launch) still needs Play Install Referrer or a deferred-deep-link service;
   the plan above covers link-opened-with-app-installed and link-opened-then-registered-on-
   same-device flows (pendingInviteId already persists in DataStore across the registration
   sitting in the same install). Full store-referrer wiring is a separate, larger step.

---

## 5. ADD / DELETE contact inside the app — both broken (owner scope added 2026-11-27)

### 5a. DELETE from a user's profile — «هذا الرقم غير محفوظ في دفتر الهاتف»

**Flow.** On a WESAL user's profile: menu «حذف من دفتر العناوين»
(`profile/UserProfileDetailScreen.kt:452-464`) → confirm dialog (:1263-1285) →
`UserProfileViewModel.deletePhonebookContact(target.phoneNumber)` (:250-261) →
`PhoneContactsHelper.findContactIdByPhone(context, rawPhone)` (`contacts/PhoneContactsHelper.kt:146-172`)
→ if null, the exact message «هذا الرقم غير محفوظ في دفتر الهاتف» (:254).

**Why the lookup fails even though the number IS saved — three stacked causes:**

1. **It looks up the wrong number.** The key is `target.phoneNumber` — the phone stored on the
   person's *WESAL doc* — never the number the owner actually saved in his phone book, and
   never a lookup by name. If the doc's number differs from the saved entry (second SIM line,
   older number), the search correctly finds nothing and reports it misleadingly.
2. **The doc's number is often blank.** `completeUserProfile()` writes `phoneNumber = ""`
   whenever the user hides their phone (`AuthRepositoryImpl.kt`, updates map), and
   email/Gmail registrations start with no verified phone. With `rawPhone` blank,
   `findContactIdByPhone` returns null at its first line (`PhoneContactsHelper.kt:147`) —
   guaranteed «غير محفوظ» for a person who may be sitting in the phone book under a number
   the app never asks about.
3. **It ignores the app's own normalization.** Everywhere else the app normalizes with
   `PhoneUtils.normalizePhoneCandidates()` / `normalizeToE164()` (`core/util/PhoneUtils.kt:184, 163`)
   — used by `loadDeviceContacts` (:53-54), by hash matching, and by `deleteDeviceContact`'s
   duplicate sweep (:192-206). `findContactIdByPhone` instead compares raw digit strings:
   exact equality, or device-digits `endsWith` the target's last 8 digits (:166). Any stored
   form whose final-8 window doesn't line up (different trunk/country arrangement than the
   two lucky cases, carrier-prefixed entries, etc.) misses. The whole scan is also wrapped in
   `runCatching` (:155), so a `SecurityException` (READ_CONTACTS not granted) silently becomes
   the same «غير محفوظ» message. Permissions themselves are declared
   (`AndroidManifest.xml:30-31` READ+WRITE_CONTACTS) and requested before the dialog
   (`UserProfileDetailScreen.kt:321`), so permission is a secondary, not primary, suspect.

**And even when it "works", it under-deletes.** The profile caller invokes
`deleteDeviceContact(context, contactId)` (:257) **without** `rawPhone`, so the helper's
duplicate sweep never runs: copies of the same number under other contact IDs (Google / SIM /
WhatsApp duplicates) survive and the contact reappears — the exact trap the helper's own
comment (`PhoneContactsHelper.kt:176-180`) says the sweep exists to prevent.

**What delete should do (and what the contacts-screen path already does right):** delete the
*device* phone-book entry (that is the stated semantics: «حذف من دفتر العناوين»). The
contacts-screen path is correct: `ContactsViewModel.deleteDeviceContact(contactId)`
(`contacts/ContactsViewModel.kt:182-197`), called from `NewChatContactsScreen.kt:806` with the
row's own device `contactId` **and** its `rawPhone`, so duplicates are swept and the list
re-syncs. The profile path is the broken twin.

### 5b. ADD — «رقم الهاتف مطلوب» with no phone field

**Two different forms exist, and only one has a phone field:**

- **Contacts screen — form is complete.** Top-bar add button
  (`NewChatContactsScreen.kt:157-165`, sets `editingDeviceContact = null`) opens the
  add/edit dialog (:957-1000) which HAS both fields: name (:973-980) and phone
  (:981-988, label `strings.phoneNumberLabel`). Saving calls
  `ContactsViewModel.saveDeviceContact(name, phone, existingId)` (:991) →
  `PhoneContactsHelper.upsertDeviceContact()` — whose insert branch requires a non-blank
  phone: `require(cleanPhone.isNotBlank()) { "رقم الهاتف مطلوب" }` (`PhoneContactsHelper.kt:107`).
- **Profile screen — the only phonebook-write form has NO phone field.** A WESAL user's
  profile offers «تعديل الاسم في دفتر الهاتف» (Edit Name in Phonebook,
  `UserProfileDetailScreen.kt:441-451`) whose dialog (:1233-1261) contains **exactly one**
  field — the name. Confirm calls `editPhonebookContact(target.phoneNumber, nameInput)`
  (:1250) → `findContactIdByPhone` → `upsertDeviceContact(context, newName, rawPhone, contactId)`.
  When the person is **not yet** in the phone book, `contactId` is null, so upsert takes the
  INSERT branch and validates the phone — which is `target.phoneNumber`, invisible and
  uneditable in this form. Whenever that doc field is blank (hidden phone / Gmail-only
  account — the same root cause as 5a), the insert dies with «رقم الهاتف مطلوب» and the user
  is staring at a form that never showed him a phone field. This is precisely the owner's
  report: from a person's profile, "add/save to phone book" is impossible for exactly the
  accounts whose numbers WESAL doesn't expose.

So: the phone field is **genuinely absent** in the profile-screen form while validation
requires it; in the contacts-screen form it exists. The owner's end-to-end requirement
(add + delete from inside the app) fails on the profile path for both operations.

### 5c. Minimal implementation plan — add/delete end-to-end

1. **Fix the lookup, reuse the standard normalization.** Rewrite
   `PhoneContactsHelper.findContactIdByPhone` to compare with
   `PhoneUtils.normalizePhoneCandidates(raw, dialCode)` on BOTH sides (the same candidate-set
   intersection `deleteDeviceContact`'s sweep already uses at `PhoneContactsHelper.kt:192-206`),
   keeping the digit-suffix rule only as a fallback. One normalization rule for load / match /
   find / delete — all four already live within ~100 lines of each other.
2. **Profile delete: pass the number through and stop depending on the doc's phone.**
   `deletePhonebookContact` should (a) call `deleteDeviceContact(context, contactId, rawPhone)`
   so duplicates are swept (one-word fix at `UserProfileDetailScreen.kt:257`), and
   (b) when `target.phoneNumber` is blank, resolve the contact from the already-loaded device
   list by matching the profile's display name / any known candidate — or honestly disable
   the menu item with «رقم هذا الحساب غير ظاهر» instead of the false «غير محفوظ». Preferred:
   look the person up in `loadDeviceContacts()` by normalized candidates of any phone the
   profile DOES expose; if none, show the honest message.
3. **Profile add/edit form: add the phone field.** Extend the «تعديل الاسم في دفتر الهاتف»
   dialog (`UserProfileDetailScreen.kt:1233-1261`) with a phone `OutlinedTextField`
   prefilled from `target.phoneNumber` (editable, required only when creating), and pass the
   typed value to `editPhonebookContact`. Rename the action to «حفظ في دفتر الهاتف» since it
   is the add path too. This makes add-from-profile work for Gmail-only/hidden-phone accounts:
   the owner types the number he knows.
4. **Keep the contacts-screen flows as the reference implementation** — they already add
   (name+phone dialog, `NewChatContactsScreen.kt:957-1000`), edit, and delete with duplicate
   sweep (`ContactsViewModel.kt:161-197`). No changes needed there beyond the shared
   `findContactIdByPhone` normalization fix (which the profile flows inherit).
5. **Permissions:** already declared (`AndroidManifest.xml:30-31`) and already requested in
   both screens before the actions (`NewChatContactsScreen.kt:71`,
   `UserProfileDetailScreen.kt:321`) — no change; but surface a distinct «اسمح بالوصول إلى
   جهات الاتصال» error instead of letting `runCatching` disguise a denial as «غير محفوظ».
