# FIXLOG — Round 10 (device test of v1.0.0-r9, owner screenshots 168764–168769, 168771, 168803)

Convention: **PROVEN** = established from code inspection + the owner's screenshot
evidence. **SUSPICION** = plausible, not code-provable from here; stated honestly.

---

## Item 1 (P0) — False-offline: TWO independent root causes, both PROVEN

The owner's screenshot 168803 (r9, 2026-11-27 15:53) shows the banner
«غير متصل — يتم عرض المحادثات المحفوظة» **persistently** on the chats list while
the status bar shows WiFi + VoLTE + live traffic. Two separate defects each suffice
to produce a false "offline" impression; both are fixed.

### 1a. NetworkMonitor required NET_CAPABILITY_VALIDATED — PROVEN
`core/network/NetworkMonitor.kt` (pre-r10): `isCurrentlyConnected()` and the
callback predicate required `NET_CAPABILITY_VALIDATED`. VALIDATED is set only after
Android's captive-portal probe reaches Google's endpoints; on many Egyptian
carrier/WiFi networks that probe never succeeds while data works fine → the app
declared itself offline indefinitely and every consumer of the flag (AuthViewModel
OTP/login gates, VerifyPhoneViewModel, ProfileScreen saves, StoryRepositoryImpl,
MainViewModel → root banner, WebRtcCallManager ICE-restart logic) inherited the lie.
**Fix:** predicate rewritten — INTERNET capability + a real transport
(WIFI/CELLULAR/ETHERNET/VPN) counts as online; VALIDATED deliberately ignored;
`onAvailable` no longer blindly sends true (all callbacks recompute through the
same predicate; `onUnavailable` added). Consumers needed no changes.

### 1b. The chats-list banner is a Firestore `fromCache` LATCH — PROVEN (the persistent one)
The exact text in screenshot 168803 is the ChatsListScreen line driven by
`chatListState.fromCache`, which is **not** NetworkMonitor state — it is
`snapshot.metadata.isFromCache` from ChatRepositoryImpl's chats listener.
That listener (and the messages listener feeding `messageSyncState.fromCache` in
ChatDetailScreen) was registered with the default `MetadataChanges.EXCLUDE`.
Firestore semantics: the listener fires the initial CACHE snapshot
(isFromCache=true); when the server confirms with **unchanged documents**, the
cache→server transition is a pure metadata change and raises **no event** under
EXCLUDE — so `fromCache` latched `true` forever on a quiet, healthy, fully synced
account. That is precisely "not a flicker — offline mode indefinitely".
**Fixes:**
- Both listeners now register with `MetadataChanges.INCLUDE`, so the
  cache→server confirmation is delivered and `fromCache` tracks reality.
- Both banner sites are additionally gated on real connectivity:
  `fromCache && !isOnline`, with `isOnline` threaded
  MainActivity → WesalNavHost → HomeScreen → ChatsListScreen, and
  WesalNavHost → ChatDetailScreen (new `isOnline` params, default true).
  Cache-served data on a healthy network is no longer labelled «غير متصل».
**Acceptance (owner's terms):** on his network the banner cannot appear while the
phone is online: the monitor no longer requires VALIDATED, the latch is removed,
and the label itself is gated on the monitor.

## Item 2 — WhatsApp «تأكيد الرقم» handoff hardening
`rememberWhatsAppOtpHandoff` (WesalComponents.kt) rewritten, same signature:
- Armed flag persisted in SharedPreferences (`wesal_otp_handoff`/`armed_at`,
  10-min TTL) — the round-9 in-memory `remember` flag died if Android killed the
  process while the owner was in WhatsApp, so the code never auto-fired on return.
- Intent targets `com.whatsapp` explicitly, then `com.whatsapp.w4b`, generic
  ACTION_VIEW only as last resort (a bare ACTION_VIEW could land in a chooser or
  browser where «ابدأ» never reaches the WESAL number).
- Failure to open WhatsApp → visible Arabic Toast + immediate direct send;
  no silent `runCatching` swallow. Manual «إرسال الكود مباشرة» fallback kept.
  Wired unchanged on VerifyPhoneScreen (gate), ProfileScreen, PhoneLoginScreen.

## Item 3 — Calls: ringing + audio, third pass
- **PROVEN (ringtone could resolve null):** IncomingCallActivity's ringtone chain
  could end at a null URI → silent ringing screen. Now: saved URI → default
  TYPE_RINGTONE → default TYPE_NOTIFICATION → first entry of the system
  RingtoneManager cursor, with a Log.e if all fail. Verified exactly one ringing
  source per call: foreground path rings in-activity; background/killed path uses
  the FSI notification on the silent `wesal_calls_silent_v2` channel +
  activity ringtone (no double sound); no-FSI path uses the audible ToneChannels
  channel.
- **PROVEN (zombie calls):** a call whose ICE FAILED/DISCONNECTED persisted showed
  "retrying…" forever — a connected-looking call with no audio and no explanation.
  CallActivity now has a terminal watchdog: ICE FAILED or DISCONNECTED persisting
  25 s → Arabic failure label «تعذر إتمام الاتصال — تحقق من الإنترنت وحاول مرة
  أخرى», call ended cleanly, Log.e records the media failure **with the
  turnConfigured flag**, so a TURN failure is distinguishable in logs from a
  signaling failure.
- **SUSPICION (not code-provable):** TURN credential validity (owner-side
  rotation still outstanding), device volume/DND state. If calls still fail after
  r10, the watchdog's log line + the new failure label separate "signaling fine,
  media dead" (→ TURN) from "never rang" (→ listener path).

## Item 4 — Contacts discovery, second pass
- **PROVEN root cause:** `UserRepositoryImpl.considerUserDoc` excluded users with
  `privacySettings.hidePhoneNumber == true` from phone-hash discovery. The owner's
  own 10002 runs with that toggle ON → his verified number could never match for
  his 10001 account. The toggle is DISPLAY privacy (round 9 removed the digits
  from every surface); hash matching reveals only "this contact is on WESAL",
  exactly like WhatsApp. Filter removed; `hiddenFromSearch`, ban and deleted
  filters kept (those are genuinely about discoverability/state).
- Read path audited end-to-end and otherwise sound: Supabase registry read
  (PostgREST `in.(…)`), registry-primary + Firestore fallback merge in
  `findUsersByPhoneHashes`, sync triggers in NewChatContactsScreen.
- Diagnosability: `ContactsUiState.lastSyncAtMs` set on successful sync; the
  contacts top bar now shows «على وصال: X • آخر مزامنة HH:mm».
- **PROVEN (screenshot 168766):** phone numbers rendered reversed
  ("201013521019+") under RTL bidi. New `PhoneNumberText` composable forces an
  LTR composition context for raw numbers; applied to contacts rows (grep
  confirmed that was the only remaining raw-number surface).

## Item 5 — Assistant replies rendered raw Markdown — PROVEN (screenshot 168764)
Gemini replies arrive as Markdown; the bubble printed it verbatim (`**…**`, `*`
bullets). **Fix:** pure parser in `AssistantLogic.parseDisplayLines()` → typed
lines/spans (bold spans, bullets, headings; `---` dropped, blank runs collapsed;
guarantee: no raw `**`/`#` survives). AssistantChatScreen renders assistant
messages via `AssistantFormattedText` (AnnotatedString); user messages stay raw.
4 unit tests added (bold, bullets, headings/rules, no-raw-markdown).

## Item 6 — Assistant as a real conversation row
- `AssistantHistoryStore`: added `AssistantConversationSummary`
  (preview/lastAt/archived) via `observeSummary(uid)`, `setArchived(uid, …)`;
  `clear()` also drops the archived flag. Preview = first non-blank parsed line;
  media → `[صورة]` / `[رسالة صوتية]`.
- `AssistantViewModel` un-archives on open and on any new exchange.
- `ChatsListViewModel` exposes `assistantSummary` + archive/clear actions
  (clear also deletes local media files).
- `ChatsListScreen`: `AssistantChatRow` as the first list item (key
  `assistant_conversation_row`) only when a conversation exists, is not
  archived, and the list is in normal mode (not hidden/archived/search);
  long-press menu offers «أرشفة» and «مسح المحادثة» (with the round-9 style
  confirmation). The round-9 floating button is untouched. This replaces —
  does not resurrect — the old pinned row: no conversation → no row.

## Item 7 — Voice dictation (assistant chat)
Dictation mic inside the assistant input field (trailing icon):
`android.speech.SpeechRecognizer`, `EXTRA_LANGUAGE = "ar-EG"`, partial results
stream into the draft, final text stays for review before sending; existing
draft preserved (results append). Permission flow via accompanist with a
pending-flag auto-start; permanently-denied → Arabic Toast explaining how to
enable it; recognizer errors → Arabic Toasts. Sending cancels dictation.
**Scope note:** assistant-only — the main chat input is a separate component
(ChatDetailScreen) and does not share this field; the voice-NOTE recorder in
both places is untouched.

## Item 8 — Verified badge clipped at the bottom — PROVEN (rendering math)
`WesalVerifiedMark.kt`: the glow halo was drawn at radius 0.90×size reaching
1.4× the canvas and the seal stroke sat within ~1% of the edge → hard-clipped
by the canvas, worst at the bottom. **Fix:** the whole mark is drawn under a
0.92 centre-scale inset and the glow gradient radius is capped at 0.54×size so
it fades out before the edge. One central fix covers every call site
(name rows, settings/admin chips, avatar corners).

## Item 9 — Framed opaque photos vs the reference, second pass
**Trace (PROVEN):** the owner's current avatar photo is an OPAQUE crop-editor
output (glow background baked in) → alpha-bounds verdict NOT_A_CUTOUT → the
legacy in-disc path: plain `ContentScale.Crop` + TopCenter. The photo canvas
exactly filled the aperture disc, so the figure rendered at whatever size the
source framing left — visibly smaller than the reference composite
(figure = 1.22× aperture: 0.03 clearance + 0.25 overflow, round-9 measurement).
**Fix:** framed opaque photos now use a reference scale — Crop fill ×
`FramedCutoutLayout.OPAQUE_REFERENCE_ZOOM` (1.22), anchored TopCenter, via a
custom ContentScale backed by the pure, unit-tested
`FramedCutoutLayout.opaqueScaleFactor()`; decode size bumped ×1.22 so the
magnification does not soften large avatars. An opaque rectangle cannot
overflow the ring like a cutout (corners would paint over the frame art), so
the reference proportions are reproduced inside the disc: head at the disc's
top edge, torso extending past the bottom edge, clipped by the circle where
the plaque zone begins. For a square editor output the rendered canvas height
is exactly 1.22× the aperture — the reference split.
**Deltas (disc = aperture D):** before — canvas height 1.00×D, figure at source
framing; after — canvas height 1.22×D, top-anchored. **Not regressed:**
`photoUserFramed` photos are excluded from the zoom (their saved square IS the
owner's composition, round-9 WYSIWYG) and true cutouts keep the bounds-driven
path. 3 unit tests added.

## Item 10 — Admin accounts row truncation — PROVEN (screenshot 168771)
`AdminVerificationScreen` accounts list (shared by الحسابات / الموثقة /
المنتهي توثيقها): name + two wide buttons shared one squeezed row →
"WESALadmin" rendered "WES...". **Fix:** row restructured to a Column —
identity row full-width (name un-ellipsized for realistic lengths, ID +
@handle beneath), action buttons on their own full-width row
(`weight(1f)`, `softWrap=false`). The list's LazyColumn modifier changed
`fillMaxSize()` → `weight(1f)` so the toggle cards/tab chips/search above it
cannot height-clip it; it scrolls to the last account with every row fully
readable. The users-management list already used the compliant pattern.

## Item 11 — Assistant input bar invisible while typing — PROVEN (owner screenshot)
«أما باجي أكتب الكلام ما بيظهرش»: keyboard open, NO input bar above it — typing
blind. **Root cause:** MainActivity calls `enableEdgeToEdge()`, so the
manifest's `adjustResize` no longer lifts Compose content; every screen must
consume the IME inset itself. AssistantChatScreen's Scaffold bottomBar had
**no inset handling at all** → the bar stayed pinned to the screen's bottom
edge, behind the keyboard. **Fix:** `.imePadding()` on the bottomBar Column —
the bar (text field + send button) rides directly on top of the keyboard, the
Scaffold re-measures it, and the message list shrinks above it instead of
pushing it off-screen; keyboard closed → zero inset → layout unchanged.
**Main chat audited — already correct:** ChatDetailScreen has no Scaffold
bottomBar; its input bar lives inside the content Column and the content Box
already carries `.imePadding()`. **Colors audited (both screens):** typed text
`palette.textPrimary` on `palette.surfaceElevated`, placeholder `textMuted`,
turquoise cursor/border — clear contrast in the dark theme; no change needed.

## Item 12 — Scale / performance pass + capacity note
### Audit results
| Hot path | Verdict |
|---|---|
| Chats list | LazyColumn; listener is ordered + **limited** (paged), unordered fallback only on FAILED_PRECONDITION. Bounded ✓ |
| Contacts (894 on the owner's phone) | `PhoneContactsHelper.loadDeviceContacts` runs entirely under `Dispatchers.IO` — cursor read, normalization and SHA-256 hashing all off-main. Matching: `findUsersByPhoneHashes` chunks hashes by 30, parallel `async(Dispatchers.IO)`, per-doc cache-first reads. LazyColumn, keyed items ✓ |
| Group members | Was: **sequential** `getUserOnce` per member (N round trips). **Fixed:** parallel waves of 25 (`async`/`awaitAll`, order preserved); `getUserOnce` is cache-first so repeat opens are cheap. Members render in a LazyColumn ✓ |
| Admin accounts list | One-shot `getAdminUsersList(limit = 250)` + channels `limit(150)` — no full-collection listener ✓ (post-r9, local patching instead of refreshAll) |
| Image decode in lists | WesalAvatar always decodes at an explicit size (`innerPx`); item 9's framed-opaque bump is a bounded ×1.22 on the same explicit size ✓ |
| Round-10 features | No per-row network reads introduced: assistant row reads the local DataStore summary; the contacts sync line renders existing state; `PhoneNumberText` is pure layout ✓ |

Known remaining cost (accepted, documented): each contacts sync re-runs the
full registry lookup (~30 parallel chunk requests for ~900 contacts) — there
is no persistent match cache between syncs. It is bounded, off-main and
parallel; a cache is a future optimization, not a correctness issue.

### Capacity note — the honest ceiling is the backend plan, not the app
The client is virtualized and bounded as above; what caps the first growth
wave is the **Firebase Spark (free) plan's daily quotas** on project
idyllic-axon-mw1rw — approximately **50,000 document reads/day, 20,000
writes/day, 20,000 deletes/day**, 1 GiB stored data. These are per-PROJECT,
per-day, and they are already proven fragile: the Spark daily Firestore
**write quota was exhausted once on 2026-11-27** with essentially one active
user testing. Every chat message costs several writes (message doc + chat
preview/unread updates), so a few hundred genuinely active users would burn
the daily write quota in hours; when a quota is hit, Firestore starts
rejecting operations until the daily reset — the app cannot code its way
around that. The Supabase free project (phone verification + AI assistant)
adds its own limits (500K edge-function invocations/month; the project
pauses after ~1 week of inactivity). **Conclusion for the owner:** the app
itself will not hang under load; growth beyond a small first wave requires
the Firebase Blaze plan (pay-as-you-go) — a billing decision that is his
alone, and per his standing free-only rule it has NOT been taken.

---

## Verification
- Static review of every edited file (brace/paren balance diffed against HEAD
  for the one flagged file — identical, pre-existing literal artifacts).
- Unit tests added this round: AssistantLogic +4 (item 5), FramedCutoutLayout
  +3 (item 9).
- CI run 46011703083 (commit 49e6674) FAILED at Compile Debug Kotlin with 3
  errors, all in round-10 code: (1) AssistantChatScreen — the dictation
  permission LaunchedEffect referenced the local function `startDictation`
  before its declaration; (2)+(3) ChatsListScreen — the r10 insertion of
  AssistantChatRow displaced ChatRowItem's `@OptIn(ExperimentalFoundationApi)`
  (duplicated onto AssistantChatRow, incl. a stray pre-KDoc copy, and lost
  from ChatRowItem). Fixed in commit a429320 (opt-in restored/deduplicated;
  LaunchedEffect moved after the function declaration).
- CI run 46012198176 (commit a429320): **SUCCESS** — compile, full unit-test
  suite (incl. the 7 new tests) and debug APK all green.
