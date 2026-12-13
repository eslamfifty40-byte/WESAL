# REVIEW — Round 4 phone phase (targeted safety check of FIXLOG_R4_PHONE)

Date: 2026-11-27. Scope: ONLY the six risks in the assignment — not a full audit.
Method: fixlog read first, then the actual code at every cited site.

**State note:** during this review the parent committed the whole round-4 tree as
`3248681` ("Round 4: full spec closure … phone registration via Zavu with
mandatory verified-phone gate"). The working tree is byte-identical to that
commit (md5 of firestore.rules matches HEAD; `git diff HEAD` is empty), so the
review was performed against the commit diff `751ebfe..3248681` plus the live
files — the same code the fixlog describes. This review edited no code and
committed/pushed nothing.

## Verdict: ✅ SAFE — no blockers on any of the six checks.

---

### 1. Mandatory gate cannot strand users (functions deployed) — PASS
- Gate condition is doc-driven at BOTH routing sites in
  `presentation/MainViewModel.kt`: the one-shot startup check (:131-135) and
  the live `observeCurrentUser` collector (:166-170) use the identical order
  `!complete → ProfileSetup; !user.isPhoneVerified → VerifyPhone; else → Home`.
  Profile-incomplete accounts reach profile setup first; a verified user can
  never be gated; no admin exemption exists anywhere in the chain.
- Gate lifts itself: the live collector flips the destination to Home the
  moment the server stamp lands (`isPhoneVerified=true`), and
  `presentation/WesalNavHost.kt` swaps VERIFY_PHONE → HOME popping the gate
  inclusively (:105-107); the forward swap HOME → VERIFY_PHONE also pops Home
  (:99-103), so Back cannot return into the app. `verify_phone` is in the
  signed-out protected-routes set (:181).
- Exit exists: `authentication/VerifyPhoneScreen.kt` swallows Back
  (`BackHandler`, :49 — no skip) but carries a sign-out button
  (`onClick = viewModel::signOut`, :279) →
  `VerifyPhoneViewModel.signOut()` (:217-218) → `authRepository.signOut()`.
- Non-stranding on load failure: both sites only act on a loaded user doc
  (null/failure leaves the current destination untouched).

### 2. Custom-token sign-in path — PASS
- Server (`firebase/functions/src/index.ts`, `verifyPhoneCode` :803-827):
  after `checkPhoneCode` succeeds and the doc is marked used,
  `getUserByPhoneNumber(phone)` → the EXISTING account's uid, or
  `createUser({phoneNumber})` → the NEW uid; `createCustomToken(uid)` is
  minted for exactly that uid (:825) and returned with `isNewUser`.
- Client (`data/repository/AuthRepositoryImpl.kt`, `verifyPhoneOtpAndSignIn`
  :391-447): `signInWithCustomToken` (:405), then the SAME ban gates as the
  other providers — `bannedPhoneIdentifierReason` (banned_identifiers
  `phone_<sha256>`, fail-open like the email check, :411-418) and
  `assertUserNotBannedOrSignOut(uid)` (:419) — then
  `ensureUserSkeletonExists(phoneVerified = true, provider = "phone")`
  (:427-436) and the standard post-auth tail; the returned `needsSetup`
  drives the existing profile-setup/home routing.

### 3. Verified-only phoneHash — PASS (every client stamp site audited)
- `healMissingPhoneHash` (AuthRepositoryImpl :776-807): first line
  `if (!verified) return`; its merge writes phoneHash ONLY (:785). Both call
  sites are gated: the re-stamp heal fires only under
  `(phoneVerified || existingVerified)` (:1040-1044).
- Sign-in re-stamp (:1000-1016): `updateMap["phoneHash"]` is written only
  inside `if (!hidePhone && effectivePhone.isNotBlank() &&
  (phoneVerified || existingVerified))`, canonical normalize→sha256 only.
  The round-4 ungated trigger is gone, as the fixlog claims.
- Skeleton creation (:832-841): `verifiedPhoneHash` is non-empty only when
  the `phoneVerified` parameter is true; `"isPhoneVerified" to phoneVerified`
  is stamped verbatim — unverified creations get `false` + blank hash.
- `completeUserProfile` (:1209-1234): the completed number counts as verified
  ONLY if it equals the Auth verified phone or the doc's already-verified
  number; otherwise `phoneHash = ""` and `isPhoneVerified = false` are
  written explicitly.
- `UserRepositoryImpl.updatePhoneValidated` (:1188-1258): the former
  format-only spoofing hole is closed — `staysVerified` requires the saved
  number to equal the account's verified number (private backup first,
  :1240-1246); hash stamped only if `!hidePhone && staysVerified` (:1255);
  any other number is stored unverified with a blank hash, re-engaging the
  gate.
- `UserRepositoryImpl.updatePrivacySettings` (:1325-1336): hiding blanks the
  hash; un-hiding restores it ONLY when `currentVerified` is true.
- Exhaustiveness: a repo-wide grep for `"phoneHash" to` / `"isPhoneVerified"
  to` writers outside AuthRepositoryImpl/UserRepositoryImpl returns NOTHING —
  no other client path can stamp either field.

### 4. Rules — PASS
- `WesalAndroid/firestore.rules` :283-291:
  `match /phone_verifications/{phoneHash} { allow read, write: if false; }` —
  fully server-only (Admin SDK bypasses rules); clients can neither read live
  OTP state nor forge one.
- It is the ONLY new match block in the rules diff; every other added `allow`
  line in `751ebfe..3248681` is the pass-2-reviewed §10.1 ban-gate coverage /
  groups hardening / banned_identifiers get-vs-list split. The phone phase
  changed no other rules block in effect.

### 5. No secrets; Zavu isolated — PASS
- Secret scan over the full 12,583-line round-4 diff: no `zv_live_`, no
  `zv_test_`, no hardcoded api-key assignment anywhere.
- The key exists only as the secret NAME: `defineSecret("ZAVU_API_KEY")`
  (index.ts :611), bound via `onCall({ secrets: [zavuApiKey] })` on
  sendPhoneCode (:709), read at runtime via `zavuApiKey.value()` inside
  `sendCodeViaZavu` (:690). The single Zavu request in the codebase is that
  one function (`POST https://api.zavu.dev/v1/messages`, :692-706) with the
  WhatsApp→SMS fallback; both other callables never touch Zavu.

### 6. Functions enforcement order — PASS (tsc not re-run, per assignment)
- `sendPhoneCode` (:709-763): 60s resend interval (:724-726) and the
  5-per-rolling-hour window (:727-738) are enforced from the stored doc
  BEFORE a new code is generated; the doc is written BEFORE delivery (:757),
  so a delivery failure cannot be retried into a spam loop.
- `checkPhoneCode` (:771-801): rejects missing doc, `used`, expired, and
  `attempts >= 5` before comparing; wrong code increments `attempts` (:798);
  hash compare is timing-safe (`hashesEqual`, :795). It does NOT consume.
- `verifyPhoneCodeForCurrentUser` (:829-873): auth required (:830-832);
  code validated (:841); recorded-uid cross-check (:843-845);
  **phone_uniqueness lock checked BEFORE consumption** — lock read + owner
  check at :848-855, `ref.update({ used: true })` only at :858, stamps
  (user doc + private/info + lock, one batch) after. A number owned by a
  different uid burns nothing and stamps nothing.
- `verifyPhoneCode` (:803-827): marks used (:810) before token minting;
  single-use is therefore enforced across both verify paths.

---

## Non-blocking observations (no action required for commit)
1. **Cold-start Home flash:** the cached-startup path can momentarily land an
   unverified user on Home before the live observer swaps in the gate (the
   gate is deliberately never a cold-start route; the swap pops Home). Same
   established pattern as the ProfileSetup correction; the gate itself is
   not bypassable — Back is popped and the destination is doc-driven.
2. **Uid cross-check is best-effort:** if a verification doc carries no
   recorded uid (code requested while signed out), `verifyPhoneCodeForCurrentUser`
   skips the session check (index.ts :843 tests `data.uid &&`). The code is
   still bound to the phoneHash, single-use, attempt-capped, and the caller
   must be authenticated — acceptable.
3. **Operational (already in the fixlog, restated for the deploy step):**
   the client must not reach users before the functions deploy
   (`firebase functions:secrets:set ZAVU_API_KEY` + functions FIRST, then
   rules). Until then the gate correctly holds unverified accounts at a
   screen whose send/verify calls fail with a plain-Arabic message, with
   sign-out available — annoying but not stranding, and it resolves the
   moment the deploy lands.
