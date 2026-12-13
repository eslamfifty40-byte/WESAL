# FIXLOG R5 — Android client rewire: Firebase phone callables → Supabase phone backend

Date: 2026-11-27. Base: working tree at HEAD d4d0367 (rounds 1–4 + round-4 phone
client, uncommitted Supabase backend under `WesalAndroid/supabase/`).
Nothing committed or pushed. Repo-root Sabq files untouched.
Contract source: `hidden_audit/FIXLOG_SUPABASE_BACKEND.md` (deployed:
`https://wqfoeyxwofkabcpdvzzb.supabase.co`, functions ACTIVE v1,
verify_jwt=false). Replaced design source: `hidden_audit/FIXLOG_R4_PHONE.md`.

## Rules finding (task step 2) — self-stamping IS allowed; stamp implemented

Checked the deployed-variant rules in `WesalAndroid/firestore.rules`
(the live deploy is the fallback variant; it differs from the repo file only
in the groups hardening — the users block below is identical in both):

- `users/{userId}` owner update arm: the protected-keys list
  (`hasAny([...])` denial) covers verification fields, `frameUrl`, neon
  fields, `adminPermissions`, ban fields, `warningsCount`, hidden-from-search
  fields and `grantedFrameIds` — it does **NOT** include `phoneNumber`,
  `isPhoneVerified` or `phoneHash`. Owner self-write of those three fields
  is allowed.
- `users/{userId}/private/{docId}`: `allow read, write, delete: if
  isOwner(userId) || …` — owner-writable.
- `phone_uniqueness/{pHash}`: `allow create, update, delete: if
  isSignedIn()` — writable.

Decision: after a successful Supabase verify, the client DOES best-effort
stamp Firestore, mirroring exactly what the old `verifyPhoneCodeForCurrentUser`
callable wrote server-side (see `stampVerifiedPhoneInFirestore` below). The
Supabase registry remains the sole authority everywhere (gate + discovery);
the stamp is a display/consistency mirror and never fails a verification.

## Files changed

### New
- `data/repository/SupabasePhoneClient.kt` — `@Singleton` HTTPS client in the
  app's existing style (HttpURLConnection + org.json, mirroring
  `FirestoreRest.kt`; **no new dependency** — the app has no Retrofit/OkHttp
  on its compile classpath). Surface:
  - `sendPhoneCode(phone, idToken): String` (channel) /
    `verifyPhoneCode(phone, code, idToken): String` (phoneHash) — POST to
    `/functions/v1/…` with `Authorization: Bearer <anon key>` +
    `apikey: <anon key>`; the Firebase ID token travels in the JSON body,
    per the contract.
  - `fetchVerifiedPhoneForUid(uid): SupabaseVerifiedPhone?` — PostgREST gate
    read; failures collapse to null (fail-closed for gate/heal callers).
  - `findVerifiedPhonesByHashes(hashes): Map<hash, row>?` — PostgREST batch
    read; **null only on lookup failure**, empty map = successful "nobody"
    (callers need the distinction for error surfacing).
  - `SupabasePhoneException(errorCode, message)` carries the contract's
    stable error codes; CancellationException is never swallowed.

### Modified
- `core/util/Constants.kt` — `SUPABASE_BASE_URL` + `SUPABASE_ANON_KEY`
  (public client values from the backend fixlog; the anon key is public by
  design, RLS is the protection).
- `core/util/PhoneOtpLogic.kt` — header comment updated to the Supabase
  backend; NEW pure `arabicMessageForErrorCode(code, serverMessage,
  fallback)`: explicit map for every deployed code
  (`delivery_failed` → «تعذر إرسال الكود حالياً — حاول مرة أخرى بعد شوية»,
  `rate_limited_resend`/`rate_limited_hourly`, `code_expired`,
  `invalid_code`, `too_many_attempts`, `code_not_found`, `phone_in_use` →
  «الرقم ده مربوط بحساب تاني», `invalid_phone`, `invalid_code_format`,
  `session_mismatch`, `unauthenticated`, `server_error`) using the exact
  Arabic strings the phone screens already showed (the backend returns the
  same strings); unknown codes pass an Arabic server message through
  verbatim, else the caller's fallback.
- `domain/repository/WesalRepositories.kt` (AuthRepository) —
  `sendPhoneOtp` re-documented as the LOGIN send; NEW
  `sendPhoneOtpForCurrentUser` (gate send, current uid's token); NEW
  `isPhoneVerifiedInRegistry(uid)`; NEW `abandonPhoneLoginSession()`;
  `verifyPhoneOtpAndSignIn` / `verifyPhoneOtpForCurrentUser` re-documented
  for the registry design; `currentUserPhoneNumber` doc updated for the
  session fallback. No signatures removed; `UserRepository` untouched.
- `data/repository/AuthRepositoryImpl.kt` —
  - Constructor: `FirebaseFunctions` param REMOVED (its only uses were the
    three phone callables — grep-verified), replaced by
    `SupabasePhoneClient`. The `FirebaseFunctions` /
    `FirebaseFunctionsException` imports went with it. `setUserBanState`
    (UserRepositoryImpl) and `changeGroupMembership` (GroupRepositoryImpl)
    callables + fallbacks are untouched, as is the DI provider.
  - `phoneFunctionCall` → `phoneBackendCall` (same 50s bound);
    `mapPhoneFunctionError` → `mapSupabasePhoneError` (delegates to
    PhoneOtpLogic's code map).
  - Session state: `phoneLoginAnonUid`, `phoneLoginPreviousUid`,
    `sessionVerifiedPhoneUid/E164` (all `@Volatile`).
  - `phoneLoginIdToken()`: the login flow's token source — signed-out →
    `signInAnonymously()`; already anonymous → reuse; a non-anonymous
    session active (add-account) → remember it as previous and let
    `signInAnonymously()` replace it (the replacement the old custom-token
    sign-in did at verify time, moved to send time because the backend
    binds the challenge to the token's uid).
  - `sendPhoneOtp` = login send (phoneLoginIdToken);
    `sendPhoneOtpForCurrentUser` = gate send (currentIdToken, fresh
    force-refreshed token).
  - `verifyPhoneOtpAndSignIn`: NO custom token anymore — the anonymous
    phone-login session IS the account. Verify → same ban gates as before
    (`bannedPhoneIdentifierReason`, then `assertUserNotBannedOrSignOut`) →
    `clearActiveSessionForSwitch(previousUid)` for the add-account
    replacement → session verified-phone record → the EXISTING
    `ensureUserSkeletonExists(phoneVerified = true, provider = "phone")`
    (stamps phone + isPhoneVerified + phoneHash + uniqueness lock as
    before) → cached startup state + post-auth tail. Return = needsSetup.
  - `verifyPhoneOtpForCurrentUser`: verify → session record →
    `stampVerifiedPhoneInFirestore(uid, phone, phoneHash)` — best-effort,
    bounded (10s), fail-silent mirror: `users/{uid}` merge
    {phoneNumber, isPhoneVerified=true, phoneHash};
    `users/{uid}/private/info` merge {phoneNumber, isPhoneVerified=true,
    updatedAt}; `phone_uniqueness/{phoneHash}` no-steal transaction
    {uid, updatedAt} (same rule as the heal).
  - `currentUserPhoneNumber`: Auth phone first, else the session-verified
    number when it belongs to the current uid (restores profile setup's
    verified-number prefill/«رقم موثّق» marker for phone-login accounts,
    whose Auth user has no phone).
  - `healMissingPhoneHash(uid)` — signature changed (rawPhone/verified
    params dropped): now gated on REGISTRY presence for the uid, and the
    stamped hash is the registry row's own canonical phoneHash (+ the same
    phone_uniqueness mirror). Call site in `ensureUserSkeletonExists`
    updated: the old `(phoneVerified || existingVerified)` precondition is
    gone (the heal self-gates on the registry); blank-hash + stored-phone +
    not-hidden conditions kept. The doc-based re-stamp inside the same
    branch is unchanged.
  - Stale comments referencing the callables (skeleton lock, re-stamp,
    completeUserProfile) reworded to the registry design.
- `data/repository/UserRepositoryImpl.kt` — constructor gains
  `SupabasePhoneClient` (Hilt @Binds, no manual constructions exist).
  `findUsersByPhoneHashes` reworked, same signature/semantics:
  - Per 30-hash chunk: (1) Supabase registry lookup → hydrate each
    `firebase_uid`'s Firestore doc via the existing `getDocCachedOrServer`
    and apply the UNCHANGED privacy/ban/hidden/secondary-admin filters
    (`requireVerified = false` — a registry row is proof by construction);
    (2) legacy fallback over the hashes the registry missed — the existing
    `users.phoneHash` whereIn + `phone_uniqueness` doc-id fallback, now
    with `requireVerified = true` (those stamps are owner-writable, so the
    doc must itself say isPhoneVerified).
  - Failure accounting: a chunk counts as failed only when BOTH the
    registry lookup AND the Firestore primary failed (the registry is
    authoritative; its success alone is a complete answer). The
    total-failure throw («تعذر التحقق من جهات الاتصال…») is preserved.
  - Round-3/4 phonebook behaviour (normalization, candidate hashes,
    duplicates sweep, «سجّلوا من خلالي») lives in the callers/helpers and
    is untouched.
- `presentation/MainViewModel.kt` — the gate now consults the registry:
  - `isGateVerified(uid, docVerified)`: doc mirror → session cache →
    bounded (6s) registry check; positives cached in `registryVerifiedUid`
    for the session (no re-query per start).
  - `resolveInitialRouteFast` uses it for the VerifyPhone/Home decision.
  - `observeBanAndProfileStatus`: doc-verified or session-cached → Home;
    otherwise VerifyPhone + `recheckRegistryInBackground(uid)` — throttled
    (1/uid/20s) background registry re-check that lifts the gate when a
    verification lands elsewhere or the mirror stamp failed (the observer
    re-emits on presence heartbeats, so the throttle ticks while the gate
    is foregrounded). No-back-exit + sign-out behaviour unchanged (NavHost
    untouched).
- `authentication/VerifyPhoneViewModel.kt` — `sendCode()` now calls
  `sendPhoneOtpForCurrentUser` (the gate must bind the challenge to the
  signed-in account, not a phone-login session); class/init comments
  updated. Verify path unchanged (`verifyPhoneOtpForCurrentUser`).
- `authentication/AuthViewModel.kt` — `verifyPhoneOtp` comment updated to
  the anonymous-session design; NEW `abandonPhoneLoginSession()` delegating
  to the repository. `verifiedPhoneE164()` unchanged (rides the
  `currentUserPhoneNumber` session fallback).
- `authentication/PhoneLoginScreen.kt` — the add-account back arrow now
  calls `viewModel.abandonPhoneLoginSession()` before
  `onCancelAddAccount()`: backing out after a code request signs out the
  anonymous phone-login session, returning the app to a clean signed-out
  state (the replaced account remains in the saved-accounts list for
  one-tap re-entry — `clearUserSessionState` preserves saved accounts).

### Tests
- `app/src/test/.../PhoneOtpLogicTest.kt` — all 7 existing tests untouched;
  4 test methods ADDED for `arabicMessageForErrorCode` (delivery_failed's
  dedicated message regardless of server wording; the known-code map;
  Arabic server-message passthrough for unknown codes; English/missing
  message → fallback). No other test files reference the changed surface
  (grep-verified); no fake AuthRepository/UserRepository implementations
  exist in tests, so the interface additions break nothing.

## Design notes / behaviour deltas the parent should know

1. **Phone-login identity**: a phone-only account is a Firebase Anonymous
   auth user whose uid owns the registry row. Anonymous sessions persist
   on-device, so a returning phone user on the same device re-enters the
   same account (skeleton existing-doc branch → needsSetup=false). The app
   has NO Google-linking for anonymous users anywhere (grep:
   `linkWithCredential` — zero hits), so there was nothing to preserve
   there; linking a Google credential later would keep the uid by Firebase
   semantics if such a flow is ever added.
2. **Add-account timing change**: the session replacement that used to
   happen at verify (custom-token sign-in) now happens at SEND, because
   the backend binds the code challenge to the caller's uid. Covered by:
   `clearActiveSessionForSwitch(previousUid)` on verify success, and
   `abandonPhoneLoginSession()` on back-out.
3. **Abandoned login-mode session**: if a user requests a code on the plain
   login screen and kills the app, the anonymous session persists and the
   next launch routes to ProfileSetup (no doc yet) — completing setup with
   any number lands on the mandatory gate, which offers sign-out; no trap
   and no unverified entry.
4. **Gate fail-closed**: with the registry unreachable and no doc mirror,
   a complete-but-unverified account is held at the gate (same as the
   round-4 behaviour when the callable was unreachable); the gate screen
   itself needs network to verify anyway. A positive registry result is
   session-cached, so a proven user is never re-gated by a later outage.
5. **Discovery union**: registry matches are authoritative; legacy
   Firestore stamps still match as a fallback but now require the doc's
   isPhoneVerified (previously not checked in `considerUserDoc`) — a
   strictness increase aligned with the owner's verified-only rule, not a
   feature loss: no production account could ever complete the Firebase
   OTP flow (functions were never deployable), so no legitimately verified
   legacy stamp exists to lose.
6. **delivery_failed honesty**: while the Zavu sender is unconfigured
   (backend fixlog blocker #1), sends store the challenge server-side and
   return 503 delivery_failed; the client shows «تعذر إرسال الكود حالياً —
   حاول مرة أخرى بعد شوية» immediately — no infinite spinner (the 50s
   bound + the VM 60s ceilings still apply as backstops).
7. `PhoneAuthEvent` (legacy Firebase Phone Auth sealed interface in
   WesalRepositories.kt) remains as dead code, as in round 4.

## Static verification (no Android SDK in this VM)

- String/comment-aware delimiter balance: OK on all 11 touched/new files.
- Grep: zero remaining references to the phone callables
  (`sendPhoneCode`/`verifyPhoneCode*` as Firebase callables,
  `signInWithCustomToken`, `mapPhoneFunctionError`, `phoneFunctionCall`,
  any `functions` use in AuthRepositoryImpl). `setUserBanState` /
  `changeGroupMembership` call sites untouched.
- Call-site cross-check: every new interface method is implemented in
  AuthRepositoryImpl and called from exactly the intended consumers
  (VerifyPhoneViewModel, AuthViewModel/PhoneLoginScreen, MainViewModel).
- Contract fields used verbatim from the backend fixlog: `{phone,
  idToken}`, `{phone, code, idToken}`, response `channel` / `phoneHash`,
  error `{ok:false, error, message}`, PostgREST
  `verified_phones?select=…&firebase_uid=eq.<uid>` and
  `phone_hash=in.(…)` with `phone_hash,firebase_uid,phone_e164` columns.
- CI remains the compile gate, as in previous rounds.

---

## REVIEW CORRECTION (final review, 2026-11-27)

The line above claiming "the Supabase registry remains the sole authority everywhere
(gate + discovery)" overstates the shipped gate. What the code actually does
(MainViewModel.isGateVerified + observeBanAndProfileStatus): the gate is
registry-FIRST with two cache layers — the Firestore doc mirror (isPhoneVerified)
and session-cached registry positives. A user with a positive mirror is NOT
re-checked against the registry, by design: it is the anti-stranding layer for
Supabase outages/pauses (free project). Fail-closed applies to users with no
positive evidence anywhere (bounded 6s registry check, 20s-throttled background
recheck that auto-lifts the gate). Discovery is registry-first per chunk with a
legacy Firestore fallback that requires the doc's isPhoneVerified. Residual
surface, accepted for this architecture: the doc mirror fields are owner-writable
(not in the rules' protected-keys list), so a self-stamped mirror passes the gate;
the registry remains the only path that stamps NEW verifications. See
REVIEW_R5_FINAL.md §1e adjudication.
