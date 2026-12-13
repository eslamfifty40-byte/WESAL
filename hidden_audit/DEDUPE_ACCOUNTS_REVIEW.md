# No-Duplicate-Accounts — Audit + Build Review

**Owner rule (2026-11-28 12:39):** one person = one account = one numeric ID. If someone already
registered registers again by any method, the system must recognize them and NOT mint a new
account or ID — route them to their original account.
**Trigger case:** Esraa Shoaib — real account 99999 existed; a fresh registration produced a
second account with ID 234548.
**Branch:** `dedupe-accounts` from main 87fddf1 (r17). **Commit:** dddd54e. **NOT merged, NOT published.**
**Files changed (3):**
- `WesalAndroid/app/src/main/java/com/wesal/messenger/data/repository/AuthRepositoryImpl.kt` (all wiring)
- `WesalAndroid/app/src/main/java/com/wesal/messenger/core/util/AccountDedupeLogic.kt` (NEW — pure decisions + copy)
- `WesalAndroid/app/src/test/java/com/wesal/messenger/AccountDedupeLogicTest.kt` (NEW — 10 tests)

---

## 1. Audit findings per path (state BEFORE this build)

### 1.1 Phone sign-up / sign-in ordering — the core hole
- `sendPhoneOtp` called `phoneLoginIdToken()`, which **creates (or replaces the session with) a
  NEW Firebase Anonymous user at SEND time** — before any client-side check of who the number
  belongs to.
- The Supabase `send-phone-code` Edge Function performs **no registry-binding check** (rate
  limits only).
- `verify-phone-code` DOES reject with **409 `phone_in_use`** when the number is bound to a
  different uid — checked after code validation, **before** consuming/binding (line ~134 of the
  function). The client mapped it to «الرقم ده مربوط بحساب تاني».
- **Orphan leak:** on verify failure the anonymous session was LEFT signed in; cleanup depended
  on the user backing out (`abandonPhoneLoginSession` — sign-out only, never deletes the Auth
  user). A rejected duplicate therefore left an orphan anonymous Auth user + a live session.
- After a successful verify, `ensureUserSkeletonExists` minted the user doc + numeric ID with
  **no ownership check of any kind**.

### 1.2 Why the trigger case (99999 → 234548) was NOT preventable client-side
Esraa's 99999 doc held **no registry row, no phoneHash, no phone number** — only a fabricated
legacy `isPhoneVerified=true` flag. Her fresh registration was therefore the FIRST real
verification of her number; the registry legitimately bound the number to the new account.
There was **no client-side evidence anywhere** linking her number to 99999. This build prevents
every duplicate where evidence exists (registry binding, Firestore claim, email doc); the
no-evidence state needs the server-side follow-up in §4.2. (Separately, the parent run freed
her number from the 234548 binding on 2026-11-28 12:47; she re-verifies inside 99999 to restore.)

### 1.3 Numeric ID issuance
- Primary path `allocateUniqueNumericId` IS transactional via `wesal_id_index` (tx reads user
  doc + index doc; collision → retry, 16 attempts). Repo `firestore.rules` (~line 272) allows
  `wesal_id_index` create/update for any signed-in user.
- **Hole (a):** on PERMISSION_DENIED the loop kept retrying the doomed transaction up to 16
  times before falling back (waste, not a correctness bug).
- **Hole (b) — the real one:** the PERMISSION_DENIED fallback was a non-transactional
  query-then-set (race window), and the **final fallback wrote a completely UNCHECKED random
  candidate** — it could mint an already-issued ID to a second account. Candidate space:
  `WesalIdUtils.generateRandomNumericCandidate()` = 10000..1000000.
- Admin emails bypass allocation by design (`SUPER_ADMIN_EMAIL` → 10001,
  `SECONDARY_ADMIN_EMAIL` → 10002).
- `completeUserProfile` also calls allocate (bounded 8s, result ignored) when the stored ID is
  invalid — inherits whatever allocate does.

### 1.4 Email / Google
- **No cross-uid email check existed anywhere** before minting a doc/ID. A person with a Google
  account who later signed up with email+password (or vice versa via a second Auth identity)
  got a second doc + second numeric ID silently.
- Ban-by-email-identifier (`isIdentifierBanned`) IS checked pre-skeleton on Google/email paths.
- Deleted-account tombstones carry `deletedAt` / `deletedPermanent` on the user doc.

### 1.5 Existing ownership stance mirrored
`reserveUniquePhone` (profile completion) already claims the `phone_uniqueness` lock
transactionally and rejects public-phoneHash conflicts — the codebase already treats Firestore
claims as ownership evidence. The new checks use exactly those two evidence sources plus the
Supabase registry (`SupabasePhoneClient.findVerifiedPhonesByHashes`, which returns null on
lookup failure and an empty map on a successful no-match — enabling fail-open pre-checks).

### 1.6 Error surfacing contract
`ErrorCopy.friendly()`, `mapSparkAuthMessage`, and `mapSupabasePhoneError` all pass authored
Arabic `IllegalStateException` messages through verbatim — so the new
`AccountAlreadyExistsException : IllegalStateException` surfaces its copy exactly, with no UI
changes needed.

### 1.7 Pre-existing caveat (NOT created by this change — flagged for the owner)
Phone accounts are anonymous-auth with **no re-entry credential**: `WesalCredentialVault`
stores only email/password. Losing the anonymous session (sign-out + new `signInAnonymously`,
cleared data, new device) changes the uid and strands the registry binding — verify then fails
`phone_in_use` and the user **cannot get back into their own phone account**. No
`linkWithCredential` exists anywhere. This needs the server-side rebind/recovery policy in
§4.1. This build does not worsen it (checks are evidence-based and fail-open).

---

## 2. What was implemented

### 2.1 Phone login (`sendPhoneOtp` / `verifyPhoneOtpAndSignIn`)
- New gate `assertPhoneLoginNotDuplicate(normalized, atVerifyTime)` runs:
  - at **send time, BEFORE `phoneLoginIdToken()`** — a rejected duplicate never creates or
    replaces a session and never burns a code send;
  - again at **verify time, BEFORE the backend verify call** — a binding/claim that appeared
    (or was missed) in between still stops the flow before anything is minted.
- Evidence, in order: (1) Supabase registry binding for the number's sha256 hash
  (`registryBoundUidForPhone`, bounded 8s, fail-open null); (2) Firestore claims —
  `phone_uniqueness` lock owner + any user doc with the same `phoneHash`
  (`isPhoneClaimedByAnotherAccount`, bounded 6s, fail-open false).
- Outcomes: bound/claimed by a **different** uid → discard the flow's anonymous session (see
  below) + `AccountAlreadyExistsException(«الرقم ده مسجل بحساب موجود — سجل دخولك بحسابك
  الأصلي»)`. Bound to the **current session's** uid → at send time: «الرقم ده مسجل بحسابك
  الحالي» (the already-signed-in account owns it; the phone-login form is the wrong door);
  at verify time: **proceed** (the session IS the account being built — this is also what lets
  the Esraa-restore flow re-bind her number inside 99999 once the old binding is freed…
  note: after freeing, her number is simply unbound, which also proceeds).
- **Orphan cleanup** `discardPhoneLoginAnonSession()`: only when the current user is anonymous
  AND its uid equals the uid this flow created (`phoneLoginAnonUid`). Clears the flow's session
  fields, tries `currentUser.delete()` (bounded 5s — the user was created seconds ago, so no
  recent-login barrier), falls back to `auth.signOut()`. A session the flow did not create is
  never touched.
- **Race backstop:** if the backend verify still returns `phone_in_use` (binding landed between
  pre-check and verify — the backend checks before consuming the code, so nothing was bound),
  the anon session is discarded and the same account-exists message is thrown.

### 2.2 Mandatory gate / signed-in verify (`sendPhoneOtpForCurrentUser` / `verifyPhoneOtpForCurrentUser`)
- Send: registry-only pre-check — bound to a DIFFERENT uid → account-exists message before a
  code is sent. Bound to THIS uid or unbound → proceed exactly as before. (Deliberately no
  Firestore claim check here: a signed-in account verifying its own number must not be blocked
  by its own doc's phoneHash/lock.)
- Verify: backend `phone_in_use` now surfaces the account-exists message instead of the generic
  binding error. The signed-in session is left untouched (it is a real account).

### 2.3 Email / Google (`ensureUserSkeletonExists` create branch + `signUpWithEmail`)
- New gate `assertEmailNotRegisteredToAnotherAccount(uid, email)` runs **only on the doc
  creation path**, before `userRef.set(...)` and before any numeric ID is allocated:
  queries `users` by email (typed form + lowercase form — Firestore equality is case-sensitive;
  limit 5 each; bounded 4s per query; fail-open), builds matches excluding tombstones
  (`deletedAt > 0` or `deletedPermanent`), and if a LIVE doc with the same email exists under a
  different uid → `auth.signOut()` (mirrors the existing deleted-doc branch) +
  `AccountAlreadyExistsException(«البريد ده مسجل بحساب موجود — سجل دخولك بحسابك الأصلي»)`.
- Exempt: blank email (phone path) and the two admin emails (identity-pinned by Constants;
  fixed IDs governed by the admin gates).
- Existing-doc path is untouched: normal sign-ins (all methods) never see this gate.
- `signUpWithEmail`: on `AccountAlreadyExistsException` from the skeleton, the Auth user created
  seconds earlier is deleted (bounded 5s, best-effort) before the error surfaces — no
  credential shell remains. (Even if the delete fails, that Auth user can never obtain a doc or
  ID: any later sign-in re-enters the create branch and is blocked again.) The Google path does
  NOT delete the Auth user (it is the person's real Google identity; the gate's sign-out is the
  cleanup).

### 2.4 Numeric ID issuance (`allocateUniqueNumericId`)
- Transactional `wesal_id_index` claim: unchanged as the primary path.
- PERMISSION_DENIED now **breaks the tx loop immediately** (sets `indexRulesMissing`, exits).
- Fallback hardened: each candidate is (1) checked free by query, (2) written with a
  **server-acknowledged** `set().await()` (bounded 6s — was the queued `awaitQueued()`), and
  (3) **confirmed by a re-query**; if a different-uid doc now holds the candidate, the claim
  yields and tries a fresh candidate (the next successful claim overwrites our doc).
- **The blind final fallback is REMOVED.** On total exhaustion the function throws
  `IllegalStateException(«تعذر إنشاء رقم وصال فريد دلوقتي — حاول مرة أخرى»)`. Callers wrap
  allocation in `withTimeoutOrNull` (create branch 5s, existing-doc branch 5s,
  completeUserProfile 8s), so the practical effect is: skeleton may be created without an ID
  and allocation retries on a later sign-in for the SAME account — never a duplicate mint.
- `ensureActive()` guards added at both loop heads: `runCatching` would otherwise swallow the
  callers' timeout `CancellationException` and keep looping.

### 2.5 Pure logic + tests
`AccountDedupeLogic` holds the copy constants, the registry-binding classification
(PROCEED / BOUND_TO_SELF / BOUND_TO_OTHER), `isPhoneInUseError`, and the email-match decision;
`AccountDedupeLogicTest` covers the full matrix (10 tests, all in CI).

### 2.6 Explicitly NOT broken (verified by construction)
- Existing users' sign-in, all methods: gates run only on creation paths and phone-login
  send/verify; existing-doc skeleton path untouched; Stage 1 snapshot entry untouched.
- Mandatory phone gate: gate flow proceeds for unbound/own numbers exactly as before.
- Referral stamping: still happens in `completeUserProfile` / account creation for genuinely
  new accounts; rejected duplicates never reach it.
- Package name, Firebase project, `google-services.json`: untouched. No new dependency.

---

## 3. Overlap notes (parallel branches from the same base 87fddf1)
- **This branch touches ONE production file**: `AuthRepositoryImpl.kt` (+ 1 new util + 1 new
  test). No signup screens were modified.
- **failover-stage2** plausibly also touches `AuthRepositoryImpl.kt` / repository files and
  `AdminVerificationScreen.kt` — expect a **textual merge conflict in AuthRepositoryImpl.kt**
  when both land; the changes are in disjoint regions (this branch: phone OTP functions,
  skeleton create branch, `signUpWithEmail`, `allocateUniqueNumericId`, imports; Stage 2:
  message-plane code), so the merge should be mechanical.
- **r18-fixes** touches CallActivity / ChatDetailViewModel / SettingsScreen /
  AdminVerificationScreen / NewChatContactsScreen — **no overlap** with this branch.

---

## 4. What client-side CANNOT enforce — exact server-side follow-ups

### 4.1 Phone-account recovery / rebind policy (pre-existing hole, now the top follow-up)
Phone-only accounts have no re-entry credential. If the anonymous session is lost, the uid
changes and the registry binding permanently locks the owner out of their own number.
**Needed:** an owner-approved policy implemented in the Supabase `verify-phone-code` function,
e.g.: after a successful OTP proof for a number bound to uid A, if the requesting uid B
presents the code AND uid A's user doc shows no linked credential (no email/password provider)
and no recent activity, rebind `verified_phones.firebase_uid` A → B and return a flag so the
client can surface «تم استرجاع حسابك». Any policy here is a security trade-off (OTP possession
= identity proof) and needs the owner's explicit approval before building.

### 4.2 No-evidence duplicates (the exact Esraa trigger state)
If the original account's doc carries no phoneHash/number and the number was never verified,
no client check can connect a fresh registration to it. **Needed:** a server-side verify-time
cross-check in `verify-phone-code`: before binding, look up Firestore `phone_uniqueness` +
user docs by phoneHash (service account) — the function currently consults only the registry.
Additionally, a one-time backfill that stamps phoneHash onto legacy docs from any trustworthy
source would shrink the no-evidence population. (The client-side Firestore claim check in this
build covers the same evidence for the phone-login path, but only fail-open and only where
rules permit the reads; the function is the authoritative place.)

### 4.3 Cross-uid account merging (email/Google duplicates)
The client can only block + message. A real merge needs a server function (Admin SDK /
service role) that: verifies both identities belong to the same person (OTP to the bound
number + sign-in proof for the email identity), picks the surviving uid (the one holding the
numeric ID / registry binding), re-points chats/contacts/docs, retires the duplicate doc as a
tombstone with `mergedIntoUid`, and deletes the duplicate Auth user. **Do not fake this
client-side.**

### 4.4 Same-instant email race
Two sign-ups with the same email in the same instant can both pass the doc check before either
writes. Closing it needs a transactional email claim (an `email_uniqueness` index collection
claimed in the same style as `wesal_id_index`, or a server-side create hook). The numeric-ID
side of that race is already closed by the transactional index claim.

### 4.5 `send-phone-code` early rejection (optimization, optional)
The function could check the registry binding at SEND time and return `phone_in_use` before
sending a code (saves Zavu sends). The client pre-check in this build already prevents the
common case; the function change is defense-in-depth only.

---

## 5. Verification
- Static review of the full diff (this file's §2 was written against it line by line).
- CI: GitHub Actions run for dddd54e — see the delivery summary (verified via direct
  `gh run view`, never `gh run watch | tail`).
- NOT device-tested (no build published, per instructions). The owner's device verdict remains
  the gate when this is merged into a release round.
