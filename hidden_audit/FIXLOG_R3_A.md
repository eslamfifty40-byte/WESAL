# FIXLOG — Round 3, Impl A (send/calls client + rules)

Date: 2026-11-27. Base: HEAD 6a02bef. Source investigation: `hidden_audit/ROUND3_SEND_CALLS.md`.
Scope: the four assigned work items only. Files owned by other agents were not touched
(WesalComponents.kt, SettingsScreen.kt, ProfileScreen.kt, UserProfileDetailScreen.kt,
WesalShareUtils.kt, PhoneContactsHelper.kt, themes/manifest, WesalModels.kt).
Static verification only in this VM; CI (build-apk.yml) is the compile gate.

## Files changed (5)

- `WesalAndroid/firestore.rules`
- `WesalAndroid/app/src/main/java/com/wesal/messenger/data/repository/ChatRepositoryImpl.kt`
- `WesalAndroid/app/src/main/java/com/wesal/messenger/calls/WebRtcCallManager.kt`
- `WesalAndroid/app/src/main/java/com/wesal/messenger/WesalApplication.kt` (App Check hunk only;
  other hunks in this file in the working tree belong to the parallel startup agent)
- `WesalAndroid/app/src/test/java/com/wesal/messenger/TurnUrlParserTest.kt` (new)

## 1) firestore.rules — ban gate hardening (prime suspect for the owner's total write lockout)

`isCurrentlyBanned()` rewritten so a ban only bites when POSITIVELY established:

- Before: `isBanned == true && (banExpiresAt == 0 || banExpiresAt > now)`, reading
  `banExpiresAt` with `.get('banExpiresAt', 0)` and comparing directly. If an old doc stores
  `banExpiresAt` as a Timestamp/String, the `>` ordering comparison raises a rules evaluation
  error → the whole `allow` errors → deny — on every gated surface at once (chats, messages,
  groups, stories, calls, candidates). A missing expiry also read as "permanent".
- After: active iff `isBanned == true` AND
  ( `banType == 'PERMANENT'` OR ( `banExpiresAt is number` AND `banExpiresAt > request.time.toMillis()` ) ).
  The `is number` guard makes the comparison unreachable for non-numbers, so it can never
  error; a missing or non-number expiry never denies on its own. All field reads use
  `.get(key, default)` behind the existing `exists()` guard.
- New helper `isNumericIdSuperAdmin()`: exempts the caller when their own user doc's
  `numericId` is 10001 or 10002 — the client-side admin definition
  (`Constants.ADMIN_NUMERIC_IDS`), which the rules-level `isSuperAdmin()` (super_admins doc /
  hard-coded uids / two emails) does not necessarily cover. Guarded by `exists()` +
  `.get('numericId', 0)`; the `in` list contains both int and string forms
  (`[10001, 10002, '10001', '10002']`) because docs in the wild store numericId as a string.
  Wired into `isCurrentlyBanned()` alongside the existing super-admin and active-moderator
  exemptions. The helper comment block above the function documents the new semantics.
- Users rule, owner-update protected key list: added `'referredByUid'` and
  `'referredByNumericId'` (referral attribution becomes create-only; the model/client fields
  are added by another round-3 agent). Comment above the list updated to say so.
- Verification: brace/paren/bracket balance 0/0/0. `git diff HEAD -- firestore.rules` shows
  EXACTLY these two hunks and nothing else — the chats/messages/calls match blocks are
  byte-identical to HEAD; their only deltas vs 86b4e5b remain the round-1/round-2 ones
  documented in ROUND3_SEND_CALLS.md §D.
- Behaviour note (deliberate, per spec): a legacy permanent ban stored as
  `isBanned=true, banExpiresAt=0` WITHOUT `banType='PERMANENT'` no longer counts as active.
  Every client ban flow (`UserRepositoryImpl.banUser`) writes `banType` alongside, so real
  permanent bans are unaffected; what is removed is the stale-flag lockout class.

## 2) ChatRepositoryImpl.kt — send-path resilience

- `fetchUserCached`: the `snap.toWesalUser()` parse is now wrapped in `runCatching`; on any
  parse failure it falls back to the new `buildFallbackUser(snap)` — a minimal `WesalUser`
  built from type-tolerant raw reads (`as?` casts / coercions) carrying the fields the
  chat/call paths depend on: uid, email, phoneNumber, displayName, publicId, numericId,
  photoUrl, coverUrl, publicKey, ban state, hiddenFromSearch, deletedAt/deletedPermanent,
  isOnline, lastSeen. A single malformed field in an old doc can no longer fail every send.
- New private helpers:
  - `coerceEpochMillis(raw)`: Number → as-is; `com.google.firebase.Timestamp` / `java.util.Date`
    → time; numeric String → parsed; anything else → null (malformed).
  - `isBanClearlyActive(isBanned, banType, banExpiresAt)` over RAW values: flag set AND
    (banType PERMANENT OR a readable expiry still in the future). Malformed/missing expiry
    never blocks. Mirrors the hardened rules semantics.
  - `isSelfClearlyBanned(myUid)`: reads the caller's own doc raw (not the parsed model) and
    applies the above; any read failure resolves to "not banned" — the pre-check only exists
    for the friendly Arabic message; enforcement stays with the write + rules.
- The self-ban `require(...)` in all three send-path gates now uses `isSelfClearlyBanned`
  instead of the parsed `me?.isBanned` (whose Long-typed expiry parse silently degraded a
  legacy Timestamp/String expiry to "permanent"):
  `getOrCreateDirectChat` (chat start), `sendTextMessage`, `sendMediaMessage`. The parsed
  `me` is still fetched and used where it was (senderName, blocked-users check); the peer-side
  checks are unchanged. The atomic batch write is untouched.
- REST fallback now preserves/reports the ORIGINAL error: the SDK batch commit's exception is
  captured (`sdkError`) instead of being swallowed by `runCatching{}.isSuccess`, and is
  appended to both fallback failure messages ("… — الخطأ الأصلي: …"); the REST commit's own
  exception is captured too and appended ("— REST: …"). Applied to `sendTextMessage` and to
  the identical pattern in `sendLocationMessage`. Previously a rules PERMISSION_DENIED was
  masked behind a generic "could not verify the send state" message.

## 3) WebRtcCallManager.kt — TURN parsing/flag truth + guarded factory init

- New public `object TurnUrlParser` (same file, pure Kotlin — no Android/WebRTC types):
  - `parse(raw)`: splits on commas, semicolons AND any whitespace (regex `[,;\s]+` — the old
    parser split only on `,`/`;`/`\n`, so a space-separated secret became one garbage "URL"),
    trims, drops empties, normalises, dedupes (after normalisation).
  - `normalize(entry)`: entries containing `://` or starting with `turn:`/`turns:`/`stun:`/
    `stuns:` are kept verbatim; a scheme-less entry gets `turn:` prepended (libwebrtc
    silently discards schemeless ICE servers — the core "secret present, zero TURN" bug).
  - `isTurnUrl(url)`: `turn:`/`turns:` prefix check.
  - The companion's existing `parseTurnUrls` now delegates to `TurnUrlParser.parse`
    (signature unchanged; `buildIceServers` call site untouched in shape).
- `buildIceServers()`: `_turnConfigured` is now set from the POST-VALIDATION list
  (`parsedUrls.filter { TurnUrlParser.isTurnUrl(it) }`) — true only when at least one valid
  TURN entry survived. Only validated TURN URLs are added as credentialed ICE servers (the
  two built-in Google STUN servers are unchanged). The warning log now distinguishes
  "secret empty" from "entries present but none usable after normalisation" (counts only —
  values are never logged).
- `ensureFactory()`: the whole construction — `PeerConnectionFactory.initialize`, EGL encoder/
  decoder factories, the explicit `JavaAudioDeviceModule` (HW AEC/NS) and the factory build —
  is wrapped in `runCatching`. On failure it logs and sets `_sessionError.value =
  SESSION_ERROR_GENERIC` and returns with the factory still null, so `startSession`'s existing
  null-factory branch ends the call with the visible error instead of the exception escaping
  into CallActivity's LaunchedEffect and dying silently on "connecting…".
- Unit test: `app/src/test/java/com/wesal/messenger/TurnUrlParserTest.kt` (JUnit4, following
  the CoreDomainUnitTest.kt pattern) — 9 tests: blank input, bare-host scheme prepend,
  schemed/`://`/stun entries verbatim, splitting on comma/semicolon/newline/tab/space,
  the space-separated regression case, dedupe after normalisation, `?transport=udp`
  preservation, `isTurnUrl` recognition, STUN-only secret ⇒ no TURN URLs.

## 4) App Check — debug provider for DEBUG builds

- Finding: `configureAppCheck()` in `WesalApplication.kt` returned early in DEBUG builds and
  installed NO provider (the `DebugAppCheckProviderFactory` branch below it was dead code),
  while the artifact was ALREADY present — `debugImplementation(libs.firebase.appcheck.debug)`
  in `app/build.gradle.kts` (catalog: `firebase-appcheck-debug`). No dependency change needed.
- Fix (minimal): removed the DEBUG early return + stale comment. DEBUG builds now install
  `DebugAppCheckProviderFactory`; release builds are byte-for-byte the previous behaviour
  (Play Integrity factory). `runCatching` guard retained.
- FLAGGED for the owner: if App Check enforcement is enabled for Firestore in the Firebase
  console, the debug token printed to logcat on first launch of a debug build must be
  registered in the console (App Check → Apps → debug tokens) or debug-build requests remain
  denied — installing the provider makes that registration possible; it cannot be done from
  code. If enforcement is off, this change is a no-op behaviourally.

## Static verification performed

- Brace/paren/bracket balance = 0/0/0 (string/comment-stripped scan) on ChatRepositoryImpl.kt,
  WebRtcCallManager.kt, WesalApplication.kt, TurnUrlParserTest.kt; 0/0/0 on firestore.rules.
- `git diff HEAD` reviewed hunk-by-hunk for all four edited source files: only the intended
  changes (WesalApplication.kt additionally carries the parallel startup agent's hunks —
  idle-handler notification channels, lazy providers — which I did not touch).
- Greps: `isSelfClearlyBanned` = 1 definition + 3 call sites; no `me?.isBanned` self-check
  remains in ChatRepositoryImpl (peer checks untouched); `parseTurnUrls`/`TurnUrlParser`
  references resolve (manager + test only); every named argument used in `buildFallbackUser`
  exists on the `WesalUser` constructor; `me` is still used after each replaced require
  (senderName / blocked-users), so no unused-variable breakage.

## Not done / known limits (unchanged from the investigation)

- Rules/App Check changes only take effect when the owner deploys `WesalAndroid/firestore.rules`
  and (if enforcement is on) registers the App Check debug token; a one-time console check of
  the owner's own `users/{uid}` doc (`isBanned`/`banExpiresAt` values AND types, and whether
  `super_admins/{uid}` exists) is still the fastest confirmation of cause #1.
- Cloud Functions remain bound to the wrong DB until the owner runs
  `firebase deploy --only functions` from `WesalAndroid/` (killed-app call push) — owner-side,
  out of this item's file scope.
- The CI workflow's TURN check still only tests secret non-emptiness; the client now
  self-reports unusable TURN truthfully (`turnConfigured` + logcat), which is where the
  signal matters at runtime.
