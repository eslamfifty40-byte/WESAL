# REVIEW — Round 3, Pass 1, Domain A (rules / send / calls / App Check)

Reviewer pass over working tree vs commit `6a02bef`. Intent docs: ROUND3_SEND_CALLS.md,
FIXLOG_R3_A.md. Static checks only; CI (incl. the new unit tests) is the compile gate.

## VERDICT: PASS WITH ONE CRITICAL FIX APPLIED BY THIS REVIEW

The round-3 implementation is correct in ChatRepositoryImpl, WebRtcCallManager,
WesalApplication (App Check) and the test suite. The rules change, however, shipped
with a **privilege-escalation hole** in its headline feature (see Finding 1). The hole
is closed by two small guards I applied directly to `firestore.rules` (below). With
those guards, the domain is sound.

---

## Finding 1 — CRITICAL (FIXED by reviewer): numericId exemption was spoofable

`isNumericIdSuperAdmin()` exempts a caller from `isCurrentlyBanned()` when their own
user doc's `numericId` is 10001/10002. But in the pre-fix tree:

- `numericId` was **not** in the owner-update protected key list, and the frame
  carve-out does not restrict it → any signed-in user could merge-update their own
  doc with `numericId = '10001'` in one write.
- The users **create** rule restricted only isVerified/verifiedByUid/
  deletedPermanent/isBanned — a fresh doc could be created already claiming
  `numericId = 10001`.

Effect: any user — including one an admin had just banned — could make themselves
**permanently ban-proof at the rules level** (the ban gate guards chats, messages,
groups, stories, calls and candidates), defeating the entire server-side ban system
with a one-field self-write. Before round 3, rules never read `numericId` for any
decision, so this escalation is new with the exemption. (Client-side, numericId
10001/10002 also drives admin badges/labels in AdminVerify, ContactsViewModel,
InviteLandingScreen and NewChatContactsScreen — social-engineering value on top.)

### Fix applied (firestore.rules, 2 hunks, balance re-verified 89/89, 405/405, 27/27)

1. **Create rule**: added
   `!('numericId' in request.resource.data && request.resource.data.numericId in [10001, 10002, '10001', '10002'])`.
   Safe because the client NEVER creates a skeleton with numericId in the initial
   map (`AuthRepositoryImpl.ensureUserSkeletonExists` — `newUserMap` contains no
   numericId; allocation is always a follow-up merge write).
2. **Owner-update, non-super-admin arm**: added a diff-based guard —
   numericId may be affected only when the post-update value is NOT an admin id:
   `!affectedKeys().hasAny(['numericId']) || !(request.resource.data.get('numericId','') in [10001, 10002, '10001', '10002'])`.

### Why the fix cannot break legitimate flows (all verified in client code)

- **First assignment / legacy repair** (`allocateUniqueNumericId`,
  AuthRepositoryImpl:389–468): writes a random candidate (10000..1000000, non-admin
  in effect — admin values are already taken and collision-checked via the
  wesal_id_index transaction / whereEqualTo probe) into a doc whose numericId is
  blank/invalid. New value is not an admin id → guard passes.
- **Owner repair writes** (AuthRepositoryImpl:393–399 and :693–702): set numericId
  to the admin constants, gated client-side on the doc/resolved email equalling
  `Constants.SUPER_ADMIN_EMAIL` / `SECONDARY_ADMIN_EMAIL`. Those constants are
  exactly `eslamfifty40@gmail.com` / `tbtbttbbt7@gmail.com` — the same two emails
  rules-level `isSuperAdmin()` trusts (plus the two hard-coded uids and the
  console-only `super_admins` collection, `allow write: if false`). So whenever
  those flows can fire, the write goes through the unrestricted `isSuperAdmin()`
  arm of the update rule, not the guarded arm.
- **Owner editing his own profile**: numericId unchanged → not in affectedKeys →
  guard passes trivially.
- Moderator branch is field-scoped and never included numericId; super-admin
  branch is unconditional. No other write path exists.

Residual note: the exemption itself still trusts a client-writable-at-creation
field for PRE-EXISTING docs — i.e. if a user had already spoofed numericId before
these rules deploy, the guards stop future spoofing but do not clean the stored
value. A one-time console audit of docs with numericId 10001/10002 (should be
exactly the two owner accounts) is recommended at deploy time.

## Finding 2 — Rules: hardened ban gate is correct

- **Real bans still deny**: `UserRepositoryImpl.banUser` (:2545–2555) always writes
  `banType` ("PERMANENT"/"TEMPORARY") alongside `isBanned`. Permanent →
  `banType == 'PERMANENT'` arm denies. Temporary → `banExpiresAt` is a Long (number)
  in the future → numeric arm denies; once passed → allows. ✔
- **`is number` syntax is valid** Firestore rules (type-check operator; `number`
  covers int/float). The comparison is unreachable for Timestamp/String values, so
  the round-1 evaluation-error lockout cannot recur. Missing field → `.get(..., 0)`
  → `0 is number` is true but `0 > now` is false → no deny. ✔
- **Legacy divergence (documented, accepted)**: a pre-banType permanent ban
  (isBanned=true, banExpiresAt=0, no banType) no longer denies in rules; the client
  (MainViewModel:106/132) still treats it as active. Every current client ban flow
  writes banType, so this only affects ancient docs — the intended trade-off.
- **`isNumericIdSuperAdmin()` read safety**: `isSignedIn() && exists(...) && get(...)`
  — `&&` short-circuits, so `get()` never runs on a missing doc; mid-registration
  writes by a brand-new user simply evaluate to "not exempt", no error. The added
  exists+get is on the same users/{uid} path `isCurrentlyBanned()` already fetches,
  so no new document-access class is introduced. ✔
- Users create/update otherwise unchanged by round 3 except Finding 1's guards and
  the referral-field handling (see tree note below).

## Finding 3 — ChatRepositoryImpl: OK

- `buildFallbackUser`: all 18 named arguments exist on `WesalUser` with matching
  types (verified against WesalModels.kt: uid/email/phoneNumber/displayName/
  publicId/numericId/photoUrl/coverUrl/publicKey/isBanned/banType/banReason/
  banExpiresAt:Long/hiddenFromSearch/deletedAt:Long/deletedPermanent/isOnline/
  lastSeen:Long). ✔
- `coerceEpochMillis`: Number → as-is; `com.google.firebase.Timestamp` →
  `toDate().time` (correct seconds→millis handling — a Timestamp is an instant, so
  this is a true epoch-millis conversion, not a raw seconds value); Date → time;
  numeric String → parsed; else null. ✔
- `isBanClearlyActive` mirrors the hardened rules semantics (PERMANENT
  case-insensitive, or readable future expiry; malformed/missing never blocks). ✔
- All three send gates (`getOrCreateDirectChat`, `sendTextMessage`,
  `sendMediaMessage`) now use `isSelfClearlyBanned(myUid)`; genuinely banned users
  (permanent or unexpired timed) are still refused with the same Arabic messages;
  peer-side checks untouched. `me` is still used after each gate (senderName /
  blocked-users), so no dead-variable breakage. Minor cost: one extra own-doc
  `get()` per send — correctness over cache, acceptable.
- REST fallback error composition is pure string concatenation with `?: ""`
  fallbacks — cannot throw; the `check(...)` still throws IllegalStateException
  with the enriched message. One cosmetic note: on an SDK *timeout*,
  `sdkError` records the TimeoutCancellationException caught by the inner
  `runCatching`, so the appended "original error" may name the timeout — the
  message already leads with "SDK timeout", so it stays truthful. No change made.

## Finding 4 — WebRtcCallManager + TurnUrlParser: OK

- `TurnUrlParser.parse` splits on `Regex("[,;\\s]+")` (verified raw source bytes:
  Kotlin-escaped `\\s` → regex whitespace class — does NOT split on the letter 's'),
  trims, drops empties, normalises, dedupes post-normalisation.
- Edge cases verified: empty/blank secret → empty list; **STUN-only secret →
  `turnUrls` empty → `_turnConfigured` false** (assignment at :166 uses the
  post-validation filtered list); `turns:host:5349?transport=tcp` and
  `turn:host:3478?transport=udp` contain no whitespace → query strings survive
  intact; bare host gets `turn:` prepended; `://` entries kept verbatim (and a
  `turn://…` entry counts as TURN in `isTurnUrl` — harmless: that form is not a
  real coturn format and the value comes from the owner's own secret).
- Consumers of `turnConfigured` (CallActivity hint, ICE-restart log) unaffected in
  shape — the flag is now simply truthful.
- `ensureFactory()`: the `runCatching` wraps the full original construction in the
  original order (initialize → EGL encoder/decoder → JavaAudioDeviceModule →
  builder), assigns the factory only on success, and on failure logs + sets
  `_sessionError` and returns; `startSession` then clears and re-sets
  SESSION_ERROR_GENERIC via its existing null-factory branch, so the visible-end
  path fires either way. Not a coroutine context — no CancellationException
  concern. ✔

## Finding 5 — TurnUrlParserTest: OK

All 9 tests assert real behaviour and were traced line-by-line against the
implementation (blank input, bare-host prepend, verbatim schemed/`://`/stun
entries, comma/semicolon/newline/tab/space splitting, the space-separated
regression, dedupe after normalisation, `?transport=udp` preservation, `isTurnUrl`
recognition incl. uppercase scheme, STUN-only ⇒ no TURN). JUnit4 imports and
package match the existing test pattern. No vacuous assertions found.

## Finding 6 — WesalApplication App Check hunk: OK

The DEBUG early return is gone; DEBUG installs `DebugAppCheckProviderFactory`,
release installs Play Integrity — release behaviour byte-identical to before. The
artifact was already wired (`debugImplementation(libs.firebase.appcheck.debug)`,
build.gradle.kts:159), so no dependency change was needed. Owner-side caveat
(already in FIXLOG_R3_A): if console enforcement is on, the debug token printed to
logcat must be registered in the console or debug requests stay denied.

## Tree note for the coordinator (pass 2 please re-verify)

The working tree MOVED during this review: the users-update block now carries a
"Referral stamp carve-out" (set-while-empty) in place of Impl A's
protected-list approach for `referredByUid`/`referredByNumericId` — applied by a
concurrent round-3 agent after FIXLOG_R3_A was written (the fixlog's claim that
those fields sit in the protected list is stale; the carve-out is in fact the
correct shape, since the client stamp is a post-create owner merge-update that a
blanket protection would have denied). My Finding-1 guards were applied against
the CURRENT tree and coexist with that carve-out (verified: both present, rules
balance 89/89 braces, 405/405 parens, 27/27 brackets). Pass 2 should diff the
rules file once all parallel batches have settled.

## Static verification performed

- Rules balance after my edits: 89/89 braces, 405/405 parens, 27/27 brackets.
- Brace/paren/bracket balance (string/comment-stripped): ChatRepositoryImpl
  318/1130/35, WebRtcCallManager 203/397/1, WesalApplication 41/135/3,
  TurnUrlParserTest 11/57/0 — all zero-net.
- Client/rules cross-checks: Constants admin emails == rules super-admin emails;
  banUser always writes banType; skeleton create never carries numericId;
  super_admins writes are `if false`.
