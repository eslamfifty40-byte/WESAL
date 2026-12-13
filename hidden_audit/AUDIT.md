# WESAL Messenger — Full Code Audit vs. Owner's Fix Specification

- **Date:** 2026-11-26 · **Method:** read-only static code audit (no files edited, no Gradle run — no Java/Android SDK in this VM).
- **Scope:** Android app `WesalAndroid/` (Kotlin/Jetpack Compose, `com.wesal.messenger`), its Firestore/Storage rules, Cloud Functions, `AndroidManifest.xml`, and Gradle files, audited item-by-item against the owner's 16-section specification (`~/workspace/user/files/_____________0_ok03.md`). Sections 14–16 are test/build procedures, not features; they are covered under "Cannot verify" at the end.
- **No secrets are reproduced in this report.** Where credentials/config exist, only the file and mechanism are named.
- **Verdict tally (84 items, sections 1–13):** IMPLEMENTED ≈ 32 · PARTIALLY IMPLEMENTED ≈ 45 (several of these are also flagged LIKELY BROKEN in a sub-case) · MISSING = 2 outright (1.3 outbox, 10.3 server-side ban) plus several missing sub-features (badge shapes, in-app QR scanner wiring, admin support-ticket UI, global-theme preview) · LIKELY BROKEN as primary verdict: 3.4, 7.2, and the TURN/reconnect/ringing sub-cases of §2.

---

## ⚠️ Cross-cutting finding #0 — Two different projects live in this repo (deployment ambiguity)

This affects every "server-side" verdict below:

- The **real WESAL** backend artefacts are inside `WesalAndroid/`: `WesalAndroid/firestore.rules` (475 lines, proper WESAL collections), `WesalAndroid/storage.rules`, `WesalAndroid/firebase.json` (maps the named Firestore DB `ai-studio-livo-…` to those rules), and `WesalAndroid/firebase/functions/src/index.ts` (387 lines: `onNewMessagePush`, `onIncomingCallPush`, `onCallStateChanged`, `onNewStoryPush`, `onNewChannelPostPush`, `onSubscriptionRequestCreated`, `onReportCreated`, `onSupportTicketCreated`, `setAccountVerification`, `inspectFirstAdminCandidate`).
- The **repo-root** `firestore.rules`, `storage.rules`, `firebase.json`, and `functions/` belong to a **different app ("Sabq", a health app)**: root Firestore rules are default-deny with only `users/{id}` root + `workspace` + `uploads` (no `chats`, `calls`, `reports`, … at all), root Storage rules allow only `users/{uid}/uploads` images for email-verified owners, and root `firebase.json` points Firestore at a *different database* (`ai-studio-sabqai-…`).
- **No `firebase.json` references the WESAL functions codebase** (`WesalAndroid/firebase.json` lists only Firestore; there is no `firebase.json` inside `WesalAndroid/firebase/`). So even the WESAL push/admin functions may never have been deployed via the Firebase CLI from this repo.
- **Consequence:** if rules/functions were ever deployed from the repo root, WESAL's server side is effectively default-deny / absent, which alone would explain "messages don't arrive, nothing reaches admin, no push." **Verifying what is actually deployed in the Firebase console is step zero of any fix.**
- Client side is consistent: all repositories use the Hilt-provided Firestore instance for one named (non-default) database in project `idyllic-axon-mw1rw` (`core/di/AppDiModule.kt:28`); every direct `FirebaseFirestore.getInstance(...)` call passes the same DB id; `FirestoreRest.kt` targets the same project+DB over REST. DB-instance mismatch is **not** a client bug.

---

## Section 1 — Messaging / delivery / sync

| # | Verdict | Evidence (summary) |
|---|---------|--------------------|
| 1.1 Delivery + statuses + retry | **PARTIALLY / LIKELY BROKEN (stuck case)** | `ChatRepositoryImpl.sendTextMessage()` (~L855): UUID message `set()` then separate chat-doc `update()` (non-atomic). `MessageStatus.SENDING` is **never assigned anywhere** — sends write `SENT` directly (L904/1013/1191); no optimistic local echo for text, so an in-flight send is invisible. DELIVERED is advanced by receiver via fire-and-forget swallowed `update()` in `mapAndDecryptMessage()` and throttled `markIncomingMessagesDelivered()`; READ via `markChatAsRead()`. FAILED+retry exists for text (`ChatDetailViewModel._failedMessages`, `retryFailedMessage()`) and media (`PendingMediaUpload.retryUpload()`). **No timeout on any send `.await()`**; the atomic REST fallback `FirestoreRest.commitTextMessage()` exists but has **zero callers**. If message `set()` succeeds but chat `update()` fails, the peer's list never bumps and sender-side retry creates a duplicate (new UUID). |
| 1.2 Firestore paths/rules/listeners/timestamps | **PARTIALLY** | Paths/IDs/rules agree (`chats/{id}/messages/{id}`, deterministic `dm_<sortedUidA>_<sortedUidB>`, rules require ACCEPTED contact request + `senderId == auth.uid`). Listener errors are **swallowed everywhere** (`if (error != null) return@addSnapshotListener`, no log/UI) — a dead listener looks like "no new messages." **Message timestamps are client clock** (`System.currentTimeMillis()`); `FieldValue.serverTimestamp()` is used only for presence — cross-device clock skew corrupts ordering. Text is currently sent plaintext (`isEncrypted=false`). |
| 1.3 Send survives close/reopen | **MISSING (no outbox)** | Room (`WesalDatabase` v1) has only `CachedChatEntity`/`CachedMessageEntity` read-through caches; no pending-message table, no WorkManager. `_failedMessages`/`_pendingUploads` are in-memory in `ChatDetailViewModel` — lost on process death. Worse: `WesalApplication.clearStuckWriteQueueOnce()` calls `firestore.clearPersistence()` once per build flag, which **discards queued unsent writes**. |
| 1.4 Media upload in chats/stories | **PARTIALLY / LIKELY BROKEN (video/files)** | **Storage-rules path mismatch:** code uploads chat media to `images/`, `videos/`, `voices/`, `audios/`, `documents/{chatId}/…`, stories audio to `stories_audio/…` — **none of these prefixes exist in `WesalAndroid/storage.rules`** (which allows `chat_media/`, `voice_notes/`, `shared_files/`, `stories_media/`, …) → default-deny. Images survive only via a base64 `data:` fallback inlined into Firestore (≤760 px); **videos/documents > 450 KB fail outright**. No resumable uploads; retry restarts from byte 0. Progress UI does exist. |
| 1.5 Camera send path | **IMPLEMENTED (chain intact)** | `media/CameraCaptureScreen.kt`: CameraX → `cacheDir/camera/img_*.jpg`, preview + caption → `ChatDetailScreen` draft preview → `sendMediaMessage()`; hub path → story (`stories_media/`, rules-allowed ✅) or chat (inherits 1.4 ❌ for video). Captured photo is **never saved to the device gallery** (cacheDir only) and temp files aren't cleaned after send. |
| 1.6 Official WESAL welcome chat | **PARTIALLY** | Works via `AuthRepositoryImpl.sendSingleOfficialWelcomeIfNeeded()` (per-user `chats/wesal_official_<uid>`, gated by `welcomeSent`); per-user delete/archive is correct and doesn't affect others. `ChatRepositoryImpl.ensureOfficialWelcomeChat()` is **dead code**. Minor status-string inconsistencies (`"SENT"` vs DELIVERED logic; a lowercase/uppercase sender-id mismatch that never matches its exemption). |
| 1.7 Realtime lists | **PARTIALLY** | In-app realtime is real (snapshot listeners → `ChatsListViewModel`, Room first paint). Background push: the FCM *receiver* is complete and push *sender* functions exist in `WesalAndroid/firebase/functions` (`onNewMessagePush`) — but see Finding #0: no deployment config references them, so closed-app notification delivery is **unverifiable and doubtful**. Duplicate listener subscriptions exist (ChatDetail VM collects `observeChats()` twice). |

## Section 2 — Audio / calls / ringing / notifications (owner's top priority)

| # | Verdict | Evidence (summary) |
|---|---------|--------------------|
| 2.1 Calls end-to-end + reconnect | **PARTIALLY; reconnect LIKELY BROKEN** | Firestore signaling in `CallRepositoryImpl` (offer/answer in `calls/{id}`, ICE in `candidates` subcollection, CONNECTING→RINGING callee ACK transaction, 45 s no-answer → MISSED) and `WebRtcCallManager` (offer/answer, ICE buffering before remote description) are genuinely implemented; rules restrict calls to participants. **Reconnect is cosmetic:** `onIceConnectionChange()` and `onRenegotiationNeeded()` are **empty overrides**; `onConnectionChange()` calls `peerConnection.restartIce()` which can never take effect without a re-offer. `NetworkMonitor` is not used by any call code. A Wi-Fi↔mobile switch permanently kills media. No explicit `JavaAudioDeviceModule` configuration. |
| 2.2 Audio on earpiece/speaker/Bluetooth/wired/USB | **IMPLEMENTED (code-complete)** | `WebRtcCallManager.CallAudioRoute {EARPIECE, SPEAKER, BLUETOOTH, WIRED_HEADSET}`; detection covers `TYPE_BLUETOOTH_SCO/BLE_*` (API ≥ S, `BLUETOOTH_CONNECT`-gated), A2DP pre-S, `TYPE_WIRED_HEADSET/HEADPHONES`, `TYPE_USB_HEADSET/DEVICE`. Initial route: BT > wired > speaker (video) > earpiece. |
| 2.3 Routing switch / focus / mode / SCO / mic permission | **IMPLEMENTED (caveats)** | `setAudioRoute()`: `MODE_IN_COMMUNICATION`, `setCommunicationDevice()` on S+ with `isSpeakerphoneOn` fallback, pre-S `startBluetoothSco()`; `cycleAudioRoute()` wired to in-call UI; `AudioDeviceCallback` hot-plug handling; `endSession()` restores `MODE_NORMAL`, stops SCO, abandons focus. Caveats: `OnAudioFocusChangeListener` is an **empty lambda** (focus loss ignored); voice-note recorder/player (`VoiceRecorderManager`/`VoicePlayerManager`) have **no** audio-focus/attributes/routing at all (playback always on default music route). |
| 2.4 Ringing when backgrounded/killed | **PARTIALLY** | Chain exists: `onIncomingCallPush` function sends data-only high-priority FCM → `WesalFirebaseMessagingService.showIncomingCallNotification()` (full-screen intent → `IncomingCallActivity` with `showWhenLocked/turnScreenOn`, ringtone + vibration; Answer/Reject actions; foreground path via `MainViewModel.incomingCall`). **Gaps:** (a) the call notification/channel are **deliberately silent** (`wesal_calls_silent_v2`, `setSound(null,null)`, `.setSilent(true)`) — ringing is single-point-of-failure on the full-screen intent, which Android 14+ can deny → silent non-ringing notification; (b) **no Telecom `ConnectionService`** anywhere despite `MANAGE_OWN_CALLS`/`FOREGROUND_SERVICE_PHONE_CALL` being declared; (c) `CallForegroundService` starts only once a call is in progress, not during ringing; (d) **no battery-optimisation exemption handling**; (e) `onMessageReceived` defers to a DataStore read before showing anything. |
| 2.5 Tone + ringtone settings | **PARTIALLY (two systems, one dead)** | Live system: `UserPreferencesDataStore` per-account `notification_tone_uri`/`call_ringtone_uri` + Settings "Notification Preferences" dialog with `ACTION_RINGTONE_PICKER`, preview, reset-to-default. **Dead system:** `core/util/WesalTones.kt` (SharedPreferences) has a second, more prominent pair of Settings rows (L843–905) whose values **nothing in the app ever reads** for playback or channels — users set a tone there and hear no change. |
| 2.6 Channels actually use chosen tone; no double ring | **PARTIALLY** | Messages: yes for the DataStore tone (per-tone channel `"${CHANNEL_MESSAGES}_tone_<hash>"` with `setSound`); STORY/CHANNEL_POST notifications ignore it. Calls: `IncomingCallActivity` plays the DataStore ringtone (fallback: system default), looping. Double-ring is mostly engineered out (silent calls channel, legacy channel deleted in `WesalApplication`), with one residual risk: FCM full-screen intent **and** `MainActivity`'s incoming-call observer can both launch `IncomingCallActivity` (`singleTop`, no `onNewIntent`) → possible stacked second ringing instance. |
| 2.7 WebRTC ICE/STUN/TURN | **PARTIALLY; TURN effectively absent in default builds — LIKELY BROKEN on real NATs** | `io.getstream:stream-webrtc-android:1.2.2`. `WebRtcCallManager.buildIceServers()`: two Google STUN servers hardcoded; TURN appended only from `BuildConfig.TURN_URL/TURN_USERNAME/TURN_CREDENTIAL`, which `app/build.gradle.kts` fills from gradle properties/env (CI secrets; `.github/workflows` passes them as `ORG_GRADLE_PROJECT_WESAL_TURN_*`). **This checkout's `gradle.properties` contains no TURN keys**, so any build without CI secret injection is **STUN-only** → media fails behind symmetric NAT / many carriers even though signaling "connects." If configured, credentials are static and baked into the APK (extractable, not rotatable); **no short-lived/ephemeral TURN credential support**. (No credential values are reproduced here.) |
| 2.8 | — | Confirmed by code structure: messaging/ringing (FCM+Firestore) are independent of TURN; TURN only affects call media traversal. |

## Section 3 — Accounts / sessions

| # | Verdict | Evidence |
|---|---------|----------|
| 3.1 Login persistence; save-login choice | **PARTIALLY** | Firebase Auth default persistence (survives reboot) + Firestore persistent cache + cache-first startup routing (`MainViewModel.resolveInitialRouteFast`). **No "remember me" choice exists** — persistence is unconditional; no `BOOT_COMPLETED` receiver (nothing re-registers after reboot until next launch). |
| 3.2 Multi-account add/switch/remove | **PARTIALLY / instant switch LIKELY BROKEN** | Saved accounts (`UserPreferencesDataStore.SAVED_ACCOUNTS_JSON`, unencrypted) store **metadata only, no credential**; Firebase Auth has one `currentUser`, so "switch" = full re-authentication (Google picker or re-typed password). Remove only deletes the list entry. A second, dead implementation `settings/AccountSwitcher.kt` (plain SharedPreferences) cannot switch at all — its buttons just call `onSignOut()`; no call sites found. |
| 3.3 Per-account data isolation | **PARTIALLY (leakage risks)** | Good: most DataStore keys are `u_<uid>_*`; hidden-chat/2FA PIN material is PBKDF2 in `EncryptedSharedPreferences` per uid; E2EE keys are `<key>_<uid>`. Risks: **Room cache tables have no owner-uid column** — isolation depends on explicit clearing on sign-out/switch paths only; Coil `image_cache`/`decrypted_media` are global and not cleared on switch; some DataStore keys are global (theme/language fallbacks, pending invites); `E2EECryptoManager` falls back to an unscoped legacy private key. |
| 3.4 Account inactive until restart | **LIKELY BROKEN (structural causes)** | `WesalNavHost.startRoute` is `remember{}`-fixed for the graph's lifetime; its auth-change effect handles `uid == null` but not uid→uid changes, so screens depend on each ViewModel's own collectors after a switch. Combined with 3.2/3.3, stale/missing account after switch until process restart is a plausible, code-supported symptom. |
| 3.5 Devices/sessions screen; duplicates; revoke | **PARTIALLY; revocation LIKELY BROKEN as a security control** | Stable session ID (SHA-256 of `ANDROID_ID`) with merge-update in place (`AuthRepositoryImpl.registerDeviceSession`) — good. But: legacy/foreign session docs are never de-duplicated in `observeSessions()`; `lastActiveAt` is written only at login (heartbeats update the user doc, not the session doc) so displayed activity is stale; **`revokeSession()` only deletes the Firestore doc — it does not invalidate the Firebase Auth token and nothing checks session-doc existence**, so a "revoked" device stays logged in. Session link token is displayed in full + copied to clipboard + shown in a Toast. |
| 3.6 Credentials/tokens exposure | **PARTIALLY** | No password/token logging found anywhere; passwords masked in UI; keys/PINs in encrypted prefs. Exposure: the session link token UI behaviour above; admin identity constants (e-mails/UIDs/numeric IDs) are hard-coded in `Constants.kt` (mechanism only noted here). |

## Section 4 — Contacts / search

| # | Verdict | Evidence |
|---|---------|----------|
| 4.1 Contacts permission flow | **IMPLEMENTED (main screen)** | `NewChatContactsScreen`: Accompanist permission state, explicit consent card, settings deep-link for permanent denial, no crash on denial (`PhoneContactsHelper` wraps provider query in `runCatching`). Weaker in `ContactsInviteActivity` (auto-requests on first composition, no rationale first). |
| 4.2 Ordering/sections | **PARTIALLY** | Sections exist in order: requests → "Saved Contacts on WESAL" → (query-only) global search → "Other Phone Contacts — Invite". No standing middle tier of registered non-device accounts without a query. |
| 4.3 E.164 matching + privacy | **IMPLEMENTED (caveat)** | `PhoneUtils.normalizeToE164()` (country-aware, Arabic-Indic digits, trunk handling); matching sends **only SHA-256 hashes** (`findUsersByPhoneHashes`, chunked `whereIn`), opt-in via the consent card; raw address book is never uploaded. Caveat: hash is **unsalted** SHA-256 of the number — dictionary-reversible by enumeration. |
| 4.4 Name/nickname/username search, AR+EN | **PARTIALLY** | `WesalIdUtils.normalizeSearchText()` strips Arabic diacritics/tatweel and unifies letter forms. **But name search is not indexed:** `UserRepositoryImpl.searchUsers()` falls back to scanning only the **120 most recently created users** — older accounts are silently unfindable by name. No dedicated nickname field; no Latin diacritic folding. |
| 4.5 Search by WESAL numeric ID 10000–100000 | **PARTIALLY (deviates)** | Code's valid range is **10000–1,000,000**, not the spec's 10000–100000. Exact lookup (`findExactUserByNumericId`) is correct, but user-facing `searchUsers()` also does **prefix and contains matching** (and accepts a special `1001`), returning multiple accounts for partial IDs — not "exact account only." `findUserByPublicIdOrUid()` falls back to treating input as a Firebase UID, conflating the two ID spaces in that helper. |
| 4.6 Results live/correct; empty/error states | **PARTIALLY** | 250 ms debounce + cancellation in `ContactsViewModel`; empty state for search exists. But search is a one-shot `get()` whose errors are swallowed to `null` → **network failure is indistinguishable from "no results"**; results are not live; no empty state for a zero-contact address book. |
| 4.7 Internal admin accounts hidden | **PARTIALLY** | The secondary/setup admin is hidden end-to-end (`hiddenFromSearch`, filtered in search, phone matching, contacts sync). The owner admin is **deliberately surfaced** as the support contact. Hidden accounts remain directly resolvable via exact numeric ID / @handle lookups (no `hiddenFromSearch` check there). |

## Section 5 — Profile / cover / frames

| # | Verdict | Evidence |
|---|---------|----------|
| 5.1 Cover behind avatar (card + profile) | **IMPLEMENTED** | `SettingsScreen` account card (cover `matchParentSize` + scrim behind avatar) and `ProfileScreen`/`UserProfileDetailScreen` (16:9 cover box + 64 dp spacer + bottom-centre overlaid avatar). |
| 5.2 Change/delete cover + confirm | **IMPLEMENTED** | Full flow incl. `showDeleteCoverConfirm` AlertDialog → `UserRepositoryImpl.removeProfileCover()`. |
| 5.3 Crop tools + preview | **IMPLEMENTED** | Custom `CropActivity` (pan/pinch 1–6×, circle-avatar and 16:9 modes, ML-Kit background removal) + `AvatarPreviewConfirmDialog` before save. |
| 5.4 Persistence (Storage + DB ref) | **PARTIALLY ⚠️** | Good path uploads to Storage (`avatars/$uid/…`), saves URL, and **verifies by server read-back**. But the forbidden fallback still exists: `ImageEncode.uploadProfileMediaToStorageOrSmallFallback()` returns a **base64 `data:` string written into `photoUrl`/`coverUrl`** when Storage fails; same pattern for frame library images (≤ ~760 KB base64 in Firestore). |
| 5.5 Frame compositing | **PARTIALLY** | Transparent bundled frames + `FrameImageProcessor.makeBackgroundTransparent()` for uploads; `WesalAvatar` clips photo to circle, `Crop`/`TopCenter`, frame overlaid with `Fit`. The recent royal-lion change is coherent (real 1536×1536 RGBA asset; catalog default + admin both 0.396/0.496; 1.14 zoom removed). Deviations: `WesalAvatar` inflates aperture ×1.07 (photo circle 0.531 vs measured 0.496); **no frame-on-photo preview for end users** (admin panel only). |
| 5.6 Static+animated frames; pick/remove | **PARTIALLY** | 22 customer + 39 admin bundled frames + Firestore custom/GIF frames; 3 animation styles. **Picking is not self-service:** users can only *request* a frame (subscription dialog); granting/removal is admin-only. Battery: every animated avatar runs its own infinite transition (3 animations) in list rows with no visibility pause; the profile icon also pulses unconditionally. |
| 5.7 Official/team frames; admin management | **PARTIALLY** | Admin accounts are force-assigned the golden frame for all viewers (`toWesalUser`); frame-library CRUD is permission-gated. The **official WESAL chat itself gets `frameId=""`** in chat list/detail — no special frame there. |
| 5.8 Glow colours/intensity/speed | **PARTIALLY** | Rich colours (frame accent auto-extraction, 31 neon presets); neon intensity adjustable **by admin only**. **No frame-glow intensity control and no animation/glow speed control anywhere** (durations hard-coded). |
| 5.9 Consistent sizes; photo unobstructed | **PARTIALLY** | Proportions are size-relative and consistent; but a framed avatar's real footprint is **1.38× its nominal size** (a "54 dp" chat-list avatar occupies ~74.5 dp) — the main cross-screen surprise. |

## Section 6 — Verification badge / neon / ID

| # | Verdict | Evidence |
|---|---------|----------|
| 6.1 Customizable badges (shape+colour, red) | **PARTIALLY — shape MISSING** | Colour fully implemented: 30 `VerificationSealType` presets incl. RED/CRIMSON/RUBY, admin-applied with duration + audit. **Shape is not customizable:** `WesalVerifiedMark` always draws the same 24-point starburst + check; the model has no shape field and no admin UI offers one. |
| 6.2 Neon for name + ID | **IMPLEMENTED (admin-gated)** | 31 `NeonColorPreset`s; `setAccountNeonStyle()` (permission-checked, intensity clamped 0.15–1.0) writes to the user doc; applied to name and ID chip. Minor bug: `AccountShareScreen` styles ID/@ with `neonColor` ignoring `neonEnabled=false`. |
| 6.3 Badge+neon identical everywhere | **PARTIALLY (concrete drops)** | Full usage in chat list row, chat header, settings card, profile/detail, share, invite landing. **Dropped** in: contacts search rows (`NewChatContactsScreen` L542–550 — no neon, frameless avatar), contact-request rows, chat request rows (`ChatsListScreen` L889–960), profile visitors, and many secondary surfaces (stories, group members, channel screens, several admin avatars use bare `WesalAvatar`). |
| 6.4 ID under name + copy button | **PARTIALLY** | `WesalRoyalNameplateBanner` puts the `ID:` pill directly under the name and its copy copies only the numeric ID ✅. But `ProfileScreen`/`UserProfileDetailScreen` "Copy ID" buttons copy **`@publicId`** instead — inconsistent. |
| 6.5 UID never shown as WESAL ID | **IMPLEMENTED (caveat)** | All ID displays use `numericId`/`publicId`. Caveat: the blocked-users dialog renders raw Firebase UIDs as bare text (not labelled as WESAL ID). |
| 6.6 Single source for name/badge/neon | **IMPLEMENTED** | All fields live on `users/{uid}`, parsed in exactly one place (`UserRepositoryImpl.toWesalUser()`). Drift risk: chat rows consume denormalized `peer*` snapshots that can lag until the chat doc refreshes. |

## Section 7 — QR code

**Payload (exact):** `https://ais-pre-dcqe7rfl5fmp57d6kasklc-603239014289.europe-west3.run.app/join?id=<numericId>` (or `?id=<publicId>` if no numeric ID yet), ZXing, EC level M.

| # | Verdict | Evidence |
|---|---------|----------|
| 7.1 Real unique QR per account | **IMPLEMENTED** | `WesalQrCodeBox` renders a real ZXing QR of the per-account payload; numeric IDs are uniquely allocated server-side. |
| 7.2 In-app scan opens correct profile | **LIKELY BROKEN** | `WesalQrScannerDialog` (CameraX + ZXing, camera + gallery decode) is fully written but has **zero call sites** — no UI entry point exists, so in-app scanning is unreachable. The link-open path (`MainViewModel.handleIncomingUri` → `InviteLandingScreen`) works and handles deleted/hidden/unavailable accounts, and manual ID entry works — but not by scanning. |
| 7.3 Share/save QR; no sensitive data | **PARTIALLY** | Payload safety ✅ (no e-mail/phone/UID/token). But `saveQrBitmapToGallery()` and `shareQrBitmapViaFileProvider()` in `WesalQrCodeBox.kt` have **zero callers**; the share screen only shares the text invite link — no Save-QR button, no QR-image share. |
| 7.4 Two accounts → different QRs, correct profiles | **IMPLEMENTED (by construction)** | Generation is a pure function of the unique numeric/public ID; resolution is exact-match. Only the 7.2 scan entry point is missing. |

**Related config note:** the QR/invite/App-Link host is an AI-Studio preview host (`ais-pre-…run.app`, also the `AndroidManifest` App Links host and spec's invite base) — if that preview deployment goes away, all invite links/QRs die with it. The spec's stated invite link (`tinyurl.com/wesal-Messenger`) is not what's encoded.

## Section 8 — Hidden chats

| # | Verdict | Evidence |
|---|---------|----------|
| 8.1 Top lock icon removed | **IMPLEMENTED** | Chats top bar has only search; HomeScreen top bar has Verified/Camera/MoreVert only. Lock icons remain only contextually (hidden-mode banner, per-row locked badges). |
| 8.2 Unlock ONLY via search-box password | **PARTIALLY** | Search-box path is real and correct-password-gated (`ChatsListViewModel.updateSearchQuery` → `verifyHiddenPassword`). But a second path exists: Settings → password **dialog** (`openHiddenChatsFromSettings`/`requestOpenHiddenChats`), and if **no password is set**, that trigger opens hidden chats with **no credential at all**. Per-chat locked chats use a separate PIN dialog. |
| 8.3 Hidden from results/notifications/recents | **PARTIALLY** | List/search filtering ✅; FCM service suppresses notifications for locally-hidden chat IDs ✅. Server-side: the function's hidden-chat branch reads `users/{uid}.hiddenChatIds`, a field **the Android app never writes to Firestore** → dead branch. **Recents/screenshots: no `FLAG_SECURE`** on MainActivity/Home/ChatsList (only ChatDetail/CallActivity/story viewer) → unlocked hidden list can appear in Recents thumbnails. Room caches hidden chats' previews unencrypted on disk (filtered only at VM layer). |
| 8.4 Per-account + secure password storage | **IMPLEMENTED** | Per-UID DataStore keys; PBKDF2-HmacSHA256 (32k iterations, random salt, constant-time compare) in `EncryptedSharedPreferences`. Weakness: silent fallback to plain `MODE_PRIVATE` prefs if encrypted prefs fail to initialise. Nothing sent to Firestore. |
| 8.5 Hide ≠ delete; unhide | **IMPLEMENTED** | Hiding only mutates the local ID set; unhide via hidden-view menu and a recovery-verified "Unhide All". |

## Section 9 — Admin / moderation / verification / reports

| # | Verdict | Evidence |
|---|---------|----------|
| 9.1 Panel functions/buttons | **IMPLEMENTED (client)** | `AdminVerificationScreen.kt` (4,256 lines, 22 permission-gated sections) wired to `UserRepositoryImpl` with busy/status reporting; plus legacy `AdminVerify.kt` tool that re-verifies admin server-side per action. |
| 9.2 Requests reach admin + notify | **PARTIALLY** | `subscription_requests` (doc ID as reference), `reports` (status NEW), support tickets (real `WS-######` reference) are all written with requester/status/time; functions `onSubscriptionRequestCreated`/`onReportCreated`/`onSupportTicketCreated` push-notify admins. **Gap: support tickets never appear in the admin panel (see 9.7).** |
| 9.3 Subscription verification accept/reject + reason | **IMPLEMENTED** | `reviewSubscriptionRequest()` writes status + `adminResponse` + reviewer + time, actually grants seal/frame on approval, and audit-logs the decision. (A parallel callable function `setAccountVerification` exists but the panel doesn't call it.) |
| 9.4 Moderator permissions server-enforced; no self-grant | **PARTIALLY** | Rules are real: `isSuperAdmin()` (registry doc or hard-coded allow-list), `isActiveModerator()` + `hasModPermission(key)` from `moderators/{uid}`; `super_admins` writes denied to everyone; user-doc create/update block self-setting verification/ban/frame/neon fields. **Weaknesses:** a moderator's update of a user doc is **not field-scoped** — any moderator with *any one* permission can update a non-protected user's whole document at the rules layer (client `require()`s are not a server boundary); `phone_uniqueness` and `wesal_id_index` are writable by any signed-in user; `moderators`/`super_admins` are readable by any signed-in user. All void if the root Sabq rules are the deployed ones (Finding #0). |
| 9.5 Official/team/main-chat photo + frames | **PARTIALLY** | Frames ✅ (incl. global defaults batch, capped at 500 users). Team channel photo only indirectly (auto-synced from owner admin's profile photo; generic channel update exists). **No dedicated control for the official/main chat's photo** — only its wallpaper (`setChatOfficialWallpaper`, owner-super-admin). |
| 9.6 Star/favourite top button | **PARTIALLY** | No star button exists on the chats top bar (that specific button is **MISSING**). Real persisted star features exist elsewhere: profile favourite → Firestore `contact_lists` "المفضلة"; message starring (per-UID, capped 200) with a Starred Messages dialog. |
| 9.7 Support from 3-dot menu | **PARTIALLY — last mile broken** | User side is complete (`HomeScreen` MoreVert → `SupportTicketsDialog`: create/list/threaded replies). Tickets reach Firestore + admin push. **But `observeAllSupportTickets()` has no UI caller** — the admin panel has no support section, so an admin cannot open/reply/close a ticket in-app. |
| 9.8 Audit-log clearing is real + authorised | **IMPLEMENTED** | `clearAuditLogs()` batch-deletes (350 at a time) until empty across the three audit collections, deletes sibling docs sharing `operationId` (anti-reappearance), super-admin only in client **and** rules (`allow delete: if isSuperAdmin()`, update denied). |
| 9.9 Reports in admin + logging | **IMPLEMENTED** | `AdminReportsSection` with details, status filters; `updateReportStatus()` permission-checked, logged (`REPORT_<status>`); even opening a reported chat is audit-logged. Rules restrict reports read/update to super-admin/`canManageReports`. |
| 9.10 Real success/failure; no double-submit | **PARTIALLY** | Every op reports success/failure from the repository `Result`. Double-submit protection is weak: one global `_busy` flag, and most buttons don't bind `enabled = !busy` — double-taps can fire twice (mitigated by mostly idempotent merge writes). |
| 9.11 Panel breadth (warn, hide, announcements, stats, inspect) | **IMPLEMENTED** | Present and permission-gated; user inspection is itself audit-logged. Stats use `users.limit(500)` scans (see §13). |

## Section 10 — Ban / delete

| # | Verdict | Evidence |
|---|---------|----------|
| 10.1 Ban blocks services + ban log | **PARTIALLY** | `banUser()` (permission-checked, protected targets blocked) sets `isBanned/banType/banReason/banExpiresAt/hiddenFromSearch` and audit-logs it. **Enforcement is client-side only** (`assertUserNotBannedOrSignOut`, MainViewModel gate, send-path `require`s). |
| 10.2 Deletion logged + re-register block | **PARTIALLY** | **No dedicated `deleted_accounts` collection** — deletion is an `admin_audit_logs` entry (`USER_DELETED_PERMANENT`) + a scrubbed tombstone user doc. Re-registration block is real for captured identities: SHA-256 `banned_identifiers` (`email_<hash>`, `phone_<hash>`) checked in registration flows. New e-mail/phone re-registers freely. `banned_identifiers` is readable by any signed-in user. |
| 10.3 Server-side enforcement | **MISSING** | `firestore.rules` **never reads `isBanned`**; no Cloud Function revokes the Auth token or sets a `banned` claim. A banned user with a valid token and a modified client can still read/write chats, groups, stories, and calls directly. |
| 10.4 Temporary vs permanent shown | **IMPLEMENTED** | Model + admin dialog + list filters + auto-expiry in auth/MainViewModel; unban clears fields + identifier hashes + logs. |
| 10.5 Retention honesty / minimal record | **PARTIALLY** | Permanent delete is extensive (private data, sessions, presence, stories, requests, official chat) and the retained record is minimal (hashes + tombstone metadata). But **the user's messages in other people's chats are NOT deleted**, and no in-app policy text disclosing that (or indefinite hash retention) was found. Soft delete retains everything. |
| 10.6 Confirmation + who/when/why | **IMPLEMENTED** | Reason required, confirm dialogs, protected targets hard-blocked, `writeAdminActionLog` records admin/target/time/reason for ban/unban/delete/warn. |

## Section 11 — Themes

| # | Verdict | Evidence |
|---|---------|----------|
| 11.1 Personal theme per user | **IMPLEMENTED** | Per-UID DataStore presets (25 accent + 8 surface in `Theme.kt`); purely local. |
| 11.2 Admin global theme: publish/preview/revert | **PARTIALLY — preview MISSING** | Publish to `system_config/global_appearance` (permission-checked in client + rules) ✅; revert via "restore default" (saves `enabled=false`) ✅. **No true preview:** the admin edits a draft of colour chips; nothing renders the app in the draft theme before "apply to everyone." |
| 11.3 Central config + precedence | **IMPLEMENTED** | `observeGlobalAppearance()` snapshot listener on all clients. Precedence is explicit and total: **global (when enabled) wholly overrides personal presets** — deterministic, but users get no personal-override option. |
| 11.4 Colours/glow + contrast/accessibility | **IMPLEMENTED** | Large preset libraries; `WesalTheme` rejects wrong-luminance global colours and force-corrects low-contrast text; per-user high-contrast setting exists. |
| 11.5 Identity optional/reversible | **PARTIALLY** | Brand defaults untouched unless admin enables global config or user picks a preset. Exception: admin global-frame operations batch-**overwrite** users' own `frameId/iconId` (up to 500 users) with no per-user opt-out. |

## Section 12 — Broadcast / groups / privacy

| # | Verdict | Evidence |
|---|---------|----------|
| 12.1 Broadcast lists (separate 1-to-1 deliveries) | **IMPLEMENTED** | `ChatRepositoryImpl.sendBusinessBroadcast()` loops recipients, sending into each one's direct chat — no shared group, recipients invisible to each other. Caveats: sequential (slow at scale); requires an accepted-contact chat per recipient, non-contacts fail into the result map. |
| 12.2 Groups (create/members/name/photo/messaging) | **IMPLEMENTED** | `GroupRepositoryImpl` (batch create of `groups/{id}` + linked `chats/grp_<id>`, admin-only info edits mirrored to chat doc, add/remove/roles/leave, join modes + invite codes + join requests); rules: members-only read, creator must be admin+member. |
| 12.3 Broadcast vs group separation | **IMPLEMENTED** | Separate UI tabs with explanatory copy; separate collections (`groups` vs owner-only `broadcast_lists`) and separate rules. |
| 12.4 "Who can add me to groups" setting | **IMPLEMENTED** | `GroupAddPrivacy {EVERYONE, CONTACTS, NOBODY}` in model, Settings UI, persisted locally **and** on the user doc. |
| 12.5 Server-side enforcement of 12.4 | **PARTIALLY (client-only)** | Enforcement is in `GroupRepositoryImpl.filterAllowedGroupMembers()` (used by create/add; clear Arabic error when all are blocked; partial adds silently drop blocked users). **Rules never read `groupAddPrivacy`** and a group admin's `memberIds` update is unrestricted — a modified client can add a NOBODY user directly. No function performs the check. |

## Section 13 — Performance / cache

| # | Verdict | Evidence |
|---|---------|----------|
| 13.1 Slowness causes | **CONFIRMED, several** | (a) **No pagination anywhere:** `observeMessages()` listens to the *entire* messages subcollection (orderBy only) and decrypts + Room-upserts every message on every snapshot; `observeChats()` re-maps all chats per snapshot with per-peer user fetches (TTL-cached — partial mitigation). (b) ~173 `.get()` calls; admin stats/search scan `users.limit(500/250)`; `markChatAsRead()` fetches all SENT/DELIVERED unbounded; delivered-marking runs inside the chat-list read path (throttled 5 s). (c) Base64-in-Firestore fallbacks inflate docs (see 1.4/5.4). (d) 82 `addSnapshotListener` sites, some nested `flatMapLatest` chains. (e) Some main-thread file walks in cache-size/clear functions. |
| 13.2 Pagination/cache without stale-as-fresh | **PARTIALLY** | No cursor pagination at all. Layered cache is real (Firestore persistent cache, Room, Coil 25% memory + 100 MB disk). Room is emitted only until the first remote snapshot (good), but cached data is visually indistinguishable from fresh, listener errors are swallowed (UI can show cache forever), and `clearPersistence()` per build flag discards the offline cache (see 1.3). |
| 13.3 Loading stops + error/retry | **PARTIALLY / LIKELY BROKEN in chats list** | **The chats list has no loading or error state at all** — an empty list renders "No chats yet," so a slow/failed first load is indistinguishable from an empty account, with no retry. Chat detail has send/upload retry; admin ops reliably reset busy. Many repository flows convert listener errors into `emptyList()`, presenting failure as emptiness. |
| 13.4 Clear-cache safety | **IMPLEMENTED (caveat)** | `clearMediaCache()` deletes only an allow-list of `cacheDir` subfolders + temp files + Coil memory cache; DataStore/Room/Firestore/photos untouched; no resurrection path. Caveat: it deletes Coil's disk-cache files under a live instance instead of calling `diskCache.clear()`. |
| 13.6 Listener/task cleanup | **IMPLEMENTED (mostly)** | Dominant pattern is correct: `callbackFlow + awaitClose { reg.remove() }`, auth listeners removed in `awaitClose`, `WhileSubscribed(5000)`, `flatMapLatest` re-keying on account switch (+ user-cache clear, hidden-unlock reset). Exceptions are app-lifetime by design (Application auth listener, ProcessLifecycle observer). |

## Manifest / Gradle / build configuration (coordinator pass)

- **Manifest permissions:** present — INTERNET, CAMERA, RECORD_AUDIO, MODIFY_AUDIO_SETTINGS, BLUETOOTH_CONNECT, POST_NOTIFICATIONS, VIBRATE, WAKE_LOCK, USE_FULL_SCREEN_INTENT, FOREGROUND_SERVICE (+ CAMERA/MICROPHONE/PHONE_CALL types), READ_CONTACTS, READ_MEDIA_*, ACCESS_FINE/COARSE_LOCATION. **Missing:** legacy `BLUETOOTH`/`BLUETOOTH_ADMIN` (needed for SCO on API 26–30; minSdk is 26), `REQUEST_IGNORE_BATTERY_OPTIMIZATIONS` (never requested — see 2.4). Declared-but-unused: `MANAGE_OWN_CALLS`, `FOREGROUND_SERVICE_PHONE_CALL` (no Telecom integration), `WRITE_CONTACTS`.
- **Services/activities:** FCM service ✅; `CallForegroundService` declared `foregroundServiceType="camera|microphone"` ✅ (started only in-call); `IncomingCallActivity`/`CallActivity` with `showWhenLocked`/`turnScreenOn` ✅. Default notification channel id in manifest meta-data is `wesal_messages`, matching `Constants.CHANNEL_MESSAGES`.
- **Notification channels (`WesalApplication.createNotificationChannels`):** messages channel is created with **default sound** (the per-tone channel trick happens later in the FCM service); calls channel is intentionally silent (see 2.6). Channels are immutable after creation — tone changes that rely on channel sound need new channel IDs (the message flow does this; the calls flow does not need to, since the activity plays the ringtone).
- **`WesalApplication` startup risks:** `configureFirestoreOfflinePersistence()` then `clearStuckWriteQueueOnce()` calls `firestore.clearPersistence()` during `onCreate` — `clearPersistence()` is documented to fail if the client has already been used, and if it succeeds it wipes queued writes (see 1.3). Presence writes fire on every process foreground/background with no failure handling.
- **Gradle (`app/build.gradle.kts`, `libs.versions.toml`):** AGP 8.7.3, Kotlin 2.0.21, Compose BOM 2024.11.00, Firebase BOM 33.6.0, Stream WebRTC 1.2.2, CameraX 1.4.0, Room 2.6.1, Hilt 2.52 — coherent, no obvious version conflicts. `targetSdk/compileSdk 35`, `minSdk 26`, arm64-v8a only. TURN fields are generated from env/gradle properties (CI secrets) — correct mechanism, empty by default (see 2.7). Release: minify + shrinkResources on; release signing only if keystore properties are supplied (otherwise the release build is unsigned/default). `versionCode` is hard-coded to **1** (versionName embeds git SHA + build time) — Play Store updates would be impossible without changing this. Debug signing uses the checked-in `wesal-debug.keystore` (present in both repo root and `WesalAndroid/app/`).
- **Firebase project consistency:** `google-services.json` project is `idyllic-axon-mw1rw` (matches the spec) and contains the `com.wesal.messenger` client (plus two unrelated `com.livo.*` clients). The spec's Firebase project matches; the **named Firestore DB** the app uses is an AI-Studio-style database, not `(default)` — any console work must target that database.
- **Tests present:** 2 unit-test files (`CoreDomainUnitTest`, `WesalLogicUpgradesTest`) + 1 UI smoke test + a rules test file at repo root that belongs to the Sabq app. Coverage is thin relative to §15's acceptance list; none of §15's 16 acceptance tests can be run from code alone (they need two real devices/accounts).

---

# Prioritized fix list

## P0 — breaks core use

**P0-1. Verify/deploy the correct server artefacts (Finding #0).**
Root cause: two projects in one repo; WESAL functions have no deployment config; root rules are another app's default-deny rules.
Files/config: `WesalAndroid/firebase.json` (add `functions` + `storage` entries), `WesalAndroid/firestore.rules`, `WesalAndroid/storage.rules`, `WesalAndroid/firebase/functions/`; quarantine/rename the root Sabq `firebase.json`/`firestore.rules`/`storage.rules`/`functions/` so nobody deploys from root. Verify in the Firebase console (named DB `ai-studio-livo-…`) which rules + functions are actually live.

**P0-2. Chat media uploads go to Storage paths the rules deny.**
Root cause: code paths (`images/ videos/ voices/ audios/ documents/{chatId}`, `stories_audio/`) don't exist in `WesalAndroid/storage.rules` → videos/files > 450 KB always fail; images silently degrade to base64.
Files: `data/repository/ImageEncode.kt` (`uploadFileToFirebaseStorage` path selection in `ChatRepositoryImpl.sendMediaMessage` ~L965–978, `StoryRepositoryImpl`), and/or `WesalAndroid/storage.rules` (add the exact prefixes with participant checks). Decide one canonical scheme (`chat_media/{chatId}` etc. already in rules) and align code to it; remove the base64 fallback for anything but tiny images.

**P0-3. Message sends can hang forever; no SENDING state, no outbox, no timeout.**
Root cause: chained `.await()`s with no timeout on a gRPC stream the codebase itself documents as stall-prone; the finished REST fallback was never wired in.
Files: `data/repository/ChatRepositoryImpl.kt` (`sendTextMessage`/`sendMediaMessage`/`sendLocationMessage` — add timeout, wire `FirestoreRest.commitTextMessage()` as fallback, make message+summary write atomic), `data/repository/FirestoreRest.kt`, `chat/ChatDetailViewModel.kt` (optimistic local echo with real SENDING status; persist failed messages), `data/local/*` (add a Room outbox table + retry on launch/connectivity), `WesalApplication.kt` (stop calling `clearPersistence()` in a way that can drop queued writes).

**P0-4. Calls: TURN missing in practice → no media on many real networks.**
Root cause: TURN only via CI-secret BuildConfig; default/local builds are STUN-only.
Files: `app/build.gradle.kts` (`readTurnConfig`/BuildConfig fields), `.github/workflows/*` (confirm secrets are actually set for release builds), `calls/WebRtcCallManager.kt` (`buildIceServers()`). Proper fix: fetch short-lived TURN credentials from a backend endpoint/function instead of static APK-baked credentials; owner must rotate the TURN credentials that were shared in a screenshot and supply new ones via secrets (do not commit them).

**P0-5. Calls: ICE restart/reconnect is a no-op.**
Root cause: `restartIce()` with empty `onRenegotiationNeeded()`/`onIceConnectionChange()` — no re-offer is ever created.
Files: `calls/WebRtcCallManager.kt` (implement renegotiation on ICE DISCONNECTED/FAILED, recreate offer with `iceRestart=true` through the existing Firestore signaling), `calls/CallActivity.kt` (drive retry UI from real ICE state; use `core/network/NetworkMonitor.kt`).

**P0-6. Ringing depends solely on the full-screen intent; call channel/notification are silent by design.**
Root cause: `wesal_calls_silent_v2` channel + `.setSilent(true)` notification; if FSI is denied (Android 14+) there is no audible fallback; no battery-exemption handling; no Telecom integration.
Files: `WesalApplication.kt` (channels), `notifications/WesalFirebaseMessagingService.kt` (`showIncomingCallNotification` — add an audible fallback path when FSI can't fire), `calls/IncomingCallActivity.kt`, `AndroidManifest.xml` (consider `REQUEST_IGNORE_BATTERY_OPTIMIZATIONS` flow + legacy `BLUETOOTH` permissions for API 26–30).

## P1 — major function broken / security-relevant

**P1-1. Ban is client-enforced only (§10.3).** Rules never check `isBanned`; no token revocation/claims. Files: `WesalAndroid/firestore.rules` (add ban check via user-doc lookup in write rules), `WesalAndroid/firebase/functions/` (add callable/auth hook to set a `banned` claim + revoke refresh tokens), `data/repository/UserRepositoryImpl.kt` (`banUser`).

**P1-2. Support tickets have no admin UI (§9.7).** `observeAllSupportTickets()`/`updateSupportTicketStatus()` exist with zero UI callers. Files: `admin/AdminVerificationScreen.kt` (add a Support section consuming them), `data/repository/UserRepositoryImpl.kt`.

**P1-3. In-app QR scanning + QR save/share are dead code (§7.2/7.3).** `WesalQrScannerDialog`, `saveQrBitmapToGallery()`, `shareQrBitmapViaFileProvider()` have zero call sites. Files: `profile/AccountShareScreen.kt` (add Scan / Save / Share-QR actions), `presentation/components/WesalQrScannerDialog.kt`, `WesalQrCodeBox.kt`.

**P1-4. Dead tone picker misleads users (§2.5).** `WesalTones` SharedPreferences system is written by prominent Settings rows and read by nothing. Files: `settings/SettingsScreen.kt` (remove/repoint the WesalTones rows to the DataStore system), `core/util/WesalTones.kt` (delete or wire), `data/local/UserPreferencesDataStore.kt`.

**P1-5. Account switching is re-login; stale-account-until-restart (§3.2/3.4).** Files: `settings/AccountSwitcher.kt` (remove dead implementation), `presentation/WesalNavHost.kt` (react to uid→uid changes; re-key/reset back stack + ViewModels on switch), `settings/SettingsScreen.kt` + `SettingsViewModel` (real switch flow), `data/local/WesalDatabase.kt`/entities (add owner-uid column to Room caches or clear reliably on every switch path).

**P1-6. Session revocation is cosmetic (§3.5).** Files: `data/repository/UserRepositoryImpl.kt` (`revokeSession` — pair with token revocation via function, and a client check that its own session doc still exists), `AuthRepositoryImpl.kt` (write `lastActiveAt` on heartbeat).

**P1-7. Name search scans only the 120 newest users; search errors look like "no results" (§4.4/4.6).** Files: `data/repository/UserRepositoryImpl.kt` (`searchUsers` — add a normalized-name index field + prefix queries; stop swallowing errors to empty), `contacts/ContactsViewModel.kt`.

**P1-8. Numeric-ID search/spec mismatch (§4.5).** Decide the real range (spec 10000–100000 vs code 10000–1,000,000) and make user-facing search exact-only. Files: `core/util/WesalIdUtils.kt`, `data/repository/UserRepositoryImpl.kt` (`searchUsers`, `findUserByPublicIdOrUid` UID fallback).

**P1-9. Group-add privacy enforced client-side only (§12.5).** Files: `WesalAndroid/firestore.rules` (`groups` create/update must respect invitees' `groupAddPrivacy`), `data/repository/GroupRepositoryImpl.kt`.

**P1-10. Moderator rules too broad (§9.4).** A moderator with any single permission can update whole user docs at the rules layer; `phone_uniqueness`/`wesal_id_index` writable by any signed-in user; admin registries world-readable to signed-in users. Files: `WesalAndroid/firestore.rules` (field-scoped moderator updates per permission; restrict index collections and registry reads).

**P1-11. Base64-in-Firestore fallbacks (§5.4/13.1).** Files: `data/repository/ImageEncode.kt` (`uploadProfileMediaToStorageOrSmallFallback`, `uploadFileToFirebaseStorage`), `core/util/WesalFrameLibrary.kt` (`processAndStore`). Fail loudly instead of silently storing data-URLs (depends on P0-2 being fixed first).

**P1-12. Hidden chats leak via Recents + dead server branch (§8.3).** Files: `MainActivity.kt`/`presentation/HomeScreen.kt` (FLAG_SECURE while hidden mode is unlocked), and either write `hiddenChatIds` to the user doc (so `onNewMessagePush`'s branch works) or remove the dead branch and document client-only suppression.

**P1-13. Chats list has no loading/error state (§13.3).** Files: `chat/ChatsListScreen.kt`, `chat/ChatsListViewModel.kt` (expose loading/error from `observeChats`; stop converting listener errors to silent empty lists in repositories).

## P2 — polish / consistency / performance

- **Badge/neon/frame consistency (§6.3):** pass `frameId`/neon/badge params in contacts search rows, contact/chat request rows, profile visitors, stories/group/channel avatar usages (`contacts/NewChatContactsScreen.kt`, `chat/ChatsListScreen.kt`, `profile/ProfileScreen.kt`, `stories/StoriesScreen.kt`, `groups/GroupsScreen.kt`, `channels/ChannelDetailScreen.kt`). Also fix `AccountShareScreen` ignoring `neonEnabled=false` for the ID, and unify "Copy ID" to copy the numeric ID everywhere (§6.4).
- **Badge shapes (§6.1):** add a `shape` field to `VerificationSealType` + admin picker + `WesalVerifiedMark` variants.
- **Frames (§5.5–5.9):** user-facing frame picker with framed preview (today: admin-granted only); remove the ×1.07 aperture inflation or document it; add frame-glow intensity + animation-speed controls; pause infinite avatar animations off-screen (battery); official WESAL chat should get its special frame (`frameId=""` today); framed-avatar 1.38× footprint should be accounted for in list layouts.
- **Voice notes (§2.3):** add audio-focus/attributes + earpiece routing to `VoicePlayerManager`, focus + permission check to `VoiceRecorderManager`.
- **Performance (§13):** paginate `observeMessages` (limit + load-older), cap `markChatAsRead` fetches, replace admin `limit(500)` scans with aggregates, call Coil `diskCache.clear()` in `clearMediaCache`, de-duplicate `observeChats()` subscriptions.
- **Hidden chats (§8.2):** remove the no-password bypass and align the unlock path with the spec (search box), or amend the spec; remove the plaintext-prefs fallback in the secure vault.
- **Themes (§11.2/11.5):** true global-theme preview before publish; per-user opt-out from admin global-frame overwrites.
- **Admin (§9.10):** bind `enabled = !busy` on admin action buttons.
- **Contacts (§4.2/4.7):** standing "registered accounts" tier; `hiddenFromSearch` check in exact-ID/handle lookups; salted/phone-hash privacy upgrade (e.g. HMAC with a server-held key) for phone matching.
- **Camera (§1.5):** save captured photos to MediaStore when the user expects "saved"; clean temp files after send.
- **Timestamps (§1.2):** switch message/chat timestamps to `FieldValue.serverTimestamp()`.
- **Invite/QR host (§7):** move invite/App-Link base from the AI-Studio preview host to a durable owned domain; update `Constants.WEB_BASE_URL`, Manifest App Links, and QR payload together.
- **Build (§16):** bump `versionCode` per release; ensure release signing properties are set in CI; delete or fix the dead `ChatRepositoryImpl.ensureOfficialWelcomeChat()` and `FirestoreRest` unused paths (after P0-3 wires the latter in).
- **Manifest:** drop unused `WRITE_CONTACTS`; either implement Telecom or drop `MANAGE_OWN_CALLS`/`FOREGROUND_SERVICE_PHONE_CALL`.

---

## What cannot be fixed or verified from code alone

1. **What is actually deployed** — live Firestore/Storage rules, whether the WESAL Cloud Functions (push, admin notifications) are deployed at all, and App Check enforcement. Needs Firebase console access for project `idyllic-axon-mw1rw`, named DB `ai-studio-livo-…`.
2. **TURN service** — whether CI secrets for TURN are set, whether the TURN server works, and rotation of the credentials that appeared in a user-shared screenshot. Needs the owner's TURN provider + GitHub/CI secret access. No credential values were copied into this report.
3. **Real-device behaviour (§14/§15 acceptance tests)** — two-device message delivery, call audio on earpiece/speaker/Bluetooth/USB, ringing with the app killed on real OEM skins (Samsung/Xiaomi battery killers), FSI permission state on Android 14+, account-switch and cache-clear scenarios. None of this is verifiable statically; the audit only establishes that the code paths exist or are missing.
4. **Build (§16)** — `./gradlew clean / testDebugUnitTest / assembleDebug` cannot run in this VM (no Java/Android SDK), so no BUILD SUCCESSFUL claim is made. Existing tests are 2 unit files + 1 UI smoke test, far short of §15's 16 acceptance scenarios.
5. **Data-dependent questions** — whether existing production user docs carry the fields the code expects (`hiddenChatIds` is never written by the app; legacy session docs causing duplicates; `frameId` overwrites), and whether the deployed Storage bucket matches either rules file. Needs a Firestore/Storage data inspection.
6. **Invite-link liveness** — whether the AI-Studio preview host encoded in every QR/invite link is still serving; needs a live check and, long-term, an owned domain.
