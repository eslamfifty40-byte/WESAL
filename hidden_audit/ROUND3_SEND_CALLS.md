# ROUND 3 INVESTIGATION — Message send failure + calls dead (HEAD 6a02bef)

Read-only investigation, 2026-11-27. Owner's symptoms on the shipped build:
(1) sending a chat message fails — error under the message bubble + toast;
(2) voice/video calls do not work AT ALL. Reads (profile, lists) appear to work.

**Headline:** No single client-code bug explains both failures. The client write paths are
DB-correct (named database everywhere, including the REST fallback). The evidence points to
**server-side write denial and/or a malformed TURN secret** — with the round-1 rules ban gate
as the only rules change that can lock a user out of *both* messages and calls, and a
zero-validation TURN URL parser as the reason "TURN configured" can still mean "no TURN at all".

Important framing fact: with Firestore offline persistence + the Room read-through cache
(`WesalApplication.kt` comments; `configureFirestoreOfflinePersistence()`), **reads can look
perfectly healthy from local cache while every server write is being denied**. "Reads work,
writes fail" therefore does NOT rule out total server-side rejection (rules / App Check /
token). It is exactly what total write rejection looks like in this app.

---

## A) `ChatRepositoryImpl.sendTextMessage` — complete trace

`WesalAndroid/app/src/main/java/com/wesal/messenger/data/repository/ChatRepositoryImpl.kt:882–1001`.
Called from `ChatDetailViewModel.sendOrEditText` (`chat/ChatDetailViewModel.kt:369–388`) under
`OutboxSendGuard.mutex`; any failure marks the bubble FAILED (error shown under the message)
and toasts `err.localizedMessage` (`ChatDetailViewModel.kt:385`). Steps that can fail the send:

1. **Auth** (:890): `auth.currentUser?.uid ?: error("Not authenticated")`.
2. **Own user-doc read + client ban check** (:890–891):
   `val me = fetchUserCached(myUid)` then `require(me?.isBanned != true) { "حسابك محظور…" }`.
   `fetchUserCached` (:358–372) does `ref.get().await()` and `snap.toWesalUser()` — the parse
   call at :369 is **not** wrapped in `runCatching`, so any exception from `toWesalUser()`
   (e.g. `DocumentSnapshot.getString()` on a field stored with a non-String type in an old doc)
   propagates and fails every send. Mitigating evidence: the same parser renders his profile,
   so his own doc parses. `toWesalUser` itself (`UserRepositoryImpl.kt:95…`) is otherwise fully
   default-guarded (`?:` everywhere, safe `as?` casts; round-2 addition `grantedFrameIds` at
   :178 uses `as? List<*>` + `mapNotNull` — safe).
3. **Chat-doc read** (:894–895): `chatRef.get().await()` — a server denial/timeout here fails
   the send before any write. `chatSnap.getBoolean("isOfficialWesalChat")` (:896) throws if an
   old chat doc stores that field as a non-Boolean (per-chat edge case only).
4. **Official-chat gate** (:899–903): only for `wesal_official_*` chats;
   `verifyIsOwnerSuperAdmin` (:79–94) additionally requires `super_admins/{uid}` doc to exist
   and `numericId in Constants.ADMIN_NUMERIC_IDS`. Not the DM path.
5. **The write** (:955–965): ONE atomic batch — `batch.set(messages/{id})` +
   `batch.update(chats/{chatId})` (last-message fields + `unreadCounts.<uid>` increments) —
   committed under `withTimeoutOrNull(SEND_WRITE_TIMEOUT_MS = 15_000)` (:48). **Atomicity is
   the round-1 behavioural change**: the original code (backup branch, `sendTextMessage` at
   /tmp-verified original :854…) did two independent sequential writes
   (`messageRef.set(...).await()` then `chatRef.update(...).await()`), so a chat-summary
   failure could not kill an otherwise-delivered message. Now either both land or the send
   reports failure.
6. **REST fallback** (:967–1000): if the SDK commit throws or times out, it checks
   `FirestoreRest.documentExists(...)` (:975). `null` (any non-200/404 — including a **403**)
   → `check(...)` throws "تعذر التأكد من حالة إرسال الرسالة…". `false` →
   `FirestoreRest.commitTextMessage(...)` and `check(httpCode in 200..299)` throws
   "تعذر إرسال الرسالة (SDK timeout, REST fallback code=…)". The REST layer itself is correct:
   `FirestoreRest.kt:22–25` targets project `idyllic-axon-mw1rw`, database
   `ai-studio-livo-cd975dac-35e6-4dbb-864e-829e3b638424` — the same named DB as the SDK
   (`core/di/AppDiModule.kt:28`). So the fallback cannot rescue a rules denial — it hits the
   same rules and reports the same denial, just with a more confusing message.

**Rules the batch must satisfy** (identical in original/r1/current except the ban gate):
- messages create: `isChatParticipant(chatId) && request.resource.data.senderId == uid`
  → `uid in get(chats/{chatId}).data.participantIds` (direct field access — errors → deny if
  an old chat doc lacks `participantIds`).
- chats update: `uid in resource.data.participantIds || official || isAdminOrMod()`.
- r1+ adds `!isCurrentlyBanned()` to both (see §D).

Client-side pre-checks that can throw *before* any of this, in `getOrCreateDirectChat`
(:594–646) — relevant when a chat is opened fresh rather than from the list: peer must parse,
`peer.deletedAt == 0 && !peer.isBanned`, no mutual block, and for non-admins an ACCEPTED
`contact_requests/{a_b}` doc must exist (:613–621) or it throws
"لا يمكنك مراسلة هذا المستخدم قبل إرسال طلب تعارف وموافقته".

## B) Call creation path — every step that can fail before/during ICE

Caller side, in order (`calls/CallActivity.kt`, `data/repository/CallRepositoryImpl.kt`,
`calls/WebRtcCallManager.kt`):

1. **Permission gate** (`CallActivity.kt:114–121, 158`): the whole startup `LaunchedEffect`
   returns unless RECORD_AUDIO (and CAMERA for video) are granted. If denied, the screen sits
   on "connecting…" and *nothing ever starts, with no error shown*.
2. **Foreground service** (:160–167): `ContextCompat.startForegroundService(CallForegroundService)`
   — an exception here (background-start restrictions) aborts the effect before WebRTC starts.
3. **`webRtcManager.startSession(isVideo)`** (:190): `ensureFactory()`
   (`WebRtcCallManager.kt:118–140`) has **no try/catch** — if `PeerConnectionFactory.initialize`
   or the round-2-added explicit `JavaAudioDeviceModule.builder(...)` (:128–132) throws on a
   given device, the exception escapes into the `LaunchedEffect` and the call dies silently
   (the round-2 null-factory/`sessionError` handling at :176–184 only covers a *null* factory,
   not a throwing one).
4. **`createOffer`** (:210): SDP failure callbacks now set `sessionError` (visible) — covered.
5. **`callRepository.initiateCall(targetUser, isVideo, offerSdp)`** (:218;
   `CallRepositoryImpl.kt:224–262`): reads caller's user doc (`.get().await()` :226), then
   `firestore.collection(calls).document(callId).set(data).await()` (:254). Rules for calls
   create (all versions): `callerId == uid && uid in request.resource.data.participants`,
   r1+ adds `!isCurrentlyBanned()`. **A denial here = "تعذر بدء المكالمة" and the call never
   exists** — the callee can't ring because there is nothing to ring about. Then
   `upsertChatCallLog` (:264…) writes a CALL_LOG message + chat summary (internally
   `runCatching`-wrapped, cannot fail the call).
6. **ICE candidates**: queued until `initiateCall` returns the callId (:191–208), then written
   to `calls/{id}/candidates` — rules: participant of the call doc + (r1+) `!isCurrentlyBanned()`.
   Candidate write failures are only logged (`CallRepositoryImpl.kt:337–352`).
7. **Callee side**: `observeIncomingCalls` (`CallRepositoryImpl.kt:121–170`) listens for
   `calleeId == uid && status in [CONNECTING, RINGING]` — needs the calls **read** rule
   (`uid in resource.data.participants`, r1+ ban gate). The callee then waits (≤30 s,
   `CallActivity.kt:253–285`) for `offerSdp` via `observeCall`, answers with `submitAnswer`
   (calls **update** rule). If the callee app is **killed**, ringing depends on the FCM push
   from Cloud Functions — which are bound to the *default* DB until the owner runs
   `firebase deploy --only functions` (known owner-side remainder), so a killed callee app
   never rings at all.
8. **Media/ICE**: `buildIceServers()` (`WebRtcCallManager.kt:141–172`) = 2 Google STUN +
   whatever `parseTurnUrls(BuildConfig.TURN_URL)` returns (§C). If TURN is effectively absent,
   ICE fails on symmetric-NAT/mobile-data paths → "connecting…" → ICE-restart loop → no audio
   or video on any route (earpiece/speaker/Bluetooth are downstream of media existing at all —
   consistent with the round-1/2 finding that the audio-routing layer itself is complete).

## C) TURN plumbing in the shipped build — end to end

Names match at every hop. The risk is **format**, not naming.

| Hop | Evidence |
|---|---|
| CI secrets → env | `.github/workflows/build-apk.yml:10–12`: `ORG_GRADLE_PROJECT_WESAL_TURN_URL/USERNAME/CREDENTIAL: ${{ secrets.WESAL_TURN_* }}` (Gradle maps `ORG_GRADLE_PROJECT_<name>` → project property `<name>`); gradle steps also export plain `WESAL_TURN_*` env (:84–86, :92–94, :100–102). CI log for run 45916440030 confirms the URL secret is non-empty ("TURN is configured for this build"). |
| Gradle property → BuildConfig | `WesalAndroid/app/build.gradle.kts:40–48`: `readTurnConfig(key)` = `project.findProperty(key)` else `System.getenv(key)` else `""`; emits `buildConfigField("String", "TURN_URL", …)`, `"TURN_USERNAME"`, `"TURN_CREDENTIAL"` from `WESAL_TURN_URL/WESAL_TURN_USERNAME/WESAL_TURN_CREDENTIAL`. No `gradle.properties` in the repo shadows these names (checked). |
| BuildConfig → ICE servers | `WebRtcCallManager.kt:142` `parseTurnUrls(BuildConfig.TURN_URL)`; :160–164 `BuildConfig.TURN_USERNAME` → `builder.setUsername(...)`, `BuildConfig.TURN_CREDENTIAL` → `builder.setPassword(...)`. Not swapped. Applied to every TURN URL. |

**Format hazards (code-verified):**
- `parseTurnUrls` (`WebRtcCallManager.kt:850–854`) splits ONLY on `','`, `';'`, `'\n'` and
  trims. It does **not** split on spaces and does **not** validate or normalise the scheme.
  - A secret stored as a bare host (`relay.example.com:3478`, no `turn:` prefix) is passed
    verbatim to `PeerConnection.IceServer.builder(url)`; libwebrtc requires a
    `stun:`/`turn:`/`turns:` scheme and silently discards schemeless servers.
  - A space-separated multi-URL secret becomes ONE garbage "URL" containing a space → discarded.
  - Either way `_turnConfigured` is set from `turnUrls.isNotEmpty()` (:148) — i.e. **the app
    reports "TURN configured" and suppresses the no-TURN warning while having zero usable
    TURN servers.** CI's check has the same blind spot (non-empty string only).
- Nothing anywhere logs the URL's shape (only the count, :157), so this failure mode is
  invisible in both CI logs and logcat.

## D) Rules — three-way comparison (original → round 1 → current)

Sources: `git show backup-original-main-2026-11-26:WesalAndroid/firestore.rules` (475 lines),
`git show 86b4e5b:…` (502), working tree (583). `WesalAndroid/firebase.json` correctly targets
the named DB, so a console/CLI deploy from `WesalAndroid/` lands on the right database.

**What rounds 1–2 added to messages/calls rules — exactly one thing:** round 1 prefixed
`!isCurrentlyBanned() &&` onto chats read/create/update, messages read/create/update, groups,
stories, and calls read/create/update + candidates read/create (diff orig→r1, rules lines
270/275/296/304–307/315/325–336/400–402/420–428 in r1 numbering). Round 2 changed **nothing**
in the chats/messages/calls blocks; its rules diff is confined to (i) `isCurrentlyBanned`
gaining `!isActiveModerator()`, (ii) users-update moderator field-scoping +
`moderatorUserUpdateAllowed()`, (iii) the owner frame self-pick carve-out, (iv) new
`deleted_accounts` match. Underlying conditions (participant membership, `senderId == uid`,
`callerId == uid`) are byte-identical to the original in all three versions.

**Helper audit (evaluation-error risk on docs missing fields):**
- `isCurrentlyBanned()` (r1 :69–79; current :69–84) — **safe for missing fields by design**:
  `exists(users/{uid})` guard, then `.data.get('isBanned', false)` and
  `.data.get('banExpiresAt', 0)` with defaults. Two residual hazards:
  1. **Type hazard:** if `banExpiresAt` is stored as a *Timestamp or String* (plausible in an
     old/AI-Studio-era doc) and `isBanned == true`, the `>` ordering comparison against
     `request.time.toMillis()` raises an evaluation error → the whole `allow` errors → **deny**,
     even for an expired ban. (Only reached when `isBanned == true`, due to `&&` short-circuit.)
  2. **Super-admin definition mismatch:** the gate exempts `isSuperAdmin()`, which (rules
     :13–20) is: a `super_admins/{uid}` doc, OR uid ∈ {`fxKvKnbnksPqZy07rQjTzxIKzzP2`,
     `D6Z812za9ZNUW0kAt7SaFD3a9UN2`}, OR token email ∈ {`eslamfifty40@gmail.com`,
     `tbtbttbbt7@gmail.com`}. The *client's* admin concept (numeric IDs 10001/10002) is NOT
     what rules check. If the owner's auth email is a different Gmail and no `super_admins`
     doc exists for his uid, rules do **not** treat him as super admin, and the ban gate
     evaluates his user doc like anyone else's.
- `isChatParticipant(chatId)` (current :85–88): `uid in get(chats/{chatId}).data.participantIds`
  — **direct field access, no default**. Missing chat doc or missing `participantIds` →
  evaluation error → deny (messages read/create/update). Same pattern in
  `isGroupAdmin` (`data.adminIds`) and channel helpers (`data.moderatorIds` etc.). This is
  pre-existing (present in the original rules), not a round 1–2 addition.
- `isActiveModerator()` (:21–25): `exists(...)` &&-guard before `.data.active` — safe.
- `hasModPermission(permKey)` (:27–32): `get(moderators/{uid}).data[permKey]` — dynamic key
  access on a doc that exists but lacks the key **errors → deny**. Used by admin surfaces and
  the users-update moderator branch; NOT used in the messages/calls paths (those use
  `isAdminOrMod()` = super admin || active moderator only).

**"Round-1 rules live" scenario — exactly what breaks, and for whom:**
- For a user whose doc has **`isBanned == true`** with `banExpiresAt` absent/0 (permanent) or
  in the future, and who is not a rules-level super admin (and, under r1, not even an active
  moderator — the moderator exemption only arrived in r2): **total lockout of every gated
  surface** — cannot read/create/update chats or messages, cannot create/read/update calls or
  candidates, no groups/stories. Profile/users reads are NOT gated, so the app still opens and
  shows his profile; chats/messages can still *appear* from local cache. This symptom set —
  app opens, profile fine, sends fail, calls fail — matches the owner's report precisely **if**
  his doc carries a stale/erroneous ban flag.
- Same total lockout if `isBanned == true` and `banExpiresAt` is a non-number type (error path
  above), regardless of the ban's real expiry.
- For all other users (no `isBanned` field, or `false`, or expired numeric timed ban):
  round-1 rules change **nothing** — sends and calls are allowed exactly as under the original
  rules. The ban gate cannot explain a *global* outage; it is a per-doc landmine.
- Round-2 rules (if deployed instead) add one more owner-visible breakage class, outside
  messages/calls: owner user-doc updates that touch `frameId` outside the carve-out arms, or
  any protected key, are denied (profile-save failures) — already mitigated for the
  default-frame stamp by the pass-1 review arm.

## E) Round-2 dependencies of the send/call paths

- `sendTextMessage` depends on: FirebaseAuth (direct), `fetchUserCached` → `toWesalUser`
  (round-2 diff: only the safe `grantedFrameIds` parse was added — no new throw),
  `Constants` collection names (unchanged). ChatRepositoryImpl itself is **byte-identical**
  between 86b4e5b and 6a02bef (not in the r1→r2 diff).
- `initiateCall` depends on raw `getString/getBoolean` reads of the caller doc (no
  `toWesalUser`), and CallRepositoryImpl's round-2 changes were additive (error surfacing,
  result-checked `addIceCandidate`) — no behavioural change to what is written.
- AuthRepositoryImpl round-2 changes (bounded sign-in tail, session self-check, credential
  vault) do not sit in the send/call path: both use `auth.currentUser` directly. The session
  self-check can sign the user out locally if his session doc disappears, but he is visibly
  signed in, so it is not the active cause.
- App Check: `WesalApplication.configureAppCheck()` (:188–199) installs **no** provider in
  DEBUG builds (the shipped artifact is a debug APK) — pre-existing since the original code.
  If App Check *enforcement* for Firestore was switched on in the console at any point, this
  build's requests carry no token and are denied with PERMISSION_DENIED — reads AND writes
  server-side, with reads still displaying from cache. Code cannot confirm console state;
  the app's own NetProbe (`data/repository/NetProbe.kt:28–36`, surfaced in the chat-screen
  diagnostics banner, `ChatDetailScreen.kt:559`) already distinguishes this
  (`appcheck=ERR…`, `srv=ERR:PERMISSION_DENIED`, `wr=ERR:…`, `rst=403`).

---

## Ranked causes for THIS owner (admin 10002, old user doc, Gmail sign-in)

1. **Server-side write denial via the round-1 ban gate on his own doc** — *most likely single
   cause if he deployed the r1 (or r2) rules as instructed at 00:49.* Requires: his doc has
   `isBanned == true` (stale/test flag) with `banExpiresAt` absent/0/future **or stored as a
   Timestamp/String**, AND he is not a rules-level super admin (his token email ≠ the two
   listed emails and no `super_admins/{his uid}` doc). Explains BOTH failures plus healthy
   profile/cache reads. Verify in the console: his `users/{uid}` doc's `isBanned`/
   `banExpiresAt` values and types, and whether `super_admins/{uid}` exists.
2. **TURN secret present but unusable (format)** — *most likely cause of "calls connect
   (or half-connect) but no media at all", and of total call failure on mobile data.*
   `parseTurnUrls` does no scheme validation/splitting on spaces (§C); a bare-host or
   space-separated secret silently yields zero usable TURN servers while every indicator
   says "configured". Verify by inspecting the secret's *shape* only (does each entry start
   with `turn:`/`turns:`?) — never print the credential.
3. **App Check enforcement on Firestore vs a debug build with no App Check provider** —
   would deny all server traffic (writes fail; reads from cache look fine). Verify via the
   in-app NetProbe banner (`appcheck=`/`srv=`/`rst=` values) or console enforcement settings.
4. **Functions not deployed to the named DB** — explains "callee never rings when their app
   is closed/background-killed" only; cannot explain caller-side or in-app failures.
5. **Device/session-level WebRTC init throw** (`ensureFactory` uncaught, §B.3) or denied mic
   permission (§B.1) — explains calls failing on one device with no error; cannot explain
   message failure.
6. **Per-chat data edge cases** (old chat doc missing `participantIds`; non-Boolean
   `isOfficialWesalChat`; `toWesalUser` type throw) — explain failures in *specific* chats,
   not a global outage.

## Minimal robust fixes (per cause)

1. **Ban gate:** in `isCurrentlyBanned()`, coerce defensively — compare only when the value
   is a number: e.g. read `banExpiresAt` via `.get('banExpiresAt', 0)` into a `let` and treat
   non-number as 0 (permanent only if `isBanned == true` is genuinely set); AND align the
   exemption with reality: also exempt when the user doc's `numericId` ∈ {10001, 10002}
   (read via `.get('numericId','')`), so the two owner accounts can never be gated by a stale
   flag. Owner-side one-time check/fix of his doc's `isBanned`/`banExpiresAt` in the console.
2. **TURN parsing:** make `parseTurnUrls` split on whitespace too, drop entries without a
   `stun:`/`turn:`/`turns:` scheme (log the drop count + scheme only, never the value), and
   set `_turnConfigured` from the *post-validation* list so the UI warning tells the truth.
   Same validation in the CI check step (fail the warning if no entry carries a TURN scheme).
3. **App Check:** either register the debug token / disable enforcement for the named DB, or
   install `DebugAppCheckProviderFactory` in debug builds instead of skipping App Check —
   decide from the NetProbe output; do not guess.
4. **Functions:** owner runs `firebase deploy --only functions` from `WesalAndroid/`
   (firebase.json already binds the named DB).
5. **WebRTC init:** wrap `ensureFactory()` in `runCatching` inside `startSession` and route
   a throw to `_sessionError` (the visible-end path already exists); surface a visible
   "microphone permission required" state when `coreMediaGranted` is false instead of an
   inert connecting screen.
6. **Send-path resilience (defence in depth):** wrap the `toWesalUser()` call in
   `fetchUserCached` with `runCatching` (fall back to the cached user / null) so a parse
   anomaly in one doc can never fail message sending; the ban `require` already tolerates
   `me == null`.

*End of report.*
