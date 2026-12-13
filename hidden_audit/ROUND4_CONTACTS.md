# ROUND 4 — Contacts investigation: registered friends saved in the phone book do not appear

Owner complaint: «جهات الاتصال مش بتظهر حتى وهو رقم متسجل عندي» — people whose numbers ARE
saved in his phone book and who ARE registered on WESAL do not show up as WESAL contacts.

Repo state: HEAD `751ebfe`. Read-only investigation; no code was edited.

## Verdict up front

For Egyptian numbers in every common saved format, the two hash pipelines **agree exactly**:
both sides reduce the number to the single string `+201012345678` and hash that
(`PhoneUtils.sha256Hash`, PhoneUtils.kt:216-219 — SHA-256 hex of the exact input string, so
the input string is the whole game). The misses are **not** a normalization mismatch. They are:

1. **Stored-side: `phoneHash` was never written (or was blanked) for whole classes of
   accounts** — anyone who registered via Google/email and never completed profile setup
   with a phone, grandfathered legacy accounts the sign-in re-stamp skips, and anyone with
   "hide my number" on. A `whereIn("phoneHash", …)` query can never match a blank/absent hash.
2. **Matched docs are silently dropped by client filters** in
   `findUsersByPhoneHashes`'s `considerUserDoc` — most importantly a stale `isBanned=true`
   whose expiry is missing or not stored as a number parses as a *permanent* ban
   (UserRepositoryImpl.kt:138-140), and `hiddenFromSearch=true`.
3. **Lookup failure is swallowed** (`getQueryCachedOrServer` returns null on ANY error,
   UserRepositoryImpl.kt:337-339): a total failure renders every contact as "not
   registered" (ContactsViewModel.kt:108-121), and in the invite activity it does so with
   no error shown at all (ContactsInviteActivity.kt:92-93).

Firestore rules are **not** the cause in any generation — see §4.

---

## 1. Registration side: how `phoneHash` is computed and stored

Hash function (the only one): `PhoneUtils.sha256Hash(e164Phone)` — SHA-256, UTF-8, lowercase
hex, of the string passed in (PhoneUtils.kt:216-219). Every write path below passes a
normalized E.164 string, so a correctly-stored hash input is always `+20` + 10-digit NSN,
e.g. `+201012345678`.

### 1.1 There is NO phone-verification / OTP registration flow

`PhoneAuthEvent` is declared in the repository interface file
(domain/repository/WesalRepositories.kt:9-15) but has **no implementation and no usage
anywhere else** in the codebase (grep: zero hits outside that file), and `AuthRepository`
exposes no phone sign-in method (WesalRepositories.kt:20-46). Registration is Google or
email only. The phone number enters the system only through the profile-setup form or
later phone-edit flows — never from Firebase Auth phone verification.

### 1.2 Skeleton creation (`ensureUserSkeletonExists`, AuthRepositoryImpl.kt:543-606)

Callers:
- Google sign-in — AuthRepositoryImpl.kt:202-210: `phone = firebaseUser.phoneNumber.orEmpty()`
  (blank for a normal Google account), `phoneVerified = !firebaseUser.phoneNumber.isNullOrBlank()`.
- Email sign-in — AuthRepositoryImpl.kt:242-250: same.
- Email sign-up — AuthRepositoryImpl.kt:292-300: `phone = ""`, `phoneVerified = false`.

Hash computation (AuthRepositoryImpl.kt:556-561):

```kotlin
val normalizedPhone = if (phone.isNotBlank()) PhoneUtils.normalizeToE164(phone) ?: phone else ""
val verifiedPhoneHash = if (phoneVerified && normalizedPhone.isNotBlank()) {
    PhoneUtils.sha256Hash(normalizedPhone)
} else { "" }
```

Stored in the create map as `"phoneNumber" to normalizedPhone, "phoneHash" to verifiedPhoneHash`
(AuthRepositoryImpl.kt:570-571).

**Consequence:** every Google/email registrant's doc is created with `phoneHash = ""`.
The hash only appears later, if and when one of §1.3-§1.5 runs. Note also the fallback at
line 556: if `normalizeToE164` returns null, the **raw** Auth phone string is hashed —
a non-E.164 hash input that no lookup candidate can ever equal (edge case; the phone-auth
path that could feed it is unimplemented, §1.1).

### 1.3 Profile completion — the one reliable stamp

UI: `AuthViewModel.completeProfile` takes a country-picker `CountryCode` + typed local
number, validates with `PhoneUtils.validateForCountry(country, localPhone)` and passes the
resulting `e164` (AuthViewModel.kt:447, 479-490). For Egypt, `validateForCountry` requires
11 digits starting 010/011/012/015 (or 10 digits starting with 1) and returns
`"+20${withZero.drop(1)}"` (PhoneUtils.kt:113-133) — i.e. the form *forces* the canonical
string; a registrant cannot store a divergent format through this form.

Repository: `completeUserProfile` (AuthRepositoryImpl.kt:847-872):

```kotlin
val normalizedPhone = PhoneUtils.normalizeToE164(cleanPhone) ?: throw …
"phoneNumber" to if (hidePhone) "" else normalizedPhone,
"phoneHash"   to if (hidePhone) "" else PhoneUtils.sha256Hash(normalizedPhone),
```

`hidePhone` is read from the doc's *existing* `privacySettings.hidePhoneNumber`
(AuthRepositoryImpl.kt:858-860). Before the write, `reserveUniquePhone(uid, normalizedPhone)`
(AuthRepositoryImpl.kt:750-808) also creates the `phone_uniqueness/{sha256(e164)}` lock doc
(AuthRepositoryImpl.kt:751, 781-798) that the lookup fallback (§2.3) uses.

**So: a user who completes profile setup with "hide my number" OFF gets
`phoneHash = sha256("+201012345678")` and is findable. Everyone else is not (§1.6).**

### 1.4 Sign-in re-stamp for existing docs — with a hole

Existing-doc branch of `ensureUserSkeletonExists` (AuthRepositoryImpl.kt:683-689):

```kotlin
if (phoneVerified || existingVerified) {
    updateMap["isPhoneVerified"] = true
    if (!hidePhone && effectivePhone.isNotBlank()) {
        val norm = PhoneUtils.normalizeToE164(effectivePhone) ?: effectivePhone
        updateMap["phoneHash"] = PhoneUtils.sha256Hash(norm)
    }
}
```

where `existingVerified = snapshot.getBoolean("isPhoneVerified") ?: (existingPhone.isNotBlank()
&& existingEmail.isBlank())` (AuthRepositoryImpl.kt:648-649).

**The hole:** for any Google/email account (which by definition HAS an email on the doc),
if `isPhoneVerified` is absent/false, `existingVerified` is false and `phoneVerified`
(the Auth user's phoneNumber) is blank → **the re-stamp never fires, on any sign-in,
forever.** A legacy doc whose `phoneHash` is blank or was hashed from a non-canonical
string by an older build is never repaired by signing in.

Compounding it, "grandfathered" accounts skip profile setup entirely: an existing doc is
deemed complete when `profileCompleted == true` and (name present, or phone+DOB present),
or `profileCompleted == null` and name+phone+DOB are all present
(AuthRepositoryImpl.kt:744-752) — so such users never pass through §1.3 either.

### 1.5 Later phone edits (UserRepositoryImpl)

- `updateOptionalPhone(rawPhone)` — normalizes with `PhoneUtils.normalizeToE164(trimmed)`
  (default dial `+20`, PhoneUtils.kt:169) and delegates (UserRepositoryImpl.kt:966-975).
- `updatePhoneValidated(e164Phone)` — `fullHash = sha256Hash(normalized)`; writes
  `phone_uniqueness/{fullHash}` lock and
  `"phoneHash" to if (hidePhone) "" else fullHash` on the user doc
  (UserRepositoryImpl.kt:977-1024, esp. 980, 1010, 1020-1022). Canonical — findable.
- `removeOptionalPhone()` — blanks `phoneNumber`/`phoneHash` (UserRepositoryImpl.kt:1026-1045).
- `updatePrivacySettings` — turning hide-phone ON blanks `phoneHash` (and `phoneNumber`);
  turning it OFF restores `phoneHash = sha256Hash(normalizeToE164(currentPhone) ?: currentPhone)`
  (UserRepositoryImpl.kt:1102-1107).

### 1.6 Stored-side summary — who has NO usable `phoneHash`

| Account class | Stored `phoneHash` | Findable by hash? |
|---|---|---|
| Completed profile setup, hide-phone OFF | `sha256("+201012345678")` | ✅ |
| Completed profile setup, hide-phone ON | `""` (AuthRepositoryImpl.kt:864) | ❌ by design |
| Google/email registrant, setup never completed | `""` (AuthRepositoryImpl.kt:557-561) | ❌ |
| Legacy/grandfathered account, `isPhoneVerified` absent/false, email on doc | never re-stamped (§1.4) | ❌ unless §2.3 fallback has a lock doc |
| Phone edited later via settings | canonical hash (§1.5) | ✅ |
| Deleted-account tombstone | `""` (AuthRepositoryImpl.kt:1476) | ❌ correct |

---

## 2. Lookup side: how the contacts screen finds registered users

### 2.1 Phone-book read (PhoneContactsHelper.kt:21-72)

- API: `ContentResolver.query(ContactsContract.CommonDataKinds.Phone.CONTENT_URI, …)`
  with projection `CONTACT_ID, DISPLAY_NAME, NUMBER`, sorted by display name
  (PhoneContactsHelper.kt:25-41). Every phone row of every contact is read.
- Default dial code: `PhoneUtils.resolveDeviceDialCode(context)` — TelephonyManager
  network/SIM country ISO → `CountryCatalog` dial code; falls back to the locale country
  (US explicitly excluded) and finally `Constants.DEFAULT_COUNTRY_DIAL = "+20"`
  (PhoneUtils.kt:61-70; Constants.kt:85).
- Per entry (PhoneContactsHelper.kt:50-65):
  - `candidates = PhoneUtils.normalizePhoneCandidates(rawPhone, dial)`
  - `e164 = PhoneUtils.normalizeToE164(rawPhone, dial) ?: candidates.firstOrNull()`
  - `candidateHashes = candidates.map { sha256Hash(it) }`;
    primary `phoneHash = sha256Hash(e164)`.
- De-duplication is by normalized number (`dedupKey = e164 ?: digits`,
  PhoneContactsHelper.kt:52-53): duplicate rows of the same number (Google/SIM/WhatsApp
  copies) collapse to the first row.

### 2.2 The query (UserRepositoryImpl.kt:625-708, `findUsersByPhoneHashes`)

- Input: all contacts' `candidateHashes` flattened and de-duplicated
  (ContactsViewModel.kt:103-105).
- Primary: `users.whereIn("phoneHash", chunk)` in **chunks of exactly 30** — the Firestore
  `whereIn` maximum (UserRepositoryImpl.kt:638, 656-661). Single-field equality → the
  automatic single-field index suffices; no composite index is needed.
- Executed via `getQueryCachedOrServer` = `runCatching { query.get().await() }.getOrNull()`
  (UserRepositoryImpl.kt:337-339) — **every error (permission, network, App Check) is
  swallowed to null**; default `get()` source semantics apply (cache when offline).
- Results are keyed back by each doc's own `phoneHash` field (UserRepositoryImpl.kt:663-666)
  and passed through the `considerUserDoc` filter (§5.1).
- Only if **all** chunks failed **and** nothing matched does it throw
  (UserRepositoryImpl.kt:703-707); partial chunk failures are silent.

### 2.3 Fallback via `phone_uniqueness` (UserRepositoryImpl.kt:668-697)

For hashes the primary query missed: `phone_uniqueness.whereIn(FieldPath.documentId(),
missingHashes)`, then a per-owner `get(users/{ownerUid})`, through the same
`considerUserDoc` filter. This rescues accounts whose lock doc exists but whose
`users.phoneHash` is blank. Its limits: lock docs are only created by
`reserveUniquePhone` (profile completion — which also writes the hash, making the
fallback redundant there) and by `updatePhoneValidated` (UserRepositoryImpl.kt:1010).
Legacy accounts that predate both have no lock doc and no rescue.

### 2.4 Grouping / rendering ("registered first")

- `ContactsViewModel.syncDeviceContacts` (ContactsViewModel.kt:93-162): a device contact
  is "on WESAL" iff **any** of its `candidateHashes` is a key in the returned map
  (ContactsViewModel.kt:126-128); matched contacts go to `wesalContacts`, the rest to
  `nonWesalContacts` (invite list).
- Screen sections, in order (NewChatContactsScreen.kt): «سجّلوا من خلالي» referrals
  (677-701), «جهات اتصالك المسجلة على WESAL» = `wesalContacts` (702-731),
  global search (only while a query is typed, 733-771), «جهات اتصال الهاتف غير المسجلة»
  = `nonWesalContacts` (773+). The screen renders the ViewModel lists verbatim — no
  further filtering (no blocked-list filter is applied anywhere in this flow).
- Sync only runs when `READ_CONTACTS` is granted (NewChatContactsScreen.kt:84-88);
  without the permission nothing loads at all.
- The older invite activity (launched from HomeScreen.kt:132) runs the same helper +
  repository call and sorts registered-first (ContactsInviteActivity.kt:88-107), but on
  lookup failure it substitutes an **empty map with no error UI**
  (ContactsInviteActivity.kt:92-93) — everyone looks unregistered.

---

## 3. Normalization diff, character class by character class

Both sides funnel through the same primitives:

- **Arabic-Indic digits** (U+0660-0669, U+06F0-06F9) → ASCII, first thing, everywhere:
  `normalizeAsciiDigits` (PhoneUtils.kt:72-82), called at the top of both
  `normalizeToE164` (PhoneUtils.kt:170) and `normalizePhoneCandidates` (PhoneUtils.kt:191)
  and by `validateForCountry` (PhoneUtils.kt:96).
- **Separators** — space, `-`, `(`, `)`, `.` are stripped by the regex `[\s\-().]`
  (PhoneUtils.kt:96, 170, 191). (Non-breaking space U+00A0 is not in `\s`, but every
  branch rebuilds the number from `digitsOnly`, so it is harmless.)
- **`+` prefix** → kept, digits extracted (PhoneUtils.kt:176).
- **`00` prefix** → replaced by `+` (PhoneUtils.kt:177).
- **Trunk `0`** → dropped, device/default dial prepended (PhoneUtils.kt:178);
  on the validation path, Egypt re-adds it for the prefix check and drops it again for
  the final E.164 (PhoneUtils.kt:113-132).
- **Bare `20…` with 12 digits** → `+` prepended (PhoneUtils.kt:179).
- **Anything else** → default dial prepended (PhoneUtils.kt:180).
- Validation/normalization round-trip: `normalizeToE164` re-validates via
  `CountryCatalog.detectFromE164` (CountryCatalog.kt:122-138 — longest dial-prefix match;
  for EG it re-adds the trunk 0 to the 10-digit local part) + `validateForCountry`, and
  returns the validator's canonical `e164` when valid (PhoneUtils.kt:182-185).

Lookup candidate expansion (`normalizePhoneCandidates`, PhoneUtils.kt:188-214) is a
**superset generator**: E.164 under the device dial code, E.164 under the default `+20`
if different (lines 197-199), plus an unconditional Egypt heuristic — digits with leading
zeros trimmed, if 10 digits starting 10/11/12/15 → `+20…` (lines 200-209). So even a
wrong device dial code cannot lose the Egyptian candidate.

### 3.1 The table (Egyptian mobile 01012345678; device in Egypt, dial `+20`)

Stored side assumes the registrant completed profile setup (§1.3): hash input is always
the canonical `+201012345678` regardless of what format they think they "registered with",
because the setup form validates country+local and stores only the resulting E.164.

| Saved format in phone book | Lookup hash inputs (candidates) | Stored hash input | Verdict |
|---|---|---|---|
| `01012345678` | `+201012345678` (0-branch, PhoneUtils.kt:178; heuristic dup) | `+201012345678` | ✅ MATCH |
| `+201012345678` | `+201012345678` (+-branch, :176) | `+201012345678` | ✅ MATCH |
| `00201012345678` | `+201012345678` (00-branch, :177) | `+201012345678` | ✅ MATCH |
| `201012345678` | `+201012345678` (20-branch, :179) | `+201012345678` | ✅ MATCH |
| `0101 234 5678` (spaces) | `+201012345678` (separators stripped, :170) | `+201012345678` | ✅ MATCH |
| `+20 101 234 5678`, `(010) 1234-5678`, Arabic-Indic `٠١٠١٢٣٤٥٦٧٨` | `+201012345678` | `+201012345678` | ✅ MATCH |

**There is no format-driven miss for standard Egyptian mobiles.** Any claim that "the
number is saved in the wrong format" is a dead end for these formats; the real misses are:

### 3.2 Systematic misses (ranked by expected frequency for this owner)

- **M1 — Stored hash absent (see §1.6).** The friend registered with Google/Gmail (the
  owner's own sign-in method, and the one in his invite flow), never finished profile
  setup or was grandfathered past it, and the sign-in re-stamp skips them because their
  doc has an email and `isPhoneVerified` isn't true (§1.4). `users.phoneHash` stays `""`
  → primary query cannot match; no `phone_uniqueness` lock → fallback cannot match.
  The contact renders under «غير المسجلة» with an Invite button. **This is the only
  mechanism that makes a genuinely-registered, correctly-saved contact invisible while
  everything else works.**
- **M2 — Matched doc dropped by `considerUserDoc`** (§5.1), chiefly the stale-ban parse:
  `isBanned=true` + `banExpiresAt` missing or stored as Timestamp/String →
  `getLong()` yields null → `?: 0L` → treated as *no expiry = permanent*
  (UserRepositoryImpl.kt:138-140) → `!user.isBanned` fails → dropped
  (UserRepositoryImpl.kt:653). The current client writes `banExpiresAt` as a Long
  (UserRepositoryImpl.kt:2551), so this bites legacy/AI-Studio-era docs — the same
  mis-typed-field class the round-3 rules hardening was built for, still live on the
  client parse path. Also `hiddenFromSearch=true` (UserRepositoryImpl.kt:647) and
  `privacySettings.hidePhoneNumber=true` (UserRepositoryImpl.kt:646).
- **M3 — Total lookup failure masquerading as "nobody is registered."** All chunks fail
  (offline first run with empty cache, or App Check enforcement rejecting `get()` — a
  console-side state, not rules) → swallowed to null (UserRepositoryImpl.kt:337-339) →
  throw only when zero matched (UserRepositoryImpl.kt:705-707) → ViewModel renders the
  full phone book as unregistered plus an error banner (ContactsViewModel.kt:108-121);
  in ContactsInviteActivity the same failure is completely silent
  (ContactsInviteActivity.kt:92-93). Partial chunk failures drop up to 30 numbers at a
  time with no signal at all.
- **M4 — Saved-number forms the candidate generator cannot canonicalize:** a number
  saved with an extension or two numbers in one field concatenates into 12+/22 digits;
  `normalizeToE164`'s fallback returns the malformed string (PhoneUtils.kt:185-186) and
  the Egypt heuristic requires exactly 10 trimmed digits (PhoneUtils.kt:202-207), so no
  `+20…` candidate is produced → MISS. Numbers with <7 digits produce **no candidates at
  all** (PhoneUtils.kt:192) and can never match.
- **M5 — The registered person is account 10002 (the owner himself, tested from a second
  phone):** deliberately invisible — `considerUserDoc` excludes
  `numericId == SECONDARY_ADMIN_NUMERIC_ID` and `hiddenFromSearch` (his skeleton stamps
  `hiddenFromSearch = true`, AuthRepositoryImpl.kt:576; filter at
  UserRepositoryImpl.kt:647-649), and the ViewModel additionally removes a matched
  secondary-admin contact from **both** lists (ContactsViewModel.kt:131-141).

---

## 4. Server gate: do the rules permit this lookup?

Query shape under test: `users.whereIn("phoneHash", chunk≤30)` (list), the
`phone_uniqueness.whereIn(documentId(), …)` fallback (list), and per-doc
`get(users/{uid})` for fallback owners — all as a signed-in non-admin user.

**Round-3 rules (HEAD `751ebfe`, being deployed now): PERMITTED, unconditionally.**

- `match /users/{userId}` → `allow read: if isSignedIn();` (WesalAndroid/firestore.rules:244-245).
  `read` covers both `get` and `list`, and the rule references no `resource.data`
  conditions, so the "rules are not filters" denial mode cannot trigger for the
  `whereIn` query — every doc the query could return is readable.
- `match /phone_uniqueness/{pHash}` → `allow read: if isSignedIn();` (firestore.rules:208-211).
- The ban gate `isCurrentlyBanned()` (firestore.rules:91-105) is **not referenced by
  either read rule**; the rules file itself documents that "the users collection itself
  is NOT gated by this helper" (firestore.rules:73-74). A banned *requester* can still
  run the contacts lookup; a banned *target* is filtered client-side (§5.1), not by rules.

**Pre-round-1 (`d25f3d2`) and round-1 (`86b4e5b`) rules: also PERMITTED, identically.**

- users read: `allow read: if isSignedIn();` — d25f3d2 rules:161, 86b4e5b rules:188.
- phone_uniqueness read: `allow read: if isSignedIn();` — d25f3d2 rules:155, 86b4e5b rules:182.
- Round-1's `isCurrentlyBanned()` gate was applied to write/social surfaces, never to
  the users/phone_uniqueness reads (verified directly in the 86b4e5b file at the lines
  above) — consistent with the round-3 investigation, which found the round-1 gate
  error-denying **writes** while reads kept working.

**Conclusion:** no deployed-rules generation — original, round-1, or round-3 — denies
this lookup. Deploying the round-3 rules neither fixes nor breaks contacts discovery.
The one server-side force that *can* break it sits outside the rules file: **App Check
enforcement** (or being offline) makes `query.get()` fail, which the client swallows
into the M3 failure mode. That is a console-state question (the parallel console
mission), not a rules question.

---

## 5. Client-side filters that can hide a matched contact

### 5.1 `considerUserDoc` (UserRepositoryImpl.kt:640-657) — applied to BOTH query paths

A doc returned by the hash query is kept only if ALL hold:

- `user.uid != currentUid` (self-exclusion) — :645
- `!user.privacySettings.hidePhoneNumber` — :646 (parse: UserRepositoryImpl.kt:103, 218)
- `!user.hiddenFromSearch` — :647 (parse: UserRepositoryImpl.kt:193)
- `user.numericId != Constants.SECONDARY_ADMIN_NUMERIC_ID` ("10002") — :648
- email != the secondary-admin email — :649
- `!user.isBanned` — :653, with `isBanned` parsed as
  `rawBanned && (banExpiresAt == 0L || now <= banExpiresAt)` where
  `banExpiresAt = getLong("banExpiresAt") ?: 0L` (UserRepositoryImpl.kt:138-140) —
  **a missing or non-numeric expiry therefore reads as a permanent ban** (M2).
- `user.deletedAt == 0L` — :654 (parse: UserRepositoryImpl.kt:198)

There is **no** blocked-list filter in this flow: a user the owner blocked still
appears if matched (the owner's own `blockedUsers` is never consulted in
`findUsersByPhoneHashes`, `ContactsViewModel`, or the screen). Hidden *chats* likewise
play no role here.

### 5.2 ViewModel-level drops (ContactsViewModel.kt:123-162)

- A matched user who is the secondary admin (numericId 10002 or the admin email) is
  removed from **both** lists — not shown as registered, not shown as invitable
  (ContactsViewModel.kt:131-141). See M5.
- Duplicate device rows for one uid collapse via `seenUids` (ContactsViewModel.kt:129, 136).

### 5.3 Failure/permission rendering

- Total lookup failure → `wesalContacts = emptyList()`, **all** device contacts rendered
  as unregistered, error text set (ContactsViewModel.kt:108-121). To the owner this is
  indistinguishable from "nobody is on WESAL" except for the banner.
- ContactsInviteActivity failure → empty match map, **no error at all**
  (ContactsInviteActivity.kt:92-93).
- `READ_CONTACTS` not granted → `syncDeviceContacts` never runs
  (NewChatContactsScreen.kt:84-88); both lists stay empty.
- Stale cache: `query.get()` may serve the local cache when the server is unreachable;
  a friend who registered minutes ago is absent until a server read succeeds
  (UserRepositoryImpl.kt:337-339).
- The ViewModel also resets all contact state on any auth-uid change
  (ContactsViewModel.kt:82-89) — a re-login wipes a completed sync until the screen
  re-triggers it.

---

## 6. Bottom line for the fix round

1. The hash math is correct and symmetric — do not touch `PhoneUtils` normalization for
   Egyptian numbers; §3.1 proves all common formats match.
2. The dominant defect is **stored-side**: `phoneHash` is only ever written at profile
   completion / phone edit, and the sign-in re-stamp has an email-account hole
   (AuthRepositoryImpl.kt:648-649 + 683-689). Any fix must backfill/repair the hash for
   existing docs (e.g. re-stamp from the stored `phoneNumber` whenever it is present,
   regardless of `isPhoneVerified`, or a one-time repair), otherwise already-registered
   friends stay invisible no matter what the lookup does.
3. `considerUserDoc`'s ban parse (UserRepositoryImpl.kt:138-140) should get the same
   positive-ban-only, type-tolerant treatment the round-3 rules got, or stale-banned
   users keep vanishing from contacts.
4. Lookup failures should not be renderable as "everyone is unregistered" without the
   error being impossible to miss — currently guaranteed only in the main screen, not
   in ContactsInviteActivity.
