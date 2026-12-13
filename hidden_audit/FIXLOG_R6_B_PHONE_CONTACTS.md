# FIXLOG R6-B — Phone verification gate, profile OTP, contacts discovery, add-contact (Items 3, 4, 9)

Date: 2026-11-27. Agent scope: Items 3 + 4 + 9 only. Nothing staged/committed.
Ground truth supplied by parent from the live Firebase console (used as the
diagnosis baseline): the owner's doc `users/D6Z812za9ZNUW0kAt7SaFD3a9UN2`
holds `phoneNumber = ""`, `phoneHash = ""`, `isPhoneVerified = true`,
`phoneDigits = "201122072195"`, no `phoneVerified` field, frameId
"admin_07". The Supabase `verified_phones` registry is EMPTY.

---

## ITEM 3 — Phone verification never appears for the owner

### Headline root cause: an INCOMPLETE mirror (flag-only) was trusted as verification evidence, and in-repo code fabricated that flag with no OTP

The gate itself (MainViewModel) was structurally correct — it trusted
`user.isPhoneVerified`. The defect is what fed it that flag and what the
flag was allowed to mean:

1. **Parser fabrication (read-time writer)** —
   `data/repository/UserRepositoryImpl.kt` `toWesalUser` (was line 201):
   ```kotlin
   val isPhoneVerified = getBoolean("isPhoneVerified") ?: (phone.isNotBlank() && email.isBlank())
   ```
   Any doc with a stored number, no `isPhoneVerified` field and no email
   parsed as OTP-verified. No code ever ran.

2. **Skeleton sign-in writer (real Firestore stamp)** —
   `data/repository/AuthRepositoryImpl.kt` `ensureUserSkeletonExists`,
   existing-doc branch (was lines 1157–1158, stamp at 1192–1193):
   ```kotlin
   val existingVerified = snapshot.getBoolean("isPhoneVerified")
       ?: (existingPhone.isNotBlank() && existingEmail.isBlank())
   …
   if (phoneVerified || existingVerified) updateMap["isPhoneVerified"] = true
   ```
   The same phone-present/email-blank heuristic was WRITTEN BACK as
   `isPhoneVerified = true` on every sign-in — a verified stamp with no
   OTP, and the same updateMap never writes `phoneNumber`/`phoneHash`
   alongside it, so it perpetuated flag-only mirrors.

3. **Privacy-redaction writers produce the owner's exact doc shape** —
   - `UserRepositoryImpl.updatePhoneValidated` (~lines 1296–1300): when
     `hidePhoneNumber` is on, the public updates are literally
     `"phoneNumber" to ""`, `"phoneHash" to ""`,
     `"isPhoneVerified" to staysVerified` (true when the saved number is
     the verified one; the real number survives only in `private/info`).
   - `UserRepositoryImpl.updatePrivacySettings` (~lines 1379–1381):
     hiding the phone writes `phoneNumber=""`, `phoneHash=""` and does NOT
     touch `isPhoneVerified` (stays true).
   Either path yields exactly the console-observed doc: flag true, number
   blank, hash blank. These writers are privacy redaction, not proof of
   verification — the bug was downstream trusting the public flag alone.

4. **`phoneDigits` has NO writer in this repo** — `grep -rn phoneDigits`
   over the whole tree AND `git log --all -S phoneDigits` return zero
   hits. The field on the owner's doc was written by something outside
   this client (consistent with the legacy AI-Studio web build that
   shared the same Firestore project). It is now READ (prefill fallback,
   below) but still written by nothing here — flagged, not "fixed",
   because there is no in-repo writer to fix.

5. **Gate consequence**: with flag=true the mirror-positive path in
   `MainViewModel.isGateVerified` / `observeBanAndProfileStatus`
   short-circuited before any registry check; the registry is empty, the
   hash is blank (so discovery could never match him either — see Item 4),
   and `VerifyPhoneViewModel` (was line 68) independently marked
   `verified = true` from the same flag, so even landing on the gate
   screen would have self-dismissed.

### Fixes (per parent requirements a–d)

- **(a) Complete-mirror rule** — new pure logic
  `PhoneOtpLogic.isCompleteVerificationMirror(isPhoneVerified, phoneNumber, phoneHash)`
  (core/util/PhoneOtpLogic.kt): counts ONLY when flag == true AND number
  non-blank AND phoneHash non-blank. Applied at:
  - `presentation/MainViewModel.kt` — both `resolveInitialRouteFast`
    (via `isGateVerified(uid, completeMirror)`) and
    `observeBanAndProfileStatus` (Home branch). Session registry cache
    and the bounded 6s live registry check are unchanged, so a
    registry-proven user (incl. a hide-phone user whose public mirror is
    redacted) still passes; an incomplete mirror now falls through to the
    registry and, with no row, to `StartDestination.VerifyPhone`.
  - `authentication/VerifyPhoneViewModel.kt` — the "already verified"
    shortcut uses the same rule, so the gate screen can no longer
    self-dismiss on a flag-only mirror.
  - To feed the rule, `WesalUser` gained `phoneHash` + `phoneDigits`
    (domain/model/WesalModels.kt, defaulted — no constructor breakage),
    parsed in `toWesalUser` ONLY for the unredacted self parse
    (`includePrivateUnredacted`), which is exactly what
    `getUserOnce`/`observeCurrentUser` use for the signed-in owner.
- **(b) Fabricating writers fixed** — both fallbacks in (1) and (2) above
  now read `getBoolean("isPhoneVerified") ?: false`. The privacy
  redaction writers in (3) were left as-is BY DESIGN: they redact the
  public doc; after fix (a) their output is no longer gate evidence, and
  the registry (checked live by the gate) remains the pass for genuinely
  verified hide-phone users.
- **(c) Prefill from phoneDigits** — new pure
  `PhoneOtpLogic.verificationPrefillE164(phoneNumber, phoneDigits)`:
  first non-blank field → `PhoneUtils.normalizeToE164`, so
  `"201122072195"` → `"+201122072195"`. Used by
  `VerifyPhoneViewModel` prefill (replacing the phoneNumber-only prefill
  whose `CountryCatalog.detectFromE164("201122072195")` would have treated
  the whole digit string as a local number) and by the ProfileScreen
  initial field load.
- **(d) Atomic post-OTP stamp — already correct, verified, unchanged** —
  `AuthRepositoryImpl.stampVerifiedPhoneInFirestore` (lines ~613–620)
  writes `{phoneNumber, isPhoneVerified=true, phoneHash}` in ONE
  `userRef.set(..., SetOptions.merge())` after the backend's registry
  write (`verifyPhoneOtpForCurrentUser`); the private/info mirror and
  the no-steal `phone_uniqueness` lock follow as separate best-effort
  writes. No split stamp existed here to fix.

### Item 3(b) — ProfileScreen «حفظ الرقم» endless spinner, no OTP ever

Root cause, three stacked defects:
1. **The save path never sent a code.** ProfileScreen.kt phone section
   (was line 1291) was explicitly built "NO OTP":
   `ProfileViewModel.updateCountryPhone` → `UserRepository.updatePhoneValidated`
   only — a Firestore format-save. It never called
   `sendPhoneOtpForCurrentUser` (the correct for-current-user send; the
   LOGIN send `sendPhoneOtp` would have swapped the session to a new
   anonymous account — it is NOT used). No code-entry UI existed in the
   section at all, so none could ever appear.
2. **Unbounded awaits = unbounded spinner.** `updatePhoneValidated`
   (UserRepositoryImpl.kt:1240+) awaits Firestore (`docRef.get().await()`,
   `privRef.set(...).await()`, `docRef.set(...).await()`) with NO timeout,
   and `ProfileViewModel` wrapped the call in nothing — unlike the gate
   VM (60s) and the phone repository calls (50s). A wedged Firestore
   stream (the owner's known symptom class) leaves `isSaving=true`
   forever: spinner, no error, no transition.
3. The button's label (`WesalStrings.verifyPhoneNow` = «حفظ الرقم»)
   matched the owner's report verbatim.

Fix (smallest coherent design — inline OTP in the profile section,
reusing the gate's repository calls, no new screens):
- `ProfileViewModel` (in profile/ProfileScreen.kt) now injects
  `AuthRepository` and owns a `ProfilePhoneOtpState` flow.
  `updateCountryPhone`: validates → 20s-bounded `updatePhoneValidated`
  save (timeout produces an Arabic error instead of an eternal spinner)
  → if the number is already complete-mirror verified, done («تم حفظ»)
  → otherwise calls `sendPhoneOtpForCurrentUser(e164)` (60s bound) and
  transitions to step 1. Errors surface via the existing uiStatus
  message path; the repository already maps backend codes through
  `PhoneOtpLogic.arabicMessageForErrorCode` (delivery_failed,
  rate_limited_*, phone_in_use, …).
- New `verifyProfilePhoneOtp` (60s bound →
  `verifyPhoneOtpForCurrentUser` → registry bind + the atomic mirror
  stamp in (d)), `resendProfilePhoneOtp`, `cancelProfilePhoneOtp`.
- Screen: save button shows a spinner while busy (bounded), and at
  step 1 renders the info line («بعتنا كود التحقق على … لرقم +20 ••• ••• 195»),
  a 6-digit code field (sanitized via `PhoneOtpLogic.sanitizeOtpInput`),
  and تأكيد الكود / إعادة إرسال / تغيير الرقم buttons.
- **(c) Login + gate flows untouched**: `sendPhoneOtp` /
  `verifyPhoneOtpAndSignIn` (anonymous-session login) and the gate VM's
  send/verify calls were not modified; the profile flow uses only the
  separate for-current-user pair. Gate behaviour change is limited to
  the stricter mirror rule above (admins still not exempt; the owner,
  admin 10002, will now be gated ONCE and can complete it — the gate
  screen prefills +201122072195 from his phoneDigits and the send binds
  to his current uid, no session swap, no lockout loop: sign-out remains
  available on the gate screen and a successful verify stamps a COMPLETE
  mirror + registry row, after which every path passes).

### Rules-denial / quota note (parent request)
No owner flow in this tracing requires a write the deployed rules deny:
the mirror fields (`phoneNumber`/`isPhoneVerified`/`phoneHash`) are
owner-writable per the R5 rules finding, `phone_uniqueness` allows
signed-in create/update, and `private/info` is owner-writable. The
console's 1.2k denials / 282 errors were not traced to these flows from
code evidence, and per parent instruction quota is NOT blamed: the
24h usage shows an "AI SHARED QUOTA" label with no exhaustion indicator,
and every hang fixed here is explained by unbounded client awaits, not
by quota.

---

## ITEM 4 — Contacts "(0 على وصال)"

Verdict: **the pipeline is correct; zero is the honest result today** —
with one correction to the "partly expected" framing: even if a user HAD
verified, the owner's own doc shows the second failure mode — a verified
flag with `phoneHash=""` is unmatchable through the legacy path, and the
registry that would bypass the doc is empty. As users complete the (now
reachable) gate, registry rows appear and the count populates.

Evidence per sub-item:

- **(i) Hash equality — PROVEN identical.** Backend
  `supabase/functions/_shared/phone.ts` `sha256Hex`: SHA-256 over
  `TextEncoder` (UTF-8) bytes, `.toString(16).padStart(2,"0")` (lowercase
  hex), applied to `normalizePhoneE164(raw)` output. Client
  `PhoneUtils.sha256Hash` (PhoneUtils.kt:213): `MessageDigest` SHA-256
  over `Charsets.UTF_8` bytes, `"%02x"` (lowercase hex). Same input
  string on both sides: the backend hashes its canonical E.164; the
  client hashes candidate E.164s (below). Pinned by new unit test with
  INDEPENDENT reference digests (coreutils sha256sum):
  `sha256("+201122072195") = 0a3f20cf39b694c7a3da6757c88993657fe0edd698f3464ff370dc4adc7bcee7`,
  `sha256("+201027503464") = a320b51c13958ab8c87fb94194d12c035e5f1411e139d691aac015429bebdd0e`.
- **(ii) Candidate generation — CORRECT, multiple forms.**
  `PhoneContactsHelper.loadDeviceContacts` builds per-contact
  `candidateHashes` from `PhoneUtils.normalizePhoneCandidates`
  (PhoneUtils.kt:186+): primary `normalizeToE164` (local `01027503464`
  → `+201027503464`, matching the backend's `startsWith("0") → +20…`
  rule), the +20 variant when the device dial code differs, the
  trunk-stripped EG form, and +966/+971 forms for 9-digit 5-numbers.
  `ContactsViewModel.syncDeviceContacts` sends ALL candidate hashes.
  Backend normalization equivalence for EG is pinned in the new test
  (`normalizeToE164` on "201122072195" / "01122072195" / "+201122072195"
  all → `"+201122072195"`).
- **(iii) findUsersByPhoneHashes — CORRECT as shipped in R5**
  (UserRepositoryImpl.kt:856+): chunks of 30 (Firestore whereIn limit);
  per chunk, registry first (PostgREST `phone_hash=in.(…)` in
  SupabasePhoneClient — hashes are lowercase hex so the unquoted in.()
  list is safe), hydrate + privacy/ban/hidden/secondary-admin filters
  with `requireVerified=false` (registry row = proof); legacy fallback
  over registry-missed hashes only (`users.phoneHash` whereIn, then
  `phone_uniqueness` doc-id lookup) with `requireVerified=true`. Failure
  accounting: a chunk fails only when registry returned null AND the
  Firestore primary failed; total failure throws the Arabic
  «تعذر التحقق…» which ContactsViewModel surfaces instead of silently
  zeroing. One strictness consequence of the Item-3 parser fix: the
  legacy path's `requireVerified` now reads the REAL `isPhoneVerified`
  field (previously the fabricated phone+no-email fallback could pass
  it) — aligned with the owner's verified-only rule; registry matches
  are unaffected. Minor residual (noted, not changed): a failed
  `phone_uniqueness` fallback query inside a chunk is swallowed by
  `getQueryCachedOrServer` and does not mark the chunk failed — impact
  is a missed legacy-only match in a chunk whose primary already
  succeeded/failed independently; no false zeroing of registry results.
- **(iv) Header count wiring — CORRECT.**
  `NewChatContactsScreen.kt` (lines ~180–188): the subtitle is
  `"$total جهة اتصال (${state.wesalContacts.size} على وصال)"` computed
  from the collected `ContactsUiState` — the same matched list the
  "on WESAL" section renders. Not hardcoded, not a separate flow. With
  an empty registry and no complete legacy stamps, 0 is the true value
  (the owner's 894 unregistered contacts in the same header confirm the
  device side loaded).

---

## ITEM 9 — «إضافة جهة اتصال جديدة» silently does not save

Owner repro: name اسلام احمد + 01027503464 → حفظ → dialog closes,
contact absent, unregistered count unchanged (894).

### Root cause (file:line evidence)

1. **Dialog closes unconditionally, success or failure** —
   NewChatContactsScreen.kt (was lines 1302–1305):
   ```kotlin
   viewModel.saveDeviceContact(nameInput, phoneInput, editingDeviceContact?.contactId)
   showAddEditContactDialog = false
   ```
   `saveDeviceContact` is fire-and-forget; the dialog's fate never
   depended on the Result. The failure signal went to
   `ContactsUiState.error`, rendered as one small red line at the top of
   the contacts list (screen line ~430) — behind the just-closed dialog,
   indistinguishable in practice from "saved but not showing".
2. **The insert never checked the permission it needs** —
   `PhoneContactsHelper.upsertDeviceContact` performed the
   `applyBatch` with no WRITE_CONTACTS check. The only gate was the
   top-bar button's permission-state snapshot (screen lines ~203–210):
   if not granted it launched the request and did NOT open the dialog,
   and nothing re-opened the dialog after a grant (no effect observes
   `writeContactsPermission`). Inside the helper, a missing grant (or
   any provider rejection) threw into `runCatching` → the swallowed
   path in (1). Edit/delete worked (round-3/5) because they surface
   through different UI; the ADD path had no feedback contract at all.
3. **Insert result never verified** — the insert branch discarded
   `applyBatch`'s result array: no raw-contact id was read back and the
   provider was never re-queried, so "no exception" was treated as
   "saved" even when the row could not surface. Compounding this, the
   StructuredName row carried DISPLAY_NAME only; several OEM providers
   aggregate/surface a raw contact in the Phone query only when a
   GIVEN_NAME is present — a written-but-invisible contact matches the
   owner's "count unchanged" report exactly. (The post-save refresh
   itself was fine: `saveDeviceContact.onSuccess → syncDeviceContacts()`
   re-queries the provider — it simply never ran as a success, or the
   row was not queryable.)

### Fix

- `contacts/PhoneContactsHelper.kt` — insert/update now (a) checks
  `WRITE_CONTACTS` via ContextCompat at insert time and throws a
  SecurityException with an Arabic explanation when absent; (b) writes
  GIVEN_NAME alongside DISPLAY_NAME; (c) captures the applyBatch
  results, extracts the new raw-contact id from the first result Uri,
  and re-queries the Phone table for that raw-contact id, requiring a
  row whose digits match the saved number — otherwise it throws
  «تعذر حفظ جهة الاتصال على الجهاز». The ACCOUNT_TYPE/ACCOUNT_NAME
  null (device-local) insert shape is unchanged.
- `contacts/ContactsViewModel.kt` — new dedicated save outcome in
  `ContactsUiState` (`isSavingDeviceContact`, `deviceContactSaveError`,
  `deviceContactSaveSucceeded`) + `clearDeviceContactSaveOutcome()`;
  the success path still sets the «تمت إضافة…» feedback and calls
  `syncDeviceContacts()` (fresh provider re-query → the new contact
  appears in the unregistered list and the header counts move).
- `contacts/NewChatContactsScreen.kt` — the dialog now: closes ONLY via
  a `LaunchedEffect` on `deviceContactSaveSucceeded`; on failure stays
  open with the error rendered inside it; the confirm button shows a
  spinner and is disabled while saving (dismiss too); tapping حفظ
  without the WRITE grant launches the permission request and keeps the
  dialog open with an Arabic hint to tap Save again after granting.
  Edit/delete flows and their state handling are untouched.

---

## Files changed

- `core/util/PhoneOtpLogic.kt` — + `isCompleteVerificationMirror`,
  `verificationPrefillE164` (pure, tested).
- `domain/model/WesalModels.kt` — `WesalUser` + `phoneHash`, `phoneDigits`
  (defaulted).
- `data/repository/UserRepositoryImpl.kt` — parser fallback removed;
  `phoneHash`/`phoneDigits` parsed on the self parse.
- `data/repository/AuthRepositoryImpl.kt` — skeleton `existingVerified`
  fallback removed (no more no-OTP verified stamps).
- `presentation/MainViewModel.kt` — gate uses the complete-mirror rule
  in both routing paths.
- `authentication/VerifyPhoneViewModel.kt` — complete-mirror verified
  shortcut; prefill falls back to phoneDigits via the new pure helper.
- `profile/ProfileScreen.kt` — ProfileViewModel injects AuthRepository,
  bounded save + inline OTP send/verify/resend/cancel state machine;
  screen renders the code-entry step, bounded spinner, digits prefill.
- `contacts/PhoneContactsHelper.kt` — permission check, GIVEN_NAME,
  verified insert.
- `contacts/ContactsViewModel.kt` — device-contact save outcome state.
- `contacts/NewChatContactsScreen.kt` — dialog closes only on success,
  in-dialog Arabic errors, permission re-request without closing.
- `app/src/test/java/com/wesal/messenger/PhoneHashContractTest.kt` — NEW
  (5 tests: hash pin ×2 numbers, candidate canonical form, digits
  normalization equivalence, mirror completeness incl. the owner doc
  shape, prefill fallback).
- `supabase/**` — NOT edited: client and backend hash/normalization
  verified byte-for-byte identical; no contract mismatch found.

## Tests / verification

- New `PhoneHashContractTest` (above). Existing `PhoneOtpLogicTest`
  untouched and still valid (no changed signatures).
- No Android SDK in this VM → static verification only: string/comment-
  aware delimiter balance OK on all 11 touched/new Kotlin files;
  call-site cross-checks done (new PhoneOtpLogic helpers consumed by
  MainViewModel/VerifyPhoneViewModel/ProfileViewModel+Screen;
  `sendPhoneOtpForCurrentUser`/`verifyPhoneOtpForCurrentUser` were
  already on the AuthRepository interface — no interface change, no
  other implementations exist; ProfileViewModel has no manual
  constructions, Hilt supplies the new AuthRepository dependency;
  `CircularProgressIndicator` was already imported/used in
  NewChatContactsScreen). CI remains the compile gate.

## Unfixed / flagged

- `phoneDigits` writer: not in this repo (see Item 3.4) — if the parent
  wants the field maintained, the writer lives in whatever legacy/web
  client produced it; the Android client now only reads it.
- Owner's live doc: code cannot repair stored data. After this build,
  his next launch routes him to the gate (incomplete mirror + empty
  registry), prefilled with +201122072195; one completed OTP writes the
  registry row + complete mirror and he is discoverable thereafter.
  (A console-side manual repair — setting phoneNumber="+201122072195"
  and phoneHash=0a3f20cf…e7 — would also work but is NOT a substitute
  for the OTP, per the owner's own rule; not recommended.)
- `updatePrivacySettings`/`updatePhoneValidated` still write the
  redacted public shape (blank number/hash, flag preserved) when the
  number is hidden — intentional privacy representation; it is no
  longer gate/discovery evidence after this fix, and the registry pass
  keeps genuinely verified hide-phone users unblocked.
- Item 9's GIVEN_NAME/OEM-aggregation point is a provider-behaviour
  hardening, not a device-verified repro (no device in this VM); the
  deterministic, code-proven defects are the unconditional dialog close
  and the unchecked/unverified insert, both fixed regardless.
