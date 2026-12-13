# FIXLOG R4-C — Round-4 contacts fixes (M1 phoneHash heal, M2 tolerant ban parse, M3 honest lookup failure)

Implements the fix plan from `hidden_audit/ROUND4_CONTACTS.md`. Working tree also
contains the parallel round-4 A/B changes; none of their files were touched
(AuthRepositoryImpl.kt / UserRepositoryImpl.kt are Impl-C territory — the frame
heal from Impl B was already present in AuthRepositoryImpl.kt and is built upon,
not modified).

## M1 — phoneHash self-heal + ungated sign-in re-stamp (AuthRepositoryImpl.kt)

Root cause (report §1.4/§1.6, M1): Google/email accounts are created with
`phoneHash = ""`; the only reliable stamp is profile completion, and the
sign-in re-stamp in `ensureUserSkeletonExists` was gated on
`phoneVerified || existingVerified`, where `existingVerified`'s fallback
requires the doc to have NO email — so for every email-carrying account the
re-stamp never fired and a blank hash stayed blank forever.

Changes in the existing-doc branch of `ensureUserSkeletonExists`:

1. New read: `existingPhoneHash = snapshot.getString("phoneHash")`.
2. The `isPhoneVerified` marking is unchanged, but the `phoneHash` write was
   taken out of the verified gate. It now runs whenever
   `!hidePhone && effectivePhone.isNotBlank() &&
   (phoneVerified || existingVerified || existingPhoneHash.isBlank())` —
   i.e. whenever a phone number is present and the stored hash is blank,
   regardless of verification provenance; the verified path keeps its previous
   refresh behaviour (same normalize → sha256 expression as before).
3. New `healMissingPhoneHash(uid, rawPhone)` beside Impl B's
   `healMissingFrameStamp`, same pattern: `@Volatile` once-per-session-per-user
   guard, fire-and-forget in `appScope`, failures only logged. When the stored
   `phoneHash` is blank AND a phone number is present AND `hidePhoneNumber` is
   off (the privacy choice that deliberately blanks the hash wins — the heal is
   skipped then), it:
   - computes the hash via the completion path's canonical route —
     `PhoneUtils.normalizeToE164(phone)` then `PhoneUtils.sha256Hash(e164)` —
     identical inputs to the `completeUserProfile` stamp, so identical values.
     If the stored number cannot be normalized, the heal skips instead of
     writing a non-canonical hash (completion throws in that case; a silent
     heal must not invent a value no lookup candidate can equal);
   - writes a dedicated merge update containing `phoneHash` ONLY
     (`awaitQueued(8s)`), so it cannot be dragged down by an unrelated denied
     field in the batched sign-in update;
   - mirrors the `phone_uniqueness/{hash}` lock doc that `reserveUniquePhone`
     creates at completion (`{uid, updatedAt}` via transaction), so the
     contacts fallback lookup can find the account too — a lock already owned
     by a different uid is never stolen, and the ban/duplicate checks of
     `reserveUniquePhone` are intentionally NOT replicated (a heal must be
     silent and must never fail a sign-in).
   Call site sits next to the frame-heal call, after the batched update.

Effect: every affected account repairs itself on its next sign-in; no
migration, no change for accounts whose hash is already stored.

## M2 — tolerant ban parse in contact matching (UserRepositoryImpl.kt)

Root cause (report §5.1, M2): `toWesalUser` parsed
`banExpiresAt = getLong("banExpiresAt") ?: 0L` and
`isBanned = rawBanned && (banExpiresAt == 0L || now <= banExpiresAt)` — a
legacy doc whose expiry is missing or stored as a Timestamp/String read as a
PERMANENT ban, and `considerUserDoc` then dropped the user from contacts.

Changes:

- Two new pure, internal top-level helpers beside `toWesalUser` (no shared
  helper exists — ChatRepositoryImpl's equivalents are private members of that
  class, so they are mirrored locally and the fact is noted in the KDoc):
  - `coerceBanEpochMillis(raw: Any?): Long?` — Number → toLong, Timestamp →
    toDate().time, Date → time, String → trimmed toLongOrNull, else null.
  - `isBanClearlyActive(isBannedRaw, banTypeRaw, banExpiresAtRaw, nowMillis)` —
    positive-ban-only: flag must be Boolean true AND (banType is "PERMANENT"
    case-insensitively OR a readable expiry is strictly in the future).
    Missing/malformed expiry ⇒ NOT banned. Same semantics as firestore.rules
    `isCurrentlyBanned()` and `ChatRepositoryImpl.isBanClearlyActive`.
- `toWesalUser` now computes `banExpiresAt` via the coercer (still exposed on
  the model for display/admin use; 0L when unreadable, which no longer implies
  a ban) and `isCurrentlyBanned` via the helper on the RAW doc values.
  `considerUserDoc` consumes `user.isBanned`, so both of the task's named
  sites (the parse and the filter) are fixed by this one change.
- `hiddenFromSearch` / `hidePhoneNumber` drops in `considerUserDoc` were NOT
  changed — those are the target user's own privacy choices.

Compatibility note: MainViewModel's session ban gate
(`user.isBanned && (banType == PERMANENT || banExpiresAt == 0L || now <= expiry)`)
was not touched (out of scope) and stays correct, because the model's
`isBanned` is now already the positive verdict: PERMANENT and in-window
temporary bans still satisfy its second clause, and every stale/mis-typed ban
now arrives with `isBanned == false`.

## M3 — honest lookup failure (verified; no code change needed)

The mechanism the task asks for already exists end-to-end at HEAD (it landed
in an earlier round) — verified link by link rather than re-implemented:

- `UserRepositoryImpl.findUsersByPhoneHashes` tracks failed primary chunks
  (`failedPrimaryChunks`); `getQueryCachedOrServer` still swallows per-query
  errors to null, but when the match map is empty AND every chunk failed it
  throws `IllegalStateException` with a user-facing Arabic message ("تعذر
  التحقق من جهات الاتصال المسجلة على WESAL…") instead of returning an
  empty map indistinguishable from "no matches". (Nuance: if every primary
  chunk fails but the `phone_uniqueness` fallback still produces a match,
  the partial result is returned without an error — partial service is
  reported as partial results, not as total failure.)
- `ContactsViewModel.syncDeviceContacts` wraps the call in `runCatching`;
  on failure it renders the full device list as unregistered AND sets the
  `error` state from the exception message.
- `NewChatContactsScreen` renders `state.error` as a visible error-coloured
  text row directly above the contacts list (unconditionally, not hidden
  behind an empty-state branch).
- `ContactsInviteActivity` still substitutes `emptyMap()` silently via
  `runCatching … getOrDefault(emptyMap())` — left as-is per the task scope;
  noted here as the one remaining silent-failure surface.

## Tests

New JVM test file `app/src/test/java/com/wesal/messenger/BanStateParseTest.kt`
(8 tests, TurnUrlParserTest pattern — corrected in the Pass-1 review pass: the
count here originally said 10; the coverage list below is unchanged and every
case in it is asserted, with the future/past and missing/garbage variants
grouped inside the 8 test methods) covering the pure helpers:
not-flagged ⇒ false; PERMANENT ⇒ true regardless of expiry; TEMPORARY with
numeric/Timestamp/String/Date expiry in the future ⇒ true and in the past ⇒
false; **TEMPORARY with missing or garbage expiry ⇒ false** (the M2
regression); and `coerceBanEpochMillis` across every stored type.
The parse was extractable as pure functions (raw `Any?` inputs + explicit
`nowMillis`), which is why the helpers take raw values instead of a
DocumentSnapshot. No unit test for the M1 heal: it is Firestore/AppScope-bound
IO with no pure core beyond `PhoneUtils` (already covered elsewhere); the
hash-input identity with the completion stamp is by construction (same two
calls).

## Verification

- Brace balance: AuthRepositoryImpl.kt 0/0/0, UserRepositoryImpl.kt braces 0
  (its −3 raw paren count is pre-existing at HEAD — parens inside string
  literals — and unchanged by this edit), BanStateParseTest.kt 0/0.
- No other top-level `isBanClearlyActive`/`coerceBanEpochMillis` exists in the
  package (ChatRepositoryImpl's are private class members — no clash).
- Not compiled locally (no Java/Android SDK in this VM); CI is the compile gate.

## Files changed

- `WesalAndroid/app/src/main/java/com/wesal/messenger/data/repository/AuthRepositoryImpl.kt` (M1)
- `WesalAndroid/app/src/main/java/com/wesal/messenger/data/repository/UserRepositoryImpl.kt` (M2)
- `WesalAndroid/app/src/test/java/com/wesal/messenger/BanStateParseTest.kt` (new, M2 tests)
