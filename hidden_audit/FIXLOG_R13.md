# FIXLOG — Round 13 (on top of r12, HEAD 73caafb)

Owner-reported on the r12 build, 2026-11-27 19:15–19:29 (Items A–D + Addenda
E/E2, F, G, H, I/I2, J). PROVEN = established from code/device evidence in
this audit. SUSPICION = mechanism not fully provable from the code available
here; the fix applied removes the whole defect class regardless.

---

## Item A — Admin grants save instantly

**PROVEN (panel side):** the grant dialogs' own apply functions already used
the r6 `patchUserLocally` pattern, but these view-model ops still ended in
`refreshAll()` — which re-walks stats (500-doc pages), the 250-user list, the
welcome config, the global-frame flag, the official team channel and 150
channels after a one-doc write: `reviewSubscription`, `warnUser`, `banUser`,
`unbanUser`, `setHiddenFromSearch`, `deleteUser`, `deleteAccountPermanently`,
`toggleGlobalCustomerFrame`, `saveGlobalCustomerDefaults`
(AdminVerificationScreen.kt).

**PROVEN (repository side):** every grant first paid
`getCurrentAdminPermissions()` = up to THREE sequential `Source.SERVER` round
trips (super_admins doc + user doc inside `isSuperAdmin()`, then the
moderators doc). `setAccountVerification` additionally AWAITED its
verification-log write after the user-doc write — a log failure failed the
whole grant, and its latency stacked onto every approval.

**Fixes:**
- VM: all single-user ops now patch/remove the user in the already-loaded
  lists (`patchUserLocally` / new `removeUserLocally`); the request row in
  `reviewSubscription` updates through its own live listener and the granted
  badge/frame/glow are mirrored locally via `SubscriptionGrantLogic.planFor`.
  The two BULK global-default ops use a new `refreshUsersOnly()` (users list
  only — no stats/welcome/channels re-walk). `refreshAll()` remains only for
  first load and the manual refresh button.
- Repository: `setAccountVerification`'s audit-log write moved to
  `backgroundScope` (fire-and-forget, failure-isolated). `setAccountFrame`
  already used the non-throwing log helper.
- Repository: `getCurrentAdminPermissions()` now has a 45-second in-memory
  cache keyed by uid; `setModeratorPermissions` invalidates it on write.

## Item B — Invisible typed text in the admin «فريق وصال» editor

**Audit result:** all 25 `OutlinedTextField`s in AdminVerificationScreen.kt
(+1 in AdminVerify.kt) were dumped and inspected: every one is correctly
bound to local `remember` state, none is read-only/disabled, none has a
decorated overlay, and there is no `BasicTextField` anywhere in the app. The
admin area was, however, the ONLY major surface whose fields took their
colors from the ambient Material scheme instead of the app palette (compare
ChannelDetailScreen / ProfileSetupScreen / the assistant composer, which all
pass explicit palette colors). The hosted destination is a normal NavHost
composable — theme locals propagate normally.

**Classification: SUSPICION** (exact on-device trigger not reproducible from
code alone) — the plausible triggers all live in the same gap: ambient-scheme
field colors while the admin-set global appearance / personal presets remap
the palette (see Item H for the concrete scheme defect found there).

**Fix (class-eliminating):** every admin-area field now passes
`colors = wesalFieldColors()` — text/cursor/label/placeholder/container all
from the active `WesalPalette` (new shared helper in WesalComponents.kt).
Sibling sweep: the same helper was applied to every ambient field in the app
— see the Item H inventory (63 fields total).

## Item C — «تواصل مع إدارة WESAL» opens the conversation DIRECTLY

**PROVEN blocking chain** (`SettingsViewModel.openSupportChatWith10001` →
`ChatRepositoryImpl.openSupportChatByNumericId`, all awaited BEFORE
navigation): (1) `users.whereEqualTo("numericId","10001")` SERVER query to
resolve the admin uid; (2) chat doc `get(Source.SERVER)`; (3) own user doc
`get()` for the welcome personalization; (4) chat doc `set()`/`update()`;
(5) `messages.limit(1).get()`; (6) welcome SYSTEM message `set()` when empty.
Up to ~6 sequential network round trips before the chat screen rendered.
The same await-then-navigate shape existed at the contacts official card
(`ContactsViewModel.openSupportChat10001`) and the admin panel's
`openDirectChatWithUser` (via `getOrCreateDirectChat`'s fetches).

**Fix:** the admin uid behind the support numeric id is now resolved once
and cached on-device (`wesal_support_cache` SharedPreferences in
ChatRepositoryImpl; repeat ensures skip the users query too). New repository
API: `directChatIdFor(peerUid)` (pure local computation — direct-chat ids
are deterministic `dm_<sorted uids>`), `cachedSupportChatId()`,
`ensureSupportChatInBackground()` (the full ensure + the r12 personalized
welcome, exactly once via its deterministic message id, now runs on the
repository's IO scope). All three entry points navigate IMMEDIATELY when the
id is locally known and run the ensure behind the navigation; only the
first-ever open on a device still resolves over the network first.
`ensureOfficialWelcomeChat` (the `wesal_official_<uid>` broadcast chat) was
audited: it has NO navigation-path callers (only doc comments reference it),
so nothing UI-blocking remained there.

## Item D — Wiring re-audit of Round 12 + official-story gate proof

| r12 fix | Verdict | Evidence |
|---|---|---|
| Numeric-ID global search (full range, both representations) | WIRED | `UserRepositoryImpl` search: `UserSearchLogic.planNumericIdQuery` (full 10000..1000000 range) + dual `whereEqualTo("numericId", String)` / `whereEqualTo("numericId", Long)` queries, unioned |
| «نشر حالة رسمية» row admin-only | WIRED | SettingsScreen.kt: `if (user?.numericId in Constants.ADMIN_NUMERIC_IDS)` wraps the row; click → HomeScreen bumps `officialStoryRequest` → StoriesScreen `LaunchedEffect` is the ONLY place `officialMode` turns true |
| Subscription-request write path + inline fallback | WIRED | `submitSubscriptionRequest` (UserRepositoryImpl): JPEG encoded once, Storage attempted, inline ≤750KB base64 fallback, Firestore doc is the only failable step. (The APPROVAL side was broken — Addendum E.) |
| Welcome-gift trigger on first fully-registered entry | WIRED | `MainViewModel` recheck calls `userRepository.grantWelcomeGiftIfEligible(uid)`; repository stamps once-ever `welcomeGiftGrantedAt`, reuses the gift slot |
| «إرسال الكود» WhatsApp handoff, all three OTP flows | WIRED | `rememberWhatsAppOtpHandoff` used in VerifyPhoneScreen (gate), ProfileScreen (in-profile), PhoneLoginScreen (phone login) |
| First-contact pending-request birth + sender label | WIRED | `DirectChatRequestLogic.initialState` called in `ChatRepositoryImpl.getOrCreateDirectChat`; `senderPendingLabelVisible` called in ChatDetailScreen |
| Send ACK-window / queued + zero raw error text | WIRED | `ChatRepositoryImpl` ACK window throws `MessageQueuedException`; `ChatDetailViewModel` maps every send error through `SendFailureCopy` (fixed Arabic; queued = silent) |

**Official-story gate, proven both ways (owner's clarification):**
1. **Row visibility — WIRED** (above): renders ONLY when the viewer's own
   user-doc numericId ∈ `Constants.ADMIN_NUMERIC_IDS` = [10001, 10002].
2. **Publish path — WAS DEFECT, FIXED:** `StoryRepositoryImpl.publishTextStory
   / publishMediaStory / publishAudioStory` stamped the caller's `isOfficial`
   parameter verbatim with NO author check. All three now stamp
   `OfficialStoryLogic.effectiveIsOfficial(requested, authorNumericId)` —
   the request ANDed with the author's own admin status read from the
   already-fetched author doc (numericId normalized across string/number).
   A non-admin's story is stamped `false` even if the composer flag were
   somehow reached. Pure logic + unit tests (`R13LogicTest`).
3. **Rules — WAS DEFECT, FIXED IN REPO (⚠ REQUIRES CONSOLE DEPLOY):**
   `firestore.rules` stories `create` checked only `ownerUid == auth.uid`
   and `update` let the owner change any field — a regular user could forge
   `isOfficial=true` via a raw API create or a follow-up update. Narrow arms
   added: create requires `isOfficial` absent/false OR
   `isNumericIdSuperAdmin()`; update makes the flag immutable for
   non-super-admins. **The parent must deploy these two arms surgically to
   the live rules (the stories block was never surgically edited before, so
   live ≈ repo for this block); until deployed, layers 1+2 hold the gate
   for all app users and only a raw-API attacker could bypass.**

## Addendum E/E2 — Approving a verification request did not apply it

Lifecycle PROVEN working by the owner's screenshots (submit → «قيد
المراجعة» → approve → «تمت الموافقة» + admin reply on the card). The grant
application had TWO proven breaks:

1. **PROVEN (reader discards the frame for 10002):** `toWesalUser`
   (UserRepositoryImpl) forced `activeFrameId = ADMIN_FRAME_ID`
   unconditionally for every admin account ("10002 keeps the historical
   always-crest rule") — the approval DID write `frameId=cust_18` to the
   doc, but the profile/avatar reader never read it back for the owner's
   own account (his test target was 10002, self-approval). **Fix:** both
   admin accounts now share the official rule — a live granted/set frame
   wins; the crest is only the default when no live frame is set.
2. **PROVEN (non-atomic approval + silent swallow):**
   `reviewSubscriptionRequest` flipped the request status to APPROVED
   FIRST, then granted verification via `getOrThrow()`, then granted the
   frame inside a swallowing `runCatching {}`. Any grant-write failure
   therefore produced exactly the device evidence: «تمت الموافقة» with
   zero application and no visible error. **Fix:** the approval now
   builds a pure `SubscriptionGrantLogic.GrantPlan` (request fields →
   seal/glow/frame, normalized through the same fromKey fallbacks the
   writers use), applies verification THEN frame with failures
   PROPAGATING, and flips the status LAST — a failed grant leaves the
   request PENDING with a clear Arabic error in the panel. Field-contract
   audit: badge writer fields (`isVerified`, `verificationType`,
   `verificationGlowColor`) and the frame field (`frameId`) are exactly
   the fields `toWesalUser` and the renderers read — no name/value
   mismatch beyond break #1. Unit tests cover the owner's exact case
   (BLACK / cust_18 / RED) plus blank-frame and fallback cases.
   **SUSPICION (live rules):** whether the LIVE users-update rules (r4
   fallback variant + surgical arms, not the repo file) accept the admin
   grant write could not be verified from here; if they deny it, r13's
   reordered flow now surfaces that as a visible panel error with the
   request still PENDING instead of a silent no-op — the parent can then
   deploy the narrow arm.

## Addendum F — Framed-avatar geometry differs by site

**PROVEN divergence:** every real render site passes
`isUserFramed = user.photoUserFramed` to `WesalAvatar` (Settings header,
ProfileScreen, chat rows, admin panel, …) — the subscription dialog's
«معاينة حية للطلب» preview was the ONLY site omitting it (default false).
Inside `WesalAvatar`, `isUserFramed=true` excluded the photo from the
bounds/cutout path (`framedCutout` / `cutoutTransform` gates), so the
header rendered the owner's cutout photo through the normal-photo branch
(squeezed into the aperture disc, smaller and lower, glow gap above the
head — screenshot 169229), while the preview took the bounds-driven
bottom-anchored fill (figure fills the ring, head high — screenshot
169227, the owner's accepted output).

**Fix (unify on the preview's geometry):** the cutout path no longer
excludes user-framed photos — a verified/detected cutout takes the bounds
geometry at EVERY site. `isUserFramed` keeps governing only OPAQUE photos
(no cutout evidence), whose crop-editor composition still renders as-is
(WYSIWYG preserved), and the preview now passes
`isUserFramed = user?.photoUserFramed == true` too, so it is truthful for
opaque photos as well. Transparent cutouts unchanged (same
`FramedCutoutLayout.compute` inputs).

## Addendum G — Cold start hangs on loading

**PROVEN blocking chain (UI level):** `MainActivity`/`MainViewModel` were
already non-blocking (start destination = Home from local auth state at
construction; route refinement capped at 3s; all rechecks — registry,
phone heal, gift revert, welcome gift — background and throttled;
Firestore offline persistence ON). The visible hang was
`ChatsListScreen`: whenever the Room cache was empty (fresh install /
cleared data) AND the first server snapshot was slow, the screen showed
ONLY a centered spinner + «جاري تحميل المحادثات…» — exactly the
quota-exhausted/slow-backend condition of 2026-11-27. The repository
already flips to READY on the first snapshot including cache
(MetadataChanges.INCLUDE), so the state does resolve — the defect was
that LOADING owned the whole screen while it lasted.

**Fix:** LOADING with an empty list now renders the normal empty state
immediately, with sync shown only as a thin `LinearProgressIndicator` at
the top + a small caption; the list fills in by itself when the snapshot
lands. The ERROR state (with retry) is unchanged — it only appears on a
real listener error. Home's first frame never waits on any network or
listener state.

## Item H — Light-mode invisible text (app-wide sweep)

**PROVEN (theme defect):** when an admin global appearance or a personal
preset is active, `WesalTheme` remapped the Material color scheme from the
palette — but only `surface`/`onSurface`/`background`/`onBackground`.
Material 3 paints text-field and card containers from the
`surfaceContainer*` slots, which stayed at the BASE scheme's values, so a
remapped appearance could pair a light container with light text (the
owner's white-ghost typing in light mode, device-proven in the assistant
composer). **Fix:** the scheme copy now also syncs `surfaceVariant`,
`surfaceContainer`, `surfaceContainerLow/High/Highest/Lowest` from the
palette.

**Sweep (every text input in the app):** all fields now take
`colors = wesalFieldColors()` (active palette: text, cursor, label,
placeholder, container) — 63 fields restyled:
AdminVerificationScreen ×25, AdminVerify ×1, SettingsScreen ×7,
SupportTicketsDialog ×3, StoriesScreen ×3 (+1 converted, below),
NewChatContactsScreen ×7, ChatsListScreen ×6, GroupsScreen ×5,
UserProfileDetailScreen ×3, ChatDetailScreen ×2, ChannelDetailScreen ×1,
WesalEmojiKeyboard ×1. Fields that already passed explicit palette colors
were left untouched (ProfileScreen ×12, ProfileSetupScreen ×6,
VerifyPhoneScreen ×2, ChannelsScreen ×4, the assistant composer, and
others — verified palette-sourced).

**Hard-coded findings (reported per the brief):**
- StoriesScreen media-caption field: hard-coded to the DARK palette
  constants (white text on `WesalSurfaceElevated`) in every theme →
  converted to `wesalFieldColors()`.
- PhoneLoginScreen `inputColors`: `Color.White` text — on the login
  flow's FIXED branded dark artwork (always-dark by design, not a themed
  surface). Left as-is intentionally.
- CameraCaptureScreen caption + StoriesScreen story-reply field:
  `Color.White` over camera/media — correct by design. Left as-is.

## Item I — مساعد وِصال composer + latency

**I.1 Interrupt — PROVEN defect:** `AssistantViewModel.dispatch` launched
an anonymous coroutine with no handle; `sendText`/`sendImage`/
`stopAndSendVoiceRecording` REFUSED while `_isSending`, and the screen
disabled the photo/dictation/send controls — a slow reply («بيكتب...»)
could neither be stopped nor superseded. **Fix:** the VM keeps the ask's
`Job` + a generation counter (`AssistantLogic.replyApplies`, unit-tested):
`cancelInFlight()` cancels and clears the typing state immediately; any
new send SUPERSEDES (old job cancelled; its late reply/error — the
blocking socket read is not interruptible — is dropped by the generation
guard). The screen shows a visible STOP control (Icons.Default.Stop,
«إيقاف الرد») while a reply is in flight, the send button supersedes
instead of dropping the draft, and the photo/dictation/voice-note
controls no longer disable during flight. `clearConversation` also
cancels an in-flight ask so a late reply can't resurrect a wiped chat.

**I.2 Latency:** client — `SupabaseAssistantClient` connect timeout
10s→8s, read timeout 60s→45s (aligned with the server budget below).
The dominant cost is server-side and OUT of this repo commit —
**⚠ EXACT FUNCTION CHANGE FOR THE PARENT TO DEPLOY** (Supabase Edge
Function `ai-assistant`): (a) wrap EACH model attempt in
`AbortSignal.timeout(12_000)` so a stalled model fails over in ≤12s
instead of burning the platform fetch timeout serially; (b) keep the
chain fastest-first (flash-class model first, larger models only on
failure); (c) enforce a ~40s TOTAL budget across the chain, then return
the existing honest error shape. Daily-cap (429) and error honesty
unchanged. Client read timeout (45s) sits just above the server budget
so the server's error, not a client hang, is what surfaces.

**I.3 + I2 Dictation — PROVEN defects:** the r10 listener was single-shot:
`onResults` and EVERY `onError` set `isDictating=false` and ended the
session; a thinking pause produced `ERROR_SPEECH_TIMEOUT` + a "not
recognized" toast; on devices whose recognition service is broken,
`startListening` failed with at most a generic toast (the owner's «ما
بينقلش الكلام كتابة»). **Fix (continuous dictation):** while dictation
mode is ON, results commit their segment (`dictationBase` advances) and
listening auto-restarts after 250ms; pause/transient errors
(SPEECH_TIMEOUT, NO_MATCH, NETWORK, AUDIO, SERVER, RECOGNIZER_BUSY,
CLIENT, …) restart QUIETLY; longer silence-length extras (3s/5s) are
set where the engine honors them. Stops ONLY on: the user's mic tap,
a hard error (permissions / language unsupported — with its honest
Arabic notice), or `DictationLogic.MAX_FAST_FAILURES` (3) consecutive
instant deaths — the service is then declared unavailable with the
honest notice «الإملاء الصوتي غير متاح على هذا الجهاز حالياً» instead
of looping or failing silently. All decisions live in the pure,
unit-tested `DictationLogic`. The main chat composer has NO dictation
path (verified — assistant-screen only), so there was nothing to share
the fix with; `DictationLogic` sits in core/util for reuse.

## Addendum J — Profile completion dead-ends on save timeout

**PROVEN mechanism (device: a NEW user from the promo, red banner
«انتهت مهلة الاتصال بالخادم…», trapped on «حفظ وبدء استخدام WESAL»;
that night's trigger was the console-verified exhausted Firestore daily
write quota):** `AuthRepositoryImpl.completeUserProfile`'s main write
was already queued (`awaitQueued`), but three pre-steps could throw and
abort BEFORE the write was ever issued — `reserveUniquePhone` (12s
timeout → throw), the existing-doc read (`awaitBounded` 12s → throw,
the exact banner text), and the publicId duplicate check
(`awaitBounded` → throw). On top, `AuthViewModel.completeProfile`
wrapped the whole call in the shared 20s `authCall` ceiling — SHORTER
than the repository's own ~40s bounded chain — so the VM timed out and
showed the banner even while the repository was still legitimately
working. Every failure path set `errorMessage` and stayed on the form:
no entry, no queue, no retry.

**Fix (the r12 queued philosophy, applied to registration):**
- Repository: an INFRASTRUCTURE failure of the phone reservation now
  proceeds (reservation deferred; the number stays unverified — no
  phoneHash — and the Supabase registry remains the verification-time
  uniqueness authority); the snapshot read falls back to cache, then to
  NO snapshot (snapshot-derived writes are skipped, privacy settings
  never clobbered blind); the duplicate @ID check proceeds when the
  CHECK itself fails and blocks only on a duplicate actually found.
  User-fixable failures (duplicate @ID, a phone owned by another
  account, a banned number) keep their exact blocking messages —
  classified by the pure, unit-tested `PendingProfileLogic`.
- View model: the save gets its own 60s ceiling aligned with the
  repository chain. On an infrastructure failure it persists the form
  as a `PendingProfile` in DataStore, stamps the startup cache
  complete, shows only the quiet note «سيتم حفظ بياناتك تلقائياً —
  بنكمّل الحفظ في الخلفية», and navigates HOME immediately. No red
  banner can block entry again.
- Retry: `AuthRepository.retryPendingProfileCompletion()` re-runs the
  full completion from the stored record — kicked immediately after
  queueing and again from `MainViewModel` on every launch (background,
  never gating the first frame). It clears the record on success, and
  also on a user-fixable failure (a claim that can never land must not
  retry forever); infrastructure failures keep it queued. The stored
  photo Uri degrades to none if unreadable at retry.
- Sibling audit: the phone-gate completion stamp already writes via
  `awaitQueued` and the gate accepts the Supabase registry directly
  (r11 self-heal re-stamps the mirror in the background) — WIRED, no
  trap. The publicId claim and the phone reservation were the gated
  siblings; both are queued by the changes above.

---

## Addendum K — Old-device performance + compatibility pass (API 29 focus)

**SDK levels (verified):** minSdk 26, targetSdk 35, compileSdk 35 —
Android 10 (API 29) sits mid-range; nothing about the configuration
excludes it, and Android 16 runs the targetSdk-35 contract.

**API-level hazard sweep — all correctly guarded (evidence, not guesses):**
- `POST_NOTIFICATIONS` runtime request fires only on
  `SDK_INT >= TIRAMISU` (MainActivity); the permission is a no-op below 33.
- Every `PendingIntent` in MainActivity / WesalFirebaseMessagingService /
  WesalListenerService carries `FLAG_IMMUTABLE` (targetSdk 31+ requirement).
- `registerReceiver` (WebRtcCallManager audio monitor) uses
  `RECEIVER_NOT_EXPORTED` on TIRAMISU+, the legacy overload below.
- MediaStore writes (`RELATIVE_PATH`/`IS_PENDING`, both API 29+) are
  `SDK_INT >= Q` guarded with pre-Q legacy file fallbacks (audio saver in
  ChatDetailViewModel, QR saver in WesalQrCodeBox, the unified media saver).
- Foreground services: manifest declares `foregroundServiceType`
  (`camera|microphone`, `remoteMessaging`) plus the matching
  `FOREGROUND_SERVICE_*` permissions (API 34 requirement), and
  `USE_FULL_SCREEN_INTENT` is declared.
- Splash uses the androidx `installSplashScreen()` backport with
  keep-on-screen = false — identical behavior on API 29.
- Photo picking uses the androidx PickVisualMedia contract (backported).
- No exact alarms anywhere (nothing to guard). GIF decoding splits at
  API 28 (`ImageDecoderDecoder` 28+, `GifDecoder` below) in the Coil
  ImageLoader. `java.time` usage is safe at minSdk 26.

**Performance — what was already fine:**
- WesalAvatar decodes at DISPLAY size: every Coil request is built with
  explicit `.size(containerPx / innerPx)` (the 1536×1536 royal artwork is
  never decoded full-size for a list avatar); the alpha-bounds analysis
  decodes with its own oversample cap. Coil is configured with a 25%
  memory cache and a 100MB disk cache.
- Frame animation is already tiered by on-screen size (NONE < 52dp —
  list rows create no infinite transitions; REDUCED = glow pulse only;
  FULL reserved for ≥96dp hero avatars), and both the per-frame flag and
  the admin master switch apply live.
- Application.onCreate already defers notification-channel creation to
  the first idle frame; startup routing is local-first (Addendum G).
- Footprint: r13 adds NO assets/binaries (code only) — the r12 size win
  (61.8MB) is untouched.

**Performance — the one real gap found and fixed:** nothing anywhere
consulted `ActivityManager.isLowRamDevice`, so an Android Go / low-RAM
device paid the same glow-pulse/shine animations as a flagship.
`WesalAvatar` now resolves `isLowRamDevice` once per context and forces
the static tier there (frames render their first frame; no infinite
transition is created). Combined with the size tiers, a low-end
device's lists are fully static while hero avatars stay cheap.

**Honest limit:** the owner's "heavy on Android 10" feel also rides on
the backend realities documented all day (free-tier Firestore latency,
quota exhaustion) — no client change can mask a stalled snapshot; the
r13 queued/cached patterns (Items C, G, J) are what keep that latency
off the UI.

---

## Requires parent action
1. **Console deploy (surgical):** the two `isOfficial` arms in
   `firestore.rules` stories block (Item D, layer 3).
2. **Supabase deploy:** the `ai-assistant` per-model timeout + total
   budget change (Item I.2 spec above).
3. `system_config/app_update`: set at r13 publish time (standing plan),
   pointing at r13's versionCode.

---

# ADDENDUM L (owner, 19:45–19:48, photos of a NEW user's phone — same round)

Context: tonight the Firestore free DAILY WRITE quota is exhausted
(console-proven, ~43k writes/24h) and the READ quota is also failing.
The quota is the symptom; the items below are the CODE defects it
exposed. (One commit on top of fcbcff6.)

## L1 — Raw error text rendered as channel content — PROVEN mechanism

- Opening the official «فريق وصال» channel showed the full raw
  Firestore exception ("RESOURCE_EXHAUSTED: Quota limit exceeded…
  project_number: 255196025471…") as visible content.
- Mechanism (code-proven): `ChannelsViewModel` fed `it.message`
  (== the Firestore exception's raw string; the `?: "…"` Arabic
  fallback NEVER fires because an SDK exception always has a message)
  into `showTempMessage(...)`, which `ChannelDetailScreen` renders as
  an error banner Surface at the top of the channel. Same pattern at
  ~12 sites in ChannelsViewModel, 8 `postStatus(localizedMessage)` in
  GroupsScreen, 5 in StoriesScreen, 2 media-save Toasts in
  ChannelDetailScreen.
- Fix: the ErrorCopy sweep (L5 below) — every one of these sites now
  maps through `ErrorCopy.friendly(...)`.

## L5 — The leak is app-wide — PROVEN + the sweep

- New evidence (19:48): the CONTACTS screen rendered the raw
  READ-quota exception in red as its error state; the «بيانات الحساب»
  profile screen rendered it in a black card under the avatar; the
  ADMIN PANEL rendered it as a giant banner.
- Full census: **154 raw-extraction sites** outside the repositories
  (`VAR.localizedMessage ?: X`, `VAR.message ?: X`, bare
  `VAR.localizedMessage`) across 19 UI/VM files, PLUS 6 in repository
  state producers that screens render verbatim (chat-list sync state
  ChatRepositoryImpl:309, message sync state :714, sessions sync
  UserRepositoryImpl:1778, contact-lists sync :4514 — the contacts
  screenshot's exact source — and two auth error mappers in
  AuthRepositoryImpl).
- Fix: new pure `core/util/ErrorCopy.friendly(error, fallback)` —
  NEVER returns an SDK message: Firestore exceptions map by typed
  code (RESOURCE_EXHAUSTED → fixed quota Arabic; UNAVAILABLE /
  DEADLINE_EXCEEDED → connection Arabic; PERMISSION_DENIED → «غير
  مسموح بهذا الإجراء»; anything else → the caller's fixed fallback);
  IOException → connection copy; an exception whose message is OUR
  OWN authored Arabic (contains Arabic script, no technical markers)
  passes through, preserving curated guard copy like «الحساب غير
  موجود». A scripted transform rewrote **152 sites**; the 6
  repository producers + auth mappers were hand-fixed. Post-sweep
  grep for `localizedMessage` / `.message ?:` in UI/VM code: ZERO
  remaining (only state-field reads like `uiStatus.message`, whose
  producers are swept, and comments). Unit-tested (ErrorCopyTest:
  quota/unavailable/permission/io mapping, authored-Arabic pass-
  through, English collapse, marker rejection).
- Icon tints (L5b): swept all `tint = Color.White` / near-white
  literals — EVERY hit sits over media or a dark scrim (camera,
  media viewer, story viewer, fullscreen video, channel media save
  chip, phone-login branding panel) = by design. No hard-coded
  white/near-white icon tint exists on a themed surface, and no icon
  is tinted with a background/surface slot. The owner's «الأيقونة
  بقت مخفية» could not be reproduced from code: SUSPICION — the
  same palette/scheme pairing family as the text ghosting (Item H /
  M2), addressed by the theme pairing invariant below; if it recurs,
  a screenshot of the exact icon makes it a one-line fix.

## Item H / M2 deepened — the pairing defect, PROVEN in Theme.kt

- The base palettes are correctly paired (light: textPrimary
  #0A1116 on surfaceElevated #E6EDF2). The break is structural:
  (a) several field sites paired PALETTE text colors with a
  SCHEME-provided container (the pre-M2 contacts search field set
  text colors only) — palette and scheme resolve independently, so
  a light text can land on a light container; (b) inside
  `WesalTheme`, `textPrimary` and `surfaceElevated` are overridden
  INDEPENDENTLY: the global-appearance branch validates custom text
  against `surface` only and never touches `surfaceElevated`;
  surface presets replace `surfaceElevated` without touching text.
  No invariant guaranteed the pair every input field relies on.
- Fixes: (1) theme-level pairing invariant in `WesalTheme` — if
  textPrimary is illegible on surfaceElevated (luminance delta <
  0.35, the same threshold the existing custom-text validation
  uses), surfaceElevated snaps back to the base elevated of the
  text's own luminance side; (2) the two device-proven ghost sites
  now use the standard `wesalFieldColors()` pairing (text AND
  container from the palette): the assistant composer (Item H's
  screenshot) and the contacts search field (M2). The Item-H
  confirmed-sites list therefore gains: **contacts search field
  (NewChatContactsScreen:443)** and the assistant composer
  (AssistantChatScreen), both now on wesalFieldColors().

## L2 — False "account not available" — PROVEN (two conflations)

- (1) `UserRepositoryImpl.observeUser` mapped listener ERRORS to
  `trySend(null)` — the same value as a missing document — so a
  quota/network failure was indistinguishable from non-existence,
  and the profile screen could only spin or mislabel.
- (2) The profile screen's «هذا الحساب غير متاح حاليًا» branch fired
  on `target.hiddenFromSearch` for non-admin viewers; 10002's doc
  PROVABLY carries hiddenFromSearch=true (r12), so any regular user
  opening the owner's profile from contacts hit "unavailable" for
  an existing account. hiddenFromSearch governs SEARCH visibility,
  not profile existence (same asymmetry class as r12 contacts).
- Fix: new `UserLoadState` (Loading / Loaded / NotFound / Failed) +
  `UserRepository.observeUserState` (its own listener mapping
  error→Failed, !exists→NotFound); the profile VM exposes
  `peerState` + `retryProfile()` (re-subscribes); the screen renders
  Failed → retryable Arabic error + «إعادة المحاولة» button,
  NotFound → «الحساب غير موجود», and the unavailable branch now
  requires actual deletion (deletedAt/deletedPermanent) —
  hiddenFromSearch removed from it.

## L3 — Official chat opens empty — PROVEN mechanism

- The welcome IS a real message doc (`welcome_<uid>`), but
  `ensureOfficialWelcomeChat` wrote it as THREE separately-awaited
  writes (chat doc set → message set → preview update set, plus the
  welcomeSent stamp). Under the dead write quota the chat set could
  land while the message set threw into the surrounding runCatching
  — leaving a chat whose list preview shows «مرحبًا بك يا سحر محمد
  👋» with NO message doc: the detail opens bare-empty.
- Fix (repository): chat doc + welcome message + preview update are
  now ONE atomic `WriteBatch` committed via `awaitQueued()` — the
  divergence is impossible by construction, and the pair is visible
  in the local snapshot immediately (latency compensation) even
  while the server cannot accept writes; it commits on quota reset.
  The welcomeSent stamp is likewise queued.
- Fix (screen): `ChatDetailScreen` renders a synthetic welcome
  bubble from the chat's own `lastMessagePreview` whenever the
  official chat's message list is empty — list and detail can never
  disagree, and the real message doc replaces it automatically once
  it lands/loads.

## L4 — Dead actions under backend failure — PROVEN + fixed

- Channel «اشتراك»: the failure WAS surfaced, but as the raw
  exception text (ChannelsViewModel:191 `it.message`) — invisible
  as a giant English banner users dismiss as garbage; now the
  honest Arabic quota/connection state via ErrorCopy.
- Contacts «طلب مراسلة» / «مراسلة»: `getOrCreateDirectChat`'s birth
  writes used plain `.await()` — a quota rejection killed the tap
  (raw error, no chat). Fix, preserving the r12 denial semantics:
  the ACCEPTED/support create set and the existing-chat undelete
  update are now `awaitQueued()` (chat born locally at once, server
  commits later); the PENDING-request create keeps `.await()` so a
  PERMISSION_DENIED still triggers the honest contact-request
  fallback synchronously — but a RESOURCE_EXHAUSTED now re-issues
  the birth via `awaitQueued()` and opens the chat instead of
  dying. `ensurePendingContactRequestDoc` was already best-effort.

## L6 — Outgoing call hangs at «جاري الاتصال» — PROVEN mechanism

- Two unbounded/flapping paths: (1) `initiateCall(...).await()`
  inside the repository suspends until the call-doc write ACKs —
  under quota/stall it can pend indefinitely, and the dialer's only
  failure exit was that await returning; (2) the 45s no-answer exit
  was a `LaunchedEffect(isIncoming, connState)` — EVERY WebRTC
  connection-state flap restarted the delay, so under signaling
  failure the exit never fired.
- Fix: `initiateCall` is wrapped in
  `withTimeoutOrNull(CALL_SETUP_TIMEOUT_MS = 20s)`; timeout or
  failure → «تعذر الاتصال — حاول مرة أخرى», brief hold, call UI
  released (`finishCallLocally`). The deadline effect is now keyed
  on the call only (`LaunchedEffect(isIncoming)`): at 20s, if no
  call doc exists and not connected → the same honest setup-failure
  exit; at 45s total, the existing «لم يتم الرد» (MISSED) exit —
  neither can be reset by state flapping. The incoming side already
  had a bounded offer wait (OFFER_WAIT_TIMEOUT_MS) — unchanged.
- Residual (SUSPICION, documented): if a timed-out call-doc write
  lands server-side AFTER the caller has exited, the callee may
  surface a brief incoming call for an abandoned attempt; their
  own bounded offer wait ends it. Eliminating it requires the
  callId to be generated client-side and cancelled on timeout —
  noted for a future round, not smuggled in here.

---

# ADDENDUM M (owner, 19:50–19:51 — same round)

## M1 — Search false "not found" — PROVEN

- Test case (owner-proven): numeric ID **68742 = سحر محمد
  (@omeslam)**, registered tonight, visible in the owner's own
  admin-panel users list wearing all_customers. Global search for
  68742 showed BOTH the honest failure line («تعذر إجراء البحث
  حاليًا، تحقق من الاتصال وحاول مرة أخرى» — the query died on the
  exhausted READ quota; UserRepositoryImpl:914 throws exactly this)
  AND «لم يتم العثور على حساب مطابق» below it.
- Mechanism (code-proven): NewChatContactsScreen rendered the
  not-found item on `extraGlobalResults.isEmpty() && !state.isSearching`
  with NO regard to `state.error` — a failed query (error set,
  results empty, not searching) satisfies the verdict condition.
- Fix: pure `SearchStateLogic.shouldShowNoMatch(query, isSearching,
  hasError, resultCount)` gates the item — the verdict renders ONLY
  after a successful empty query. Unit-tested incl. the exact 68742
  scenario (failed query → no verdict).

## M2 — Contacts search field ghost digits

- The field (NewChatContactsScreen:443) set text colors from the
  palette but left its container to the Material scheme — the
  palette/scheme pairing defect of Item H. Now on
  `wesalFieldColors()`; recorded in the Item-H confirmed-sites list
  above, and the theme pairing invariant (L5/H section) guards the
  whole class.
