# FIXLOG R4 — Phone registration + mandatory phone verification (Zavu OTP)

Date: 2026-11-27. Base: working tree at HEAD 751ebfe (rounds 1–4 uncommitted).
Nothing committed or pushed. Repo-root Sabq files untouched.

Owner rules implemented (2026-11-27, hard requirements):
- Gmail/email sign-in stays; phone registration is ADDED alongside it.
- Contacts discoverability requires a VERIFIED phone: only `isPhoneVerified == true`
  accounts carry a `phoneHash`. (The codebase's user-doc field is `isPhoneVerified` —
  the task text's "phoneVerified" maps to it; the WesalUser model field is also
  `isPhoneVerified`.)
- Phone verification is a MANDATORY GATE for every account (admins 10001/10002 NOT
  exempt): after any sign-in, a complete-but-unverified account is routed to a
  dedicated verify screen before the app opens. Existing unverified accounts pass it
  once on entry. No account/data is deleted or permanently blocked.

## Server — `WesalAndroid/firebase/functions/src/index.ts` (appended section)

New imports: `defineSecret` (firebase-functions/params), `createHash, randomInt,
timingSafeEqual` (crypto). Secret: `const zavuApiKey = defineSecret("ZAVU_API_KEY")` —
the key is read ONLY from the Firebase secret at runtime; no key value in code.

### Zavu request shape used (transport only)
```
POST https://api.zavu.dev/v1/messages
Authorization: Bearer <ZAVU_API_KEY>
Content-Type: application/json
{ "to": "<E.164>", "channel": "whatsapp" | "sms",
  "text": "كود التحقق بتاعك في وصال: XXXXXX — صالح ١٠ دقايق. ما تشاركهوش مع حد." }
```
WhatsApp is tried first; any non-2xx/network failure falls back to SMS; if both fail
the callable throws `unavailable` with an Arabic message. The channel that accepted
is returned to the client for the "code sent via …" line.

### sendPhoneCode (callable; unauthenticated OR authenticated; `secrets: [zavuApiKey]`)
- Input `{phone}` → canonical E.164 via a server mirror of PhoneUtils.normalizeToE164
  (Egypt +20 default; EG numbers validated 10 national digits starting 10/11/12/15;
  generic 7–15 digit bounds otherwise). Invalid → `invalid-argument` (Arabic).
- Doc `phone_verifications/{phoneHash}`, phoneHash = sha256(canonical E.164):
  `{phone, codeHash: sha256(code + phoneHash), expiresAt: now+10min, attempts: 0,
  sentAt, sendCount, sendWindowStart, used: false}` (+ `uid` when the caller is
  authenticated). 6-digit code from crypto `randomInt`.
- Rate limits enforced from the stored doc: <60s since last send →
  `resource-exhausted` «استنى دقيقة قبل ما تطلب كود جديد»; ≥5 sends in the rolling
  1-hour window (`sendWindowStart`/`sendCount`) → `resource-exhausted` (Arabic).
- The doc is written BEFORE delivery on purpose: limits are enforced from it, so a
  delivery failure can never be retried into a spam loop.
- Returns `{ok, channel, expiresInSeconds: 600}`.

### verifyPhoneCode (callable, unauthenticated — registration/sign-in)
- Input `{phone, code}`. Shared `checkPhoneCode`: ASCII-folds the code, requires
  6 digits; rejects missing doc / `used` / expired / `attempts >= 5`; compares
  sha256(code+phoneHash) with `timingSafeEqual`; a wrong code increments `attempts`.
- On success marks `{used: true, usedAt}` (single-use), then
  `getUserByPhoneNumber` → existing uid (`isNewUser: false`) or `createUser({phoneNumber})`
  (`isNewUser: true`), `createCustomToken(uid)`, returns `{customToken, isNewUser, phone}`.
- Client signs in with the custom token; the EXISTING skeleton/profile-completion
  flow runs (see client section for the stamps it now makes for phone users).

### verifyPhoneCodeForCurrentUser (callable, auth REQUIRED — the gate / linking)
- Input `{phone, code}` — the client passes back exactly the number it sent the code
  to while signed in (sendPhoneCode recorded that uid on the doc; a doc whose stored
  uid differs from the caller is rejected `permission-denied`).
- Same code checks; then the phone_uniqueness lock is checked BEFORE the code is
  consumed or anything is stamped: lock owned by a DIFFERENT uid →
  `already-exists` «الرقم ده مربوط بحساب تاني», nothing written.
- On success (single batch): `users/{uid}` merge `{phoneNumber, isPhoneVerified: true,
  phoneHash}`; `users/{uid}/private/info` merge `{phoneNumber, isPhoneVerified: true,
  updatedAt}` (keeps the client's public/private merge consistent);
  `phone_uniqueness/{phoneHash}` = `{uid, updatedAt}`. Returns `{ok, phone}`.

### Pre-existing compile blocker fixed (1 line, flagged)
`onNewStoryPush` used the Web-SDK-only `.whereArrayContains(...)`, which does not
exist on the Admin SDK's CollectionReference — `tsc` (strict, the deploy's predeploy
build) failed on it at HEAD, which would have blocked the functions-first deploy of
this phase. Changed to the identical Admin-SDK form
`.where("participantIds", "array-contains", ownerUid)`. After the fix,
`npx tsc --noEmit` exits 0 on the whole functions codebase (verified locally with
deps installed; node_modules removed afterwards, `package-lock.json` kept).

## Rules — `WesalAndroid/firestore.rules`
Added after `phone_uniqueness`:
```
match /phone_verifications/{phoneHash} {
  allow read, write: if false;
}
```
Server-only (Admin SDK bypasses rules). All other rules unchanged.
DEPLOY ORDER unchanged: functions FIRST, then rules.

## Client — Kotlin/Compose

### New pure logic + tests
- `core/util/PhoneOtpLogic.kt`: OTP sanitize (Arabic-Indic → ASCII fold via
  PhoneUtils.normalizeAsciiDigits, digits-only, cap 6), `isCompleteOtp`,
  `maskPhoneForDisplay` (+20 ••• ••• 678), `channelDisplayNameAr`
  (whatsapp→واتساب, sms→رسالة نصية), `RESEND_COOLDOWN_SECONDS = 60`.
- `app/src/test/.../PhoneOtpLogicTest.kt`: 7 tests (sanitize incl. both Arabic digit
  blocks, completeness, masking, channel names). PhoneUtils was already unit-tested,
  so no new normalization tests were needed.

### AuthRepository (interface in WesalRepositories.kt + AuthRepositoryImpl)
- Interface adds: `currentUserPhoneNumber`, `sendPhoneOtp(e164): Result<String>`
  (channel), `verifyPhoneOtpAndSignIn(e164, code): Result<Boolean>` (needsSetup),
  `verifyPhoneOtpForCurrentUser(e164, code): Result<Unit>`.
- Impl constructor gains `functions: FirebaseFunctions` (provider already existed in
  AppDiModule; @Binds binding — no other implementations/manual constructions exist,
  grep-verified).
- `verifyPhoneOtpAndSignIn`: calls verifyPhoneCode → `signInWithCustomToken` → the
  SAME ban gates as email/Google (new `bannedPhoneIdentifierReason` reads
  `banned_identifiers/phone_<sha256>`, fail-open like the email check;
  `assertUserNotBannedOrSignOut`) → `ensureUserSkeletonExists(phoneVerified = true,
  provider = "phone")` → cached startup state + post-auth tail. Function calls are
  bounded at 50s (`phoneFunctionCall`); `mapPhoneFunctionError` surfaces the
  callables' Arabic messages verbatim and falls back to plain Arabic when the error
  is a bare code (e.g. functions not deployed yet).
- `verifyPhoneOtpForCurrentUser`: thin callable wrapper; the gate lifts via the live
  user-doc observer, no local cache surgery.

### Verified-only phoneHash gating (owner rule applied to existing paths)
- `healMissingPhoneHash(uid, rawPhone, verified)` — new `verified` parameter; returns
  immediately when false. Call site passes `(phoneVerified || existingVerified)` and
  its guard gained the same condition. (FIXLOG_R4_I re-check item 5, closed.)
- Sign-in re-stamp (the MINOR-8 site in ensureUserSkeletonExists): the round-4
  ungated trigger `(... || existingPhoneHash.isBlank())` is REMOVED — the stamp now
  requires `(phoneVerified || existingVerified)`. Comments rewritten to record that
  the phone phase supersedes the round-4 ungating per the owner's rule.
- `completeUserProfile`: `phoneHash` is stamped only when the completed number IS
  the account's already-verified number (Auth phone number, or the doc's
  isPhoneVerified number); `updates["isPhoneVerified"]` is written explicitly
  (true/false) on every completion. Any other typed number is stored with
  `phoneHash = ""` and unverified — the gate verifies it next. `reserveUniquePhone`
  is unchanged (duplicate prevention; the gate's lock check accepts own locks).
- Skeleton creation (create branch): when `phoneVerified` and a phone is present,
  the `phone_uniqueness/{phoneHash}` lock is now ALSO written at skeleton time
  (no-steal transaction identical to the heal's; bounded, fail-silent) — so a
  phone-registered user's number is claimed from day one, not only at completion.
  The create branch already stamped phone + isPhoneVerified + phoneHash (verified
  path only) — unchanged.
- `UserRepositoryImpl.updatePhoneValidated` (profile phone editor): previously
  stamped `isPhoneVerified = true` + phoneHash for ANY format-valid number — a
  direct spoofing hole under the owner's rule (its only caller,
  ProfileScreen.updateCountryPhone, format-validates only). Now verification
  survives the save only when the saved number equals the account's verified
  number (private backup wins, mirroring updatePrivacySettings); otherwise the
  number is stored unverified with `phoneHash = ""` (public + private stamps), and
  the gate re-engages. Lock claim/release behaviour unchanged.
- `UserRepositoryImpl.updatePrivacySettings`: un-hiding a phone re-stamps
  `phoneHash` only when `currentVerified` (already computed there); unverified
  numbers stay hash-less when un-hidden.

### Sign-in screen phone option (PhoneLoginScreen + AuthViewModel)
- New section under the Google button («أو برقم الهاتف»): step 0 = phone field with
  the selected country's flag + dial-code prefix (+20 Egypt by default, matching
  the spec) and «ابعت الكود»; step 1 = 6-digit code field, «تأكيد», resend with a
  live countdown («إعادة إرسال الكود (٤٥ ث)», disabled while counting), and
  «تغيير الرقم». Errors/info reuse the screen's existing surfaces; the VM info
  line names the delivery channel + masked number + 10-minute validity.
- AuthViewModel: `phoneAuthStep/phoneOtpInput/phoneOtpE164/phoneOtpChannel/
  isPhoneBusy/phoneResendSecondsLeft` state; `sendPhoneOtp/resendPhoneOtp/
  cancelPhoneOtp/verifyPhoneOtp` with a dedicated 60s ceiling (`phoneAuthCall` —
  WhatsApp→SMS fallback legitimately exceeds the 20s auth ceiling); success
  routing mirrors the Google flow (profile setup / home / pending support chat).
  `verifiedPhoneE164()` exposes the Auth user's verified phone for profile setup.
- Gmail/email UI and flows untouched.

### Mandatory gate (MainViewModel + WesalNavHost + new screen/VM)
- `StartDestination.VerifyPhone` added. Routing (both the one-shot startup check
  in `resolveInitialRouteFast` and the live `observeCurrentUser` collector in
  `observeBanAndProfileStatus`, which previously only handled bans): 
  `!complete → ProfileSetup; !isPhoneVerified → VerifyPhone; else → Home`.
  No admin exemption anywhere in the chain.
- NavHost: route `verify_phone`; start-route mapping sends VerifyPhone → HOME
  (the gate effect swaps it in immediately, so the gate is never a cold-start
  route); a LaunchedEffect swaps HOME → VERIFY_PHONE (popping Home, so back
  cannot return) when the destination is VerifyPhone, and VERIFY_PHONE → HOME
  when the doc flips to verified; `verify_phone` added to the signed-out
  protected-routes set. Fires only from Home/the gate — never from inside a chat
  (same pattern as the ProfileSetup correction).
- `authentication/VerifyPhoneScreen.kt` + `VerifyPhoneViewModel.kt` (new):
  explanation in Egyptian Arabic, country picker (full CountryCatalog, Egypt
  default), number pre-filled from the account's stored phone (merged public/
  private via observeCurrentUser) with a «ده الرقم المسجل في حسابك» note, OTP step
  with resend countdown, plain display of every server error (rate limit, wrong
  code, expired, «الرقم ده مربوط بحساب تاني»), `BackHandler` swallowed (no skip),
  sign-out button as the only exit besides verifying. On success the VM marks
  verified and MainViewModel's observer lifts the gate.

### Profile setup (ProfileSetupScreen)
- Phone-registered users: country + local number pre-filled from the verified
  Auth phone (`CountryCatalog.detectFromE164`), and under the field a green
  «رقم موثّق — ده الرقم اللي سجلت بيه» marker while the field still holds that
  number; editing it away swaps the marker for a hint that the new number will
  need code verification right after setup.

## Assumptions (explicit)
1. **Zavu body shape**: `{to, channel, text}` with channel `"whatsapp"`/`"sms"` on
   POST /v1/messages. The exact field names were not confirmable from Zavu's public
   pages during research; the call is isolated in `sendCodeViaZavu` so a shape fix
   is a one-function change. If Zavu rejects the WhatsApp attempt (unknown channel
   value or no WhatsApp connection), the SMS fallback still delivers.
2. **verifyPhoneCodeForCurrentUser input**: the task text says input {code} + the
   phone previously sent; the implementation takes `{phone, code}` where phone is
   exactly that previously-sent number (the gate client always has it), and the
   server cross-checks the uid recorded at send time.
3. **sendCount semantics**: the spec's `sendCount` is implemented as sends within
   the rolling 1-hour window, with an extra bookkeeping field `sendWindowStart`
   on the same (server-only) doc.
4. The server stamp in verifyPhoneCodeForCurrentUser writes phoneNumber +
   phoneHash unconditionally (per the task spec) even if the user had
   hidePhoneNumber on; the client's privacy paths re-blank them on the next
   privacy save, as before.
5. `phone_verifications` docs are keyed by phoneHash, so a resend overwrites the
   previous code (old codes die on resend — intended).

## Left partial / notes for the parent
- **Deploy**: functions FIRST (with `firebase functions:secrets:set ZAVU_API_KEY`),
  then rules — unchanged order. Until functions are deployed, the phone option and
  the gate's send/verify calls fail with the plain-Arabic fallback message, and —
  IMPORTANT — the mandatory gate will route every unverified account to the gate
  screen where they cannot complete verification (sign-out remains available).
  Do not ship the client without the functions deploy.
- Zavu free-tier reality (from research): new-account daily caps (~25 SMS/day) and
  unconfirmed Egypt pricing still apply server-side; delivery failures surface as
  the «تعذر إرسال الكود» error.
- Legacy dead code left in place: `PhoneAuthEvent` sealed interface in
  WesalRepositories.kt (old Firebase Phone Auth design, zero usages) — not removed
  to keep this diff focused.
- `updatePhoneValidated`'s name now over-promises (it no longer asserts
  validation); renamed nowhere to avoid touching unrelated call sites.
- Static verification only (no JDK in this VM): string/comment-aware delimiter
  balance = OK on all 12 touched/new Kotlin files; call-site signatures grep-checked
  (VM ↔ screens, repository interface ↔ impl); no other AuthRepository
  implementations exist. Functions verified with a real `tsc` strict compile
  (exit 0). CI remains the Android compile gate.
```
