# FIXLOG R5 (addendum) — Out-of-app notifications without a push server + tone file import

Date: 2026-11-27. Base: working tree after the round-5 Supabase phone rewire
(FIXLOG_R5_SUPABASE_CLIENT.md). Nothing committed or pushed. No phone/auth code
touched (the `M` entries for AuthRepositoryImpl / PhoneOtpLogic / PhoneLoginScreen
etc. in git status are the pre-existing R5 rewire, not this task).

## Audit findings (before any change)

### Notifications today
1. **FCM path is complete but starved.** `notifications/WesalFirebaseMessagingService.kt`
   handles MESSAGE / GROUP_MESSAGE / STORY / CHANNEL_POST / SYSTEM / INCOMING_CALL
   data messages with hidden-chat suppression, archived+keep-muted handling, global
   per-type toggles, per-tone channels, and full-screen-intent call notifications
   (answer/reject actions, audible fallback channel). BUT the only sender of those
   messages is Cloud Functions, which cannot be deployed on this project — so when
   the app process is dead, nothing arrives. There was **no fallback**.
2. **In-app call detection only.** Incoming calls are detected by
   `CallRepositoryImpl.observeIncomingCalls()` (Firestore: `calls where calleeId ==
   uid and status in (CONNECTING, RINGING)`, 90 s freshness window) →
   `MainViewModel.incomingCall` → `MainActivity` launches `IncomingCallActivity`.
   Works only while the process (and a started MainActivity collector) is alive.
3. **Foreground services:** only `calls/CallForegroundService` (ongoing-call,
   mic/camera types). No persistent listener service existed.
4. **Boot:** no `BOOT_COMPLETED` receiver existed, although sessions DO persist
   across reboots (Firebase Auth persistence + the app's saved-accounts store;
   `WesalApplication.rememberSignedInAccountLocally` relies on the auth listener
   firing with a restored user at process start). A boot receiver was therefore
   justified.
5. **Channels** (created deferred in `WesalApplication`): `wesal_messages` (HIGH),
   `wesal_calls_silent_v2` (silent — FSI path), `wesal_calls_audible_v1` (default
   ringtone), `wesal_stories`, `wesal_channels`, `wesal_system` (LOW). Per-tone
   variants are created on demand with id `<base>_tone_<toneUri.hashCode()>`
   (channel sound is immutable, hence one channel per tone).
6. **Per-chat mute** exists as the chat doc's `mutedBy` map (→ `ChatPreview.isMuted`).
   The FCM path cannot see it (server payloads don't carry it); a Firestore-listener
   path can, and this implementation does.
7. **Hidden chats:** `AppUserSettings.hiddenChatIds`; FCM suppresses them entirely.
8. **Battery-exemption card** (§2.4) already exists in the Notification Preferences
   dialog — the user-facing mitigation for OEM killers, complementary to the new
   service.
9. Settings storage is the per-account DataStore `UserPreferencesDataStore`
   (`settingsFlow: Flow<AppUserSettings>`), injected into services via Hilt field
   injection (the FCM service is the pattern).

### Tones today (spec §2.5)
1. Settings entries EXIST: the "Notification Preferences" dialog in
   `settings/SettingsScreen.kt` has two `SoundPickerCard`s — «نغمة الإشعارات»
   (`strings.notificationToneTitle`) and «نغمة رنين المكالمات»
   (`strings.callRingtoneTitle`) — each showing the current choice's title
   (RingtoneManager title, «الافتراضي» fallback).
2. System tones via `RingtoneManager.ACTION_RINGTONE_PICKER` with
   TYPE_NOTIFICATION / TYPE_RINGTONE respectively. ✅
3. Preview playback exists (play/stop toggle in the dialog). ✅
4. Persistence: per-account DataStore `notificationToneUri` / `callRingtoneUri`. ✅
5. Application: message notifications ride the per-tone channel (FCM service);
   `IncomingCallActivity` plays `callRingtoneUri` itself via RingtoneManager,
   falling back to the default ringtone. ✅
6. **MISSING (the gap closed here): «إضافة من ملفاتي»** — there was no SAF
   `OpenDocument` import for tones, no copy into app-private storage, and no
   persistable URI permission anywhere.
7. `core/util/WesalTones.kt` is dead code (SharedPreferences-based; superseded by
   the DataStore picker; referenced by nothing). Left untouched.

## Part A — implementation

### New files
- `notifications/WesalListenerService.kt` — Hilt-injected foreground service
  (`foregroundServiceType="remoteMessaging"`), started/stopped with the session:
  - **Lifecycle:** `WesalApplication`'s existing auth-state listener now starts it
    on any signed-in state (cold start with persisted session, fresh sign-in,
    account switch) and stops it on sign-out. The service also registers its own
    auth listener: sign-out → remove listeners + `stopSelf()`; uid change → rebind
    (account switching safe). `onStartCommand` returns START_STICKY and self-stops
    if started while signed out.
  - **Persistent notification:** minimal honest Arabic — title «وصال متصل», text
    «الخدمة شغالة في الخلفية عشان توصلك الرسائل والمكالمات فوراً» — on the LOW
    `wesal_system` channel, tap opens MainActivity.
  - **Calls listener:** the exact `observeIncomingCalls` query
    (`calleeId == uid`, status in CONNECTING/RINGING) with the same 90 s freshness
    window. New ringing calls post the same notification the FCM path posts:
    full-screen intent to `IncomingCallActivity` on the silent calls channel when
    full-screen intents are usable (the activity then rings with the user's
    chosen ringtone), otherwise the notification itself rings on the audible
    (possibly per-tone) channel with a 50 s timeout; answer action reuses
    `CallActivity.createIncomingAnswerIntent`, reject reuses `CallActionReceiver`.
    Notification id is `callId.hashCode()` — identical to the FCM path, so the two
    paths overwrite rather than duplicate. When a call leaves the ringing set
    (answered/rejected/ended), its notification is cancelled.
  - **Messages listener:** one listener on `chats where participantIds
    array-contains uid`, diffed against a per-chat baseline of
    (lastMessageTime, lastMessageSenderId). The first snapshot after binding only
    establishes the baseline (no notification storm for history); afterwards a
    chat notifies when its latest message is new (strictly newer time, or a newly
    appeared chat) with a fresh (< 120 s) timestamp from someone else. Title:
    group name for groups, the peer's `displayName` (one-shot users-doc read,
    in-memory cached) for 1:1. Body: `lastMessagePreview` (with the app's existing
    «رسالة مشفرة» → «رسالة سابقة» sanitisation); group bodies are prefixed with
    the sender's name. Tap intent mirrors the FCM path (MainActivity + `chatId`
    extra); one notification per chat (`chatId.hashCode()`), replaced in place.
  - **Gates (all must pass):** chat not hidden (`hiddenChatIds` — no notification
    at all, exactly like FCM), not per-chat muted (`mutedBy[uid]`), not archived
    while `archiveKeepMutedChats` (FCM parity), not deleted-for-me, sender ≠ me,
    global toggle on (messages vs groups vs calls), and the app not in the
    foreground (ProcessLifecycleOwner ≥ STARTED — in foreground the in-app UI
    already surfaces calls via MainViewModel and unread badges for messages).
  - **Channels:** posts through `ToneChannels` (below) so the chosen message tone
    / call ringtone sound exactly as in the FCM path. The service also ensures the
    base channels it uses exist (same attributes as `WesalApplication`) because it
    can start from the boot receiver before the Application's idle-deferred
    channel creation runs; re-creating an existing channel is a no-op.
  - **Battery:** exactly two Firestore listeners, no polling, no wake locks.
- `notifications/BootReceiver.kt` — on BOOT_COMPLETED, starts the service only if
  `FirebaseAuth.currentUser != null` (session persisted). BOOT_COMPLETED is exempt
  from background FGS-start restrictions, and the `remoteMessaging` type is not
  among the types Android 15 bars from boot starts (dataSync/mediaProcessing).
- `notifications/ToneChannels.kt` — pure channel-id functions
  (`messageChannelId`, `audibleCallChannelId`) using the FCM service's exact
  formula `<base>_tone_<trimmedUri.hashCode()>` (blank → base channel), plus
  `ensureMessageChannel` / `ensureAudibleCallChannel` that create the per-tone
  channel with the same attributes the FCM service uses. The FCM service itself
  was NOT refactored onto this helper (zero regression risk on the push path);
  because the ids are identical, both paths share the same channels.

### Modified files
- `AndroidManifest.xml` — permissions `FOREGROUND_SERVICE_REMOTE_MESSAGING` and
  `RECEIVE_BOOT_COMPLETED`; `<service .notifications.WesalListenerService
  exported=false foregroundServiceType=remoteMessaging>`; `<receiver
  .notifications.BootReceiver exported=true>` with the BOOT_COMPLETED filter
  (protected broadcast — only the system can send it).
- `WesalApplication.kt` — the existing auth-state listener in
  `rememberSignedInAccountLocally()` now stops the listener service when the
  user is null and starts it when a user is present (4-line behavioural change;
  the rest of the listener is untouched).

### Requirement check (Part A)
- Start after login/app start with a session, stop on sign-out ✅ (Application
  auth listener + service self-guards).
- Incoming-call listener → FSI notification + ringtone, reusing the existing call
  UI (`IncomingCallActivity`, `CallActivity` answer intent, `CallActionReceiver`) ✅.
- New-message listener → sender name + text preview ✅; hidden chats silent ✅;
  per-chat mute respected ✅; own messages skipped ✅; group vs 1:1 titles ✅.
- Existing channel structure reused; per-tone channels shared with the FCM path ✅.
- Persistent foreground notification, minimal + honest Arabic ✅.
- Boot restart when a session persists ✅ (verified sessions persist — see audit 4).
- No FCM sending, no Supabase Realtime, no new backend ✅ (Firestore listeners only).

## Part B — implementation

### New file
- `notifications/ToneFileImporter.kt` — `importTone(context, source, isCall)`:
  takes the persistable read grant on the picked SAF URI, copies the audio bytes
  into app-private storage (`filesDir/tones/message_tone.<ext>` /
  `call_tone.<ext>`, extension from the display name or MIME type, overwritten on
  each new pick), and returns the value to persist. Both steps are best-effort —
  a failed copy never blocks the choice.

### Modified file
- `settings/SettingsScreen.kt` —
  - Two `ActivityResultContracts.OpenDocument` launchers (`notifToneFilePicker`,
    `callToneFilePicker`) next to the existing ringtone-picker launchers; the
    import runs on `Dispatchers.IO`, then persists through the existing
    `viewModel.setNotificationToneUri` / `setCallRingtoneUri` (same per-account
    DataStore keys as every other tone source).
  - `SoundPickerCard` gained an optional `onImport` parameter; when present it
    renders a full-width «إضافة من ملفاتي» / "Add from my files" button. Both
    cards in the Notification Preferences dialog pass it, launching the picker
    with `arrayOf("audio/*")` (and stopping any running preview first).

### Requirement check (Part B)
- Settings entries «نغمة الرسائل» / «نغمة المكالمات» showing the current choice
  name — already existed (SoundPickerCards) and are unchanged. ✅
- System tones via the ringtone picker (notification vs ringtone type) — already
  existed. ✅
- «إضافة من ملفاتي» via SAF OpenDocument audio/*, copy into the app-private
  tones dir, persistable URI permission taken. ✅ (new)
- Persistence follows the existing pattern (per-account DataStore). ✅
- Message notifications sound the chosen tone — via the shared per-tone channel
  ids, in BOTH the FCM path and the new listener path; channel immutability is
  handled by the per-tone channel id (unchanged formula). ✅
- Incoming-call ringing plays the chosen ringtone — `IncomingCallActivity`
  already plays `callRingtoneUri`; the listener/FCM audible fallback channels
  carry it when the activity cannot open. ✅
- Preview on pick — already existed in the dialog (play/stop toggle per card)
  and works for imported URIs too (same persisted string). ✅

### Persisted-value decision (import)
The persisted choice is the picked **content URI**, not the private copy's path:
notification-channel sounds are rendered by the system, which can open content
URIs under the app's persisted grant, while app-private file paths are not
system-readable and would silently mute the channel. The private copy in
`tones/` preserves the imported bytes inside the app per the owner's spec; if a
user later deletes the original file and the grant dies with it, the tone falls
back to silence/default through the existing runCatching/default-uri fallbacks
rather than crashing.

## Tests
- NEW `app/src/test/java/com/wesal/messenger/ToneChannelsTest.kt` (7 tests):
  blank/whitespace → base channel for both kinds; derived id equals the legacy
  FCM formula `<base>_tone_<hashCode>`; trimming before hashing; distinct tones →
  distinct channels; message vs call channels never collide for the same URI.
- No existing test was modified; the new pure functions are the only new logic
  with unit coverage (the rest is Android-framework glue, untestable on the JVM
  without an SDK — this VM has none, so all framework code was written against
  the exact patterns already shipping in the FCM service / CallForegroundService).

## Deliberately left out (with reasons)
1. **FCM service not refactored onto ToneChannels.** It keeps its private
   `resolveMessageChannelId` / `resolveAudibleCallChannelId`; the formulas are
   identical (pinned by the unit test), so behaviour and channel identity are
   shared without touching a working path.
2. **No notification while the app is in the foreground** (both paths of the new
   service). In foreground, MainActivity already rings via
   `MainViewModel.incomingCall` and the chat UI shows unread state; posting too
   would double-surface. Trade-off: a call that starts while the app is open and
   is then backgrounded mid-ring is marked seen and won't re-post from the
   listener (its IncomingCallActivity remains the ringing UI). Accepted to avoid
   duplicate full-screen intents.
3. **Stories / channel posts / system alerts are not listener-notified.** The
   task scoped Part A to calls + chat messages; stories/channels have no
   lastMessage-style doc to diff on the chats query and remain FCM-only (i.e.
   silent while functions are undeployable), as before this change.
4. **`silenceUnknownCalls` is not applied** by the listener path — the FCM path
   doesn't apply it either (parity); callers are identified by name in the
   notification either way.
5. **Locked chats (`lockedChatIds`) notify like normal chats** — same as the
   existing FCM behaviour; only hidden chats are fully suppressed, per spec.
6. **`core/util/WesalTones.kt` left in place** (dead SharedPreferences helper
   from the pre-DataStore picker). Removing it is unrelated cleanup; noted in
   the audit for a future pass.
7. **No `POST_NOTIFICATIONS` runtime-prompt changes** — the app already
   declares the permission and requests it in its existing flows; if the user
   denied it, the service still runs (calls can still full-screen via the
   activity) and simply cannot post message notifications, same as the FCM path.
