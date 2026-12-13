# WESAL P0 Fix Log

Started 2026-11-27. Constraint: lose nothing — Firebase project, package, user IDs/data, features and tests preserved. No gradle run (no Java in VM), no GitHub push.


## P0-A — Calls / audio (Section 2)

### A1. Real ICE restart (was: restartIce() no-op, empty observer callbacks)
- `calls/WebRtcCallManager.kt`:
  - `onIceConnectionChange` implemented: CONNECTED/COMPLETED re-arms; DISCONNECTED schedules a restart after a 3s grace window; FAILED triggers immediately. Same handling mirrored from `onConnectionChange` (previously bare `restartIce()` with no renegotiation).
  - `onRenegotiationNeeded` implemented: consumes the restart flag and invokes the signaling listener.
  - `triggerIceRestart()`: deduped per disconnect episode, calls `restartIce()`, with a 1.2s fallback hand-off to the listener if the stack never fires `onRenegotiationNeeded`.
  - `createRestartOffer()`: new offer with mandatory `IceRestart=true`.
  - NetworkMonitor integration: injected into the manager; while a session is live, regained connectivity with unhealthy ICE forces a restart (Wi-Fi ↔ mobile switch case). New `iceConnectionState` StateFlow exposed.
  - `endSession()` clears restart state, listener, and the network job.
- `domain/model/WesalModels.kt`: `CallRecord` gains `iceRestartGeneration` + `iceRestartRequestedAt` (additive, defaults 0 — old docs/clients unaffected).
- `domain/repository/WesalRepositories.kt` + `data/repository/CallRepositoryImpl.kt`: new `submitRestartOffer()` (caller-only transaction; bumps generation, replaces offer, clears answer, refuses finished calls) and `requestIceRestart()` (participant-checked). `initiateCall` writes both fields as 0; `observeCall` parses them. Firestore rules already allow participant updates on `calls/{id}`, so no rules change needed.
- `calls/CallActivity.kt`: sets `webRtcManager.onIceRestartNeeded` (caller → `produceRestartOffer()`; callee → `requestIceRestart()`); call-doc observer now applies answers per generation (previously a one-shot flag dropped renegotiated answers), reacts to callee restart requests, and re-answers restart offers on the callee side; status label shows a real "retrying" state on ICE DISCONNECTED/FAILED.

### A3. TURN/STUN degrade (credentials stay out of code/Git)
- `calls/WebRtcCallManager.kt` `buildIceServers()`: still reads TURN only from `BuildConfig` (gradle properties / CI secrets). When no TURN is configured it now logs a loud warning (no credential values ever logged) and exposes `turnConfigured: StateFlow<Boolean>`; `CallActivity` shows "(no TURN server in this build)" in the reconnecting status when ICE FAILED without TURN. No credentials invented or committed.


### A2. Ringing fallback (was: silent channel + full-screen intent only)
- `core/util/Constants.kt`: new `CHANNEL_CALLS_AUDIBLE = "wesal_calls_audible_v1"`.
- `WesalApplication.kt`: creates the audible channel (system ringtone, `USAGE_NOTIFICATION_RINGTONE`, vibration pattern) next to the existing silent calls channel.
- `notifications/WesalFirebaseMessagingService.kt`: `showIncomingCallNotification()` now picks exactly one ringing source — if `NotificationManager.canUseFullScreenIntent()` (API 34+; declared permission suffices below) it keeps the previous silent-channel + full-screen-intent behaviour (activity rings); otherwise the notification itself rings on the audible channel (per-custom-ringtone channel id, mirroring the per-tone message-channel trick; pre-O sets the sound on the notification), with a 50s timeout matching the no-answer window. Answer/Reject actions unchanged.
- `calls/IncomingCallActivity.kt`: cancels the incoming-call notification on open, before starting its own ringtone, so the fallback channel can never double-ring alongside the activity.

## P0-B — Messaging (Section 1)

### B4. Send hangs / SENDING / REST fallback / duplicates
- `data/repository/FirestoreRest.kt`: new `documentExists()` (REST GET; true/false/null) used as the idempotency guard.
- `data/repository/ChatRepositoryImpl.kt`:
  - `sendTextMessage` now writes message + chat summary in ONE Firestore batch (previously two separate awaits; a failed summary update left the peer's list unbumped) bounded by a 15s `withTimeoutOrNull`. On timeout/failure it falls back to the previously unwired `FirestoreRest.commitTextMessage()` atomic commit — but only after `documentExists()` proves the timed-out batch did not land (both paths are atomic, so an existing message doc means the summary was applied; repeating would double-increment unread counts).
  - New optional `clientMessageId` (interface in `domain/repository/WesalRepositories.kt`): retries reuse the same message document instead of creating a duplicate with a fresh UUID.
  - `sendLocationMessage` got the same atomic-batch + timeout + guarded REST fallback.
  - The server document keeps status SENT (the receiver's SENT→DELIVERED→READ pipeline keys on it); SENDING is assigned to the optimistic local echo (see B6), which is where the user sees it.
- `chat/ChatDetailViewModel.kt`: sends now create an optimistic echo with real `MessageStatus.SENDING` and a stable UUID, flip to FAILED on error, and disappear when the server copy arrives (echo deduped by messageId in the messages combine).

### B5. Storage rules path mismatch
- `WesalAndroid/storage.rules` (WESAL's own rules file; root Sabq rules untouched): added the exact prefixes the code uploads to — `images/`, `videos/`, `voices/`, `audios/`, `documents/` (all `/{chatId}/{fileName}`), `stories_audio/{userId}/…` (uid enforced, mirroring `stories_media`), and `chat_wallpapers/{fileName}`. Chat-folder blocks mirror the existing `chat_media` style (signed-in + 50MB cap) with a comment explaining why participant checks can't run from Storage rules against the app's named Firestore DB. Videos/documents no longer default-deny.

### B6. Outbox persistence (was: clearPersistence() discarded queued writes; failed sends were in-memory only)
- `WesalApplication.kt`: `clearStuckWriteQueueOnce()`/`clearPersistence()` removed — queued Firestore writes are pending user messages and must never be discarded. On sign-in, `flushOutboxOnce(uid)` retries all persisted pending messages (once per process per account).
- `domain/model/WesalModels.kt`: new `@Serializable PendingOutboxMessage` (stable messageId, chatId, text, reply/forwarding refs, timestamp, attempts).
- `data/local/UserPreferencesDataStore.kt`: per-account outbox API (`enqueueOutboxMessage`, `removeOutboxMessage`, `pendingOutboxMessages`, `outboxFlow`) using the existing per-uid DataStore JSON pattern, plus `OutboxSendGuard` (process-wide Mutex serializing outbox sends).
- `chat/ChatDetailViewModel.kt`: every text send is enqueued in the outbox BEFORE the network attempt and removed only on success; on chat open, persisted entries for that chat are restored as FAILED echoes and retried with their original ids; dismissing a failed message also removes its outbox entry. Pending sends now survive app kill/restart.


---

## P0-C — Section 3: login/registration hang + account-switch hang (owner-reported)

### Root causes found in the actual code
1. **Unbounded Firestore READS on the auth path.** Writes in `AuthRepositoryImpl` already used `awaitQueued()` (6s), but reads used plain `.await()`: the user-doc get in `ensureUserSkeletonExists`, the global frame-config get in `isGlobalCustomerFrameEnabled()`, the private-info get, and nearly every step of `completeUserProfile` (`reserveUniquePhone`'s gets + transaction, doc get, publicId duplicate query, both sets, final read-back, plus unbounded `syncFcmToken()`/`registerDeviceSession()` side effects). A Firestore `get()` on a stalled gRPC stream can suspend indefinitely. `AuthViewModel` only clears `isLoading` when a repository Result returns — so any one of these hangs = permanent spinner. Killing/reopening the app "fixed" it because Firebase Auth persistence survived and `MainViewModel.resolveInitialRouteFast()` routes cache-first (initial destination is never a loading screen), creating a fresh stream. This matches the owner's symptom exactly.
2. **Account switching** uses the same chain (`SettingsViewModel.switchToGoogleIdToken` → `signInWithGoogleIdToken`), with `isSwitchingAccount` likewise cleared only on a Result. Additionally, `WesalNavHost` only reacted to uid→null, never uid→uid (audit §3.4), and a direct Google-credential switch replaces `currentUser` WITHOUT calling `signOut()` — the only path that cleared the Room read-through caches (`cached_chats`/`cached_messages`, which have no owner-uid column) — so the previous account's cached data could bleed into the new account until the first remote snapshot.
3. `signOut()` itself ran unbounded server-cleanup awaits inside `runCatching` (which catches exceptions, not hangs), so sign-out could also stall before the local `auth.signOut()`.

### C1. Bounded auth repository (`data/repository/AuthRepositoryImpl.kt`)
- New `Task<T>.awaitBounded(timeoutMs = 12_000)` helper beside `awaitQueued`: throws a clear Arabic timeout error instead of hanging.
- `ensureUserSkeletonExists`: user-doc get → `awaitBounded()`; existing-user numeric-id allocation wrapped in `withTimeoutOrNull(8_000)` falling back to the existing id; private-info get wrapped in `withTimeoutOrNull(8_000)` inside its existing runCatching.
- `isGlobalCustomerFrameEnabled()`: config get wrapped in `withTimeoutOrNull(5_000)`, default stays `true` (no behaviour change).
- `completeUserProfile`: `reserveUniquePhone` wrapped in `withTimeoutOrNull(12_000)` — on timeout it FAILS with a clear message (the uniqueness check is never skipped); existing-doc get and publicId duplicate query → `awaitBounded()`; private-info set → `awaitQueued()`; main profile set → `awaitQueued(8_000)` (Firestore persists the write locally and syncs it — no data loss); numeric-id allocation, `syncFcmToken()`, `registerDeviceSession()` each bounded at 8s and best-effort; welcome-message write bounded at 10s; final read-back bounded at 8s with a fallback that reconstructs the saved user from the pre-write snapshot + just-saved fields.
- `signOut()`: server cleanup block wrapped in `withTimeoutOrNull(6_000)` so local sign-out always runs.
- Observed, NOT changed: the same unbounded pattern exists inside `deleteAccountPermanently` (not a login/switch path; out of P0-C scope).

### C2. ViewModel-level hard ceilings (spinner can never spin forever)
- `authentication/AuthViewModel.kt`: new `authCall {}` wrapper (`AUTH_TIMEOUT_MS = 45_000`) returning a failure Result with a clear timeout message; applied to Google sign-in, email sign-in/sign-up, password reset, guest support sign-in, and `completeProfile` (restructured to consume the Result so the timeout path also clears `isLoading`).
- `settings/SettingsScreen.kt` (`SettingsViewModel`): `switchToGoogleIdToken` wrapped in `withTimeoutOrNull(45_000)` — timeout clears `isSwitchingAccount` and shows a bilingual timeout message without firing `onComplete`; `signOut` wrapped in `withTimeoutOrNull(15_000)` and always invokes `onSignedOut`.

### C3. NavHost reacts to uid → uid (`presentation/WesalNavHost.kt`)
- New effect tracks the last non-null uid; when a DIFFERENT uid signs in while the current route is a protected in-app route (login/add-account routes excluded — those flows navigate themselves), the back stack resets to HOME with `popUpTo(graph) { inclusive = true }`, mirroring the existing `onAccountSwitched` reset. No screen or nav-scoped ViewModel keeps showing the previous account; no restart needed.

### C4. Per-account cache separation on direct switch (`WesalApplication.kt`)
- The existing auth-state listener now tracks the last signed-in uid; when a different account signs in (including sign-out → different login), it clears the Room read-through caches (`wesalDao.clearAllChats()`/`clearAllMessages()`) and Coil's memory cache. These tables are rebuildable caches of server data — nothing is lost; server data, accounts, and IDs are untouched. No schema change, so existing installs are unaffected. (Coil disk cache intentionally left: image URLs are content-addressed per account content and it is cleared by the existing sign-out path.)

---

## P0-D — Section 4: contacts ordering (registered on WESAL must come first)

### Root causes found in the actual code
- The screen (`NewChatContactsScreen`) section order was ALREADY correct (requests → "Saved Contacts on WESAL" → global search → "Other Phone Contacts — Invite"), and device-side E.164 normalization/candidate hashing (`PhoneUtils.normalizePhoneCandidates`, `PhoneContactsHelper`) is thorough. The failure was in the LOOKUP: `UserRepositoryImpl.findUsersByPhoneHashes` fetches via `getQueryCachedOrServer()`/`getDocCachedOrServer()`, which are `runCatching { … }.getOrNull()` with UNBOUNDED `.await()`s. Any failure (rules, network, stalled stream) silently produced an empty match map — indistinguishable from "nobody is registered" — so EVERY contact fell into the invite section, the registered section vanished, and no error was shown (audit §4). A stalled stream could also hang the sync spinner indefinitely.

### D1. Bounded, failure-surfacing lookup (`data/repository/UserRepositoryImpl.kt`)
- All queries inside `findUsersByPhoneHashes` are now bounded (`withTimeoutOrNull` 15s per chunk query, 10s per fallback doc fetch).
- Failed primary chunks are counted; if ALL chunks fail and nothing matched, the function throws `IllegalStateException` with a clear Arabic message instead of returning an empty map. Partial failures keep the matches that did load. No change to matching semantics, privacy filters (hidePhoneNumber/hiddenFromSearch/banned/deleted/secondary-admin exclusions all preserved), or the phone_uniqueness fallback.

### D2. Contacts sync degrades visibly (`contacts/ContactsViewModel.kt`)
- `syncDeviceContacts` restructured: device contacts load independently; if the WESAL lookup fails, the screen still renders the device contacts (in the invite section) WITH the error banner (`state.error`, already rendered by the screen) instead of looking empty; if reading the device address book itself fails, the existing error path applies. On success the behaviour is unchanged: registered-on-WESAL contacts are matched, sorted, and rendered by the screen in their own first section above all unregistered contacts, per spec §4.2.
