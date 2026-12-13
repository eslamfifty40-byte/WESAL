# FIXLOG — Round 8: «مساعد وِصال» (Wesal Assistant) — CLIENT side

Owner feature (2026-11-27, from his WhatsApp Meta-AI screenshots): an AI
assistant as a virtual contact pinned at the top of the chats list. Users
open it, ask anything (text, photo, or voice), and get a text answer from
the Supabase `ai-assistant` Edge Function (Gemini free tier). This log
covers the Android client only; the backend function was built in
parallel to the same contract. **Nothing was committed or pushed** — the
working tree is left ready for review. No Firestore rules, no repo-root
Sabq files, and no existing test assertions were touched.

## Files created

| File | Role |
|---|---|
| `app/src/main/java/com/wesal/messenger/core/util/AssistantLogic.kt` | Message model (`AssistantMessage`, `AssistantRole`, `AssistantMediaKind`), payload types, and the pure shaping rules: greeting window, 8 suggestion chips, payload windowing, history cap, Arabic error strings. Unit-tested. |
| `app/src/main/java/com/wesal/messenger/data/repository/SupabaseAssistantClient.kt` | HTTP client for `POST /functions/v1/ai-assistant`, mirroring `SupabasePhoneClient` (HttpURLConnection + org.json, anon-key Authorization + `apikey` headers, ID token in body). Throws `SupabaseAssistantException(status, errorCode, message)`. |
| `app/src/main/java/com/wesal/messenger/aiassistant/AssistantHistoryStore.kt` | Per-uid local history in a dedicated preferences DataStore (`wesal_assistant_prefs`), key `u_<uid>_assistant_history_json`, kotlinx.serialization JSON — same per-user key shape/encoding as `UserPreferencesDataStore`. Error notices filtered out on save; cap 100 applied on save. |
| `app/src/main/java/com/wesal/messenger/aiassistant/AssistantViewModel.kt` | Conversation state, send pipeline (text/photo/voice), ID-token fetch + 401 force-refresh retry, image preparation, voice record/playback wiring, clear-conversation. |
| `app/src/main/java/com/wesal/messenger/aiassistant/AssistantChatScreen.kt` | The assistant chat UI (header, greeting empty state + chips, bubbles, typing indicator, input bar with photo/mic/send, recording bar). |
| `app/src/test/java/com/wesal/messenger/AssistantLogicTest.kt` | 13 new unit tests for the pure logic (greeting windows, first-name, chips, payload window/attachment/placeholder rules, history cap). No existing test was modified. |

## Files changed

| File | Change |
|---|---|
| `app/src/main/java/com/wesal/messenger/chat/ChatsListScreen.kt` | New `onOpenAssistant: () -> Unit = {}` parameter; the pinned «مساعد وِصال» row + divider inserted in the static header directly under the search bar; 4 imports added (`Image`, `painterResource`, `R`, `WesalVerifiedBadge`). |
| `app/src/main/java/com/wesal/messenger/presentation/HomeScreen.kt` | New `onOpenAssistant: () -> Unit = {}` parameter, passed through to `ChatsListScreen`. |
| `app/src/main/java/com/wesal/messenger/presentation/WesalNavHost.kt` | New route `Routes.AI_ASSISTANT = "ai_assistant"` + composable registration; route added to the signed-out protected-routes set; `onOpenAssistant` wired from Home. |

## How each spec point is satisfied

1. **Pinned entry** — The row lives in `ChatsListScreen`'s static header
   Column (not in the filtered `LazyColumn`), directly under the search
   bar and above the archive/requests rows and the conversation list.
   It therefore renders with zero chats, is never removed by search
   filtering, and is unaffected by the hidden-chats lock / archive mode.
   Content: `R.mipmap.ic_launcher` (the app's own launcher icon) at 52dp
   in a 14dp rounded clip, name «مساعد وِصال» (SemiBold titleMedium) with
   `WesalVerifiedBadge(size = 16.dp)` beside it, subtitle «مساعد ذكاء
   اصطناعي — اسألني أي حاجة». Local resources only — no network, no
   ViewModel state — so the row costs nothing on list render. Tap →
   `onOpenAssistant` → NavHost route `ai_assistant`.

2. **Assistant chat screen** — New feature package
   `com.wesal.messenger.aiassistant`. Header mirrors `ChatDetailScreen`'s
   TopAppBar: back arrow, 38dp app icon (10dp rounded), `WesalNameWithBadge`
   («مساعد وِصال», verified) + emerald subtitle «متصل — بيرد فوراً».
   Overflow (MoreVert) menu holds «مسح المحادثة». Empty state: 96dp app
   icon, greeting from `AssistantLogic.greetingFor(hour, firstName)`
   (05:00–11:59 «صباح الخير يا {name}», otherwise «مساء الخير يا {name}»;
   name = first token of the signed-in user's display name from
   `UserRepository.observeCurrentUser()`), a subtitle line, then the
   suggestion chips in a scrollable `LazyColumn`.

3. **Suggestion chips (scope extension)** — 8 chips in
   `AssistantLogic.SUGGESTIONS`, exactly the owner's list («ساعدني أكتب
   رسالة حلوة», «اشرح لي موضوع صعب ببساطة», «اديني أفكار لهدية لحد بحبه»,
   «اكتب لي وصف لنشاطي التجاري», «اعمل لي جدول مذاكرة», «اديني أفكار لفتح
   مشروع صغير», «ترجم لي كلام للإنجليزي», «إزاي أتجنب الإرهاق والتعب؟»),
   rendered as full-width tappable rows (AutoAwesome icon + text) in the
   empty state; a tap sends the chip text as a user message.

4. **Conversation + typing + errors** — Bubbles mirror `ChatDetailScreen`'s
   `MessageBubble` geometry/colors exactly: `palette.bubbleOutgoing` /
   `bubbleIncoming`, 16dp corners with the 4dp sender-side bottom corner,
   `widthIn(max = 310.dp)`, 12/8 padding, `bodyLarge` text. While an ask
   is in flight a «مساعد وِصال بيكتب…» bubble with three staggered
   pulsing dots is appended (and the list auto-scrolls to it). Failures
   append an error-notice bubble (error icon + `palette.error` text):
   generic «حصلت مشكلة في الاتصال، جرّب تاني», and the distinct
   «وصلت لحد الأسئلة المجانية النهارده — ارجع لي بكرة 🌹» on HTTP 429.
   Error notices are in-memory only (never persisted, never sent).

5. **Backend contract** — `SupabaseAssistantClient.askAssistant` POSTs
   `{SUPABASE_BASE_URL}/functions/v1/ai-assistant` with
   `Authorization: Bearer {SUPABASE_ANON_KEY}` (+ `apikey`, same as the
   phone client) and body `{"idToken": ..., "messages": [...]}`.
   `AssistantLogic.buildPayload` sends at most the last 10 messages
   including the new one; roles are `"user"`/`"assistant"`; 200 →
   `{"reply"}`. The ViewModel fetches the token via
   `FirebaseAuth.currentUser.getIdToken(false).await()` and, on a 401,
   force-refreshes (`getIdToken(true)`) and retries exactly once. All
   network work runs on `Dispatchers.IO` inside the client; UI state is
   StateFlow-driven from the ViewModel.

6. **Image input (scope extension)** — Photo button in the input bar
   launches the same `PickVisualMedia` (ImageOnly) picker the chat uses.
   The picked photo shows as a pending strip above the input (thumbnail +
   hint + remove); pressing send sends it with the current input text as
   caption, or alone. `AssistantViewModel.prepareImageFile` mirrors
   `ImageEncode.decodeArgbBitmap` (bounds sampling + EXIF rotation),
   downscales to max 1280px, encodes JPEG q80 into
   `filesDir/assistant_media/img_<uuid>.jpg`, stepping quality/scale down
   until the base64 payload fits the ≈1.5 MB cap (raw ceiling 1,125,000
   bytes). The photo renders inside the user bubble (190dp, Crop, 10dp
   corners) from the stored local file, and its path is persisted in the
   history so it re-renders on reopen. A photo sent alone substitutes
   the question «اشرح لي الصورة دي» (client-side, in the payload only).

7. **Voice input (scope extension)** — Mic button (RECORD_AUDIO via the
   same accompanist `rememberPermissionState` the chat uses) starts the
   shared `VoiceRecorderManager` singleton; the recording bar mirrors
   `ChatDetailScreen`'s exactly (mic icon, elapsed timer, live amplitude
   bars, delete = cancel, emerald Send = stop & send). Recordings are
   .m4a/AAC (`audio/mp4`, the chat voice-note format, recorder-capped at
   500 KB — well under the 4 MB contract cap), copied into
   `assistant_media/` so the history entry is self-contained. In the
   bubble the clip renders as a voice chip (play/pause, progress,
   duration via `DateTimeUtils.formatDurationMillis`) driven by the
   shared `VoicePlayerManager`. The reply is text-only, per spec.

8. **Contract extension — media payload** — Each payload element may
   carry `"media": {"mimeType", "dataBase64"}`; `buildPayload` attaches
   it ONLY to the last message and only when that message has media
   (unit-tested). Older media messages go as text: their caption when
   present, otherwise «[صورة]» / «[رسالة صوتية]». A voice note sent
   alone uses the prompt «اسمع الرسالة الصوتية دي ورد عليّا». Attachment
   bytes are read from the stored local file at send time; oversize or
   missing files degrade to a text-only ask instead of failing.

9. **History** — Local only, per uid, cap 100 (`AssistantLogic.capHistory`
   + store-level cap), loaded on open, saved after every mutation.
   «مسح المحادثة» (overflow menu) wipes the DataStore entry AND deletes
   the conversation's media files, and stops any playing voice note.
   No Firestore writes anywhere in the feature — the assistant is a
   virtual contact with no chat document.

10. **Strings** — The app mixes `WesalStrings` entries with bilingual
    literals (`if (strings.isEnglish) … else "…Arabic…"`); the new UI
    follows that exact convention, with the owner's Arabic strings as
    the Arabic branch.

## Deviations / notes for review

- **Constant name**: the contract brief said `Constants.SUPABASE_URL`;
  the codebase's actual constant is `SUPABASE_BASE_URL` (the one the
  round-5 phone gate uses). Used as-is; no new constant added.
- **Read timeout**: 60s in `SupabaseAssistantClient` vs the phone
  client's 30s — deliberate, because an LLM answer legitimately takes
  longer than an OTP dispatch. Connect timeout (10s), headers, and
  error mapping mirror the phone client.
- **Voice gesture**: tap-to-record (tap mic → recording bar with
  cancel/send) instead of the chat composer's press-and-hold-to-send.
  The recording bar UI itself is mirrored 1:1 from ChatDetailScreen;
  the scope allowed either gesture.
- **Voice bubble**: a compact chip reusing the shared
  `VoicePlayerManager` playback engine. The chat's `MessageBubble` is
  a 400+-line composable welded to `WesalMessage`/media decryption, so
  it could not be reused directly ("if practical").
- **History store location**: a separate DataStore file
  (`wesal_assistant_prefs`) instead of adding keys to the 900+-line
  `UserPreferencesDataStore` — same per-user key shape and JSON
  approach, zero risk to existing settings.
- **One send at a time**: while an ask is in flight, new sends are
  ignored by the ViewModel (and the screen keeps the draft instead of
  clearing it), matching the single-reply contract.
- **Static verification only** (no Android SDK on this VM): brace/
  paren/bracket balance verified programmatically for all 9 created/
  edited files; every referenced symbol was checked against its
  definition in the codebase (`WesalVerifiedBadge`, `VoiceRecorderManager`,
  `VoicePlayerManager.stop/togglePlay`, `DateTimeUtils.formatDurationMillis`,
  the lambda `LinearProgressIndicator` overload, the kotlinx
  `decodeFromString` pattern, `R.mipmap.ic_launcher`, palette fields).
  CI (unit tests + APK build) remains the real compile check.
