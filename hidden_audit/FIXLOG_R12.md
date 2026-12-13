# FIXLOG — Round 12 (2026-11-27)

Hotfix driven by the owner's r11 device test. PROVEN and SUSPICION are
kept separate throughout. No release is published from this round's
work — the parent publishes v1.0.0-r12 ONCE after verifying CI.

## PROVEN facts this round is built on

- **A (verification requests lost):** the owner submitted a التوثيق
  request from account 10002 on r11; Settings showed the raw English
  banner "Object does not exist at location." and the admin panel
  (طلبات التوثيق → قيد المراجعة) showed ZERO requests. Traced in code:
  `UserRepositoryImpl.submitSubscriptionRequest` uploaded the ID image
  to Firebase Storage FIRST via
  `uploadProfileMediaToStorageOrSmallFallback` (putBytes +
  downloadUrl); the helper RETHROWS the Storage exception
  (OBJECT_NOT_FOUND — Storage is effectively unprovisioned on this
  managed project; avatar uploads only ever survived via compact
  encodes, and §5.4 had removed the inline fallback from this helper),
  so the exception escaped BEFORE the Firestore
  `subscription_requests` doc was written, and
  `SettingsViewModel.submitSubscriptionRequest` surfaced
  `err.localizedMessage` verbatim. Any Storage failure silently killed
  the whole request.
- **B (r11 calls verdict, owner 17:47):** voice calls AND their ring
  work on r11 («جربت الاتصال والرنة اشتغل معايا تمام») — the round-11
  ring path is device-confirmed for voice.
- **C (video ring, owner):** a VIDEO call produces a single ring/beep
  and then silence instead of the continuous «تيت تيت تيت».
- **D (camera switch, owner):** in a video call, front→rear switching
  works, but switching rear→front again hangs/freezes the call
  («بيتهنج»).

## Item 1 — The request survives Storage failure (A)

- `submitSubscriptionRequest` restructured: the picked ID image is
  encoded ONCE to compact JPEG bytes by the new
  `encodeIdDocumentJpeg` (ImageEncode.kt), which walks the pure
  `SubscriptionRequestLogic.encodePlan()` — side ladder
  1024→768→512→384 × quality ladder 85→72→60→48→36→28 — and keeps the
  FIRST encode whose base64 length fits the budget
  (`MAX_INLINE_BASE64_CHARS = 750_000`; base64 of ≤562,500 bytes; the
  whole doc stays ≈¾ of Firestore's 1,048,576-byte limit).
- The Storage upload is then attempted with those exact bytes
  (`uploadRawBytesToStorage`, Result — never throws). Payload choice
  is the pure `SubscriptionRequestLogic.resolvePayload`:
  STORAGE (URL wins, inline dropped) / INLINE (no URL → the doc
  carries `idDocumentInline` = `data:image/jpeg;base64,...`) / NONE
  (image undecodable → request still written, admins see it carries
  no image). The doc gains `idDocumentInline` + `idDocumentSource`;
  the Firestore `set(...)` is now the ONLY step that can fail the
  submission. The old `check(idDocUrl.isNotBlank())` abort is gone.

## Item 2 — Admin read side (A)

- PROVEN correct, no change needed: writer and reader use the same
  collection (`Constants.COLLECTION_SUBSCRIPTION_REQUESTS` =
  "subscription_requests"); the writer stores `status = "PENDING"`;
  `observeSubscriptionRequests()` streams the whole collection
  (limit 250) and `AdminSubscriptionRequestsSection` defaults its
  filter to "PENDING", ordering in-memory by createdAt descending.
  The panel's zero was fully explained by the lost write.
- The admin request card now renders the ID image from whichever
  payload exists via the pure
  `SubscriptionRequestLogic.displayImageRef(url, inline)` (URL first,
  else the inline data string — `wesalImageModel` already decodes
  `data:` URIs to bytes for Coil), and the full-screen preview uses
  the same ref. When neither exists it shows «لا توجد صورة هوية
  مرفقة بهذا الطلب» instead of a blank gap. Legacy docs (Storage URL
  only, no new fields) parse with defaults and render exactly as
  before; `toSubscriptionRequest()` reads the two new fields with
  blank defaults.

## Item 3 — No raw error text (A)

- `SettingsViewModel.submitSubscriptionRequest` no longer touches
  `err.localizedMessage`. Success and failure texts come from the
  pure logic: success = «تم إرسال طلبك بنجاح، وهو الآن قيد المراجعة»;
  ANY failure = «حصلت مشكلة وإحنا بنبعت الطلب، حاول تاني» (EN
  equivalents alongside). Unit tests assert the failure strings
  contain no exception vocabulary ("Object does not exist",
  "Exception", "Storage").

## Item 4 — Name truncation in the request dialog (A)

- The live-preview card squeezed `WesalNameWithBadge` into a
  weight-1f column beside the avatar → «اسلام احمد شح...». The card
  is restructured to the r10 admin-row pattern: header row (avatar +
  «معاينة حية للطلب» caption + `@publicId • ID: numericId` line,
  softWrap=false), and the name on its OWN full-width line below.
- `WesalNameWithBadge` gains an opt-in `maxNameLines` parameter
  (default 1 — all ~70 existing call sites unchanged); the preview
  card passes 2 with `Modifier.fillMaxWidth()`.
- Dialog sweep (same no-broken-text rule): the info banner wraps
  naturally at full width ✓; seal/glow/frame pickers are horizontally
  scrolling chip rows whose labels size to content ✓; the attach-ID
  button text wraps inside its full-width button ✓; previous-request
  rows set no maxLines on their texts ✓. Nothing else in the dialog
  truncates.

## Item 5 — Sibling audit: upload-aborts-write pattern

Every user-facing flow where a media upload is awaited before a
Firestore write was audited. Verdicts:

FIXED (upload exception aborted the primary write; now degrades):
- `UserRepositoryImpl.submitSupportTicket` — attachment upload killed
  the ticket write; now runCatching → ticket written without the
  attachment.
- `UserRepositoryImpl.updateProfile` — avatar AND cover uploads each
  aborted ALL profile-field updates; each now runCatching → fields
  written, old photo/cover kept.
- `AuthRepositoryImpl` profile completion — photo upload aborted the
  entire setup write (name/ID/phone); now runCatching → setup
  completes without the photo.
- `GroupRepositoryImpl.createGroup` — avatar upload aborted group
  creation; now degrades to no avatar.
- `GroupRepositoryImpl.updateGroupInfo` — avatar upload aborted the
  name/description update; now keeps the old avatar.
- `ChannelRepositoryImpl.createChannel` — avatar upload aborted
  channel creation; now degrades to no avatar.
- `ChannelRepositoryImpl.updateChannel` — avatar upload aborted the
  title/description update (and could stamp
  `avatarSetByOfficialEditor` for a photo that never landed); now
  both fields are set only on a successful upload.

ALREADY SAFE (media IS the primary intent, or no media involved):
- `updateProfileImages` — the images are the whole operation; fails
  with a human Arabic `check()` message, nothing else is lost.
- Story publish (image/video/audio) — the story IS its media; a doc
  without media would be meaningless.
- Channel post with media — the media is the post's content (type
  IMAGE/VIDEO/AUDIO); text-only posts never touch the upload.
- Chat media messages — the media is the message; resumable-session
  retry logic already surrounds the upload.
- `ChatRepositoryImpl.setChatOfficialWallpaper` — the written value
  IS the uploaded wallpaper.
- Admin official-identity photo — already runCatching with a human
  Arabic error; the photo is the intent.
- `reportUser` — no media at all; the report doc is written directly.
- `uploadLibraryImageOrDataUrl` — dead helper, no callers.

## Item 6 — Tests

- New `R12LogicTest`: payload choice (storage wins / inline fallback
  incl. the exact OBJECT_NOT_FOUND shape / blank-URL counts as
  failure / NONE still written), base64 length math, budget boundary
  exactness + whole-doc headroom vs the 1 MiB limit, encode-plan
  ordering/monotonicity/completeness, display-ref precedence,
  message mapping (exact Arabic strings; no exception vocabulary).
- Addendum tests below (ringback predicate, camera state machine).

## Addendum A — Video ring plays only once (C)

Diff of the video vs voice ring paths, from code:

- Callee, full-screen-intent path: `IncomingCallActivity` plays the
  ringtone itself with `isLooping = true` (API ≥ P) — SHARED by voice
  and video, no video branch exists. This is the path the owner's
  voice test exercised.
- Callee, no-FSI fallback: BOTH `WesalListenerService` and
  `WesalFirebaseMessagingService` post the incoming-call
  notification with a sound but WITHOUT `Notification.FLAG_INSISTENT`.
  PROVEN platform behaviour: a notification sound plays exactly ONCE
  unless FLAG_INSISTENT is set — this surface is a one-shot beep by
  construction, for any call type.
- Caller ringback: ONE shared ToneGenerator loop in CallActivity for
  voice and video (round 11) — but the loop ignored `startTone`'s
  Boolean result. PROVEN API behaviour: `ToneGenerator.startTone`
  returns false when the generator can no longer produce the tone,
  which happens when the audio mode/focus changes under it. The
  video session start performs exactly those changes (camera
  capturer start, speakerphone route, WebRTC audio-device init)
  immediately after the outgoing screen opens — so the first beep
  played and every later `startTone` silently failed into the dead
  generator. (Which of the two surfaces the owner heard is SUSPICION
  from code alone; both are now fixed by construction.)

Fixes:
- Both services set `FLAG_INSISTENT` on the audible fallback
  notification → its ringtone loops until answer/reject/timeout,
  like a real call.
- The ringback's play/stop decision is extracted to the pure
  `CallRingLogic.shouldPlayRingback` (JVM-tested: outgoing-only,
  permission gate, stop-on-connect, hasConnected latch). The loop
  now checks `startTone`'s result: on false it releases and
  recreates the ToneGenerator and retries within the same cycle
  (logging if the route still refuses), so an audio-init race can
  cost at most one beep, never the whole ring.

## Addendum B — Camera switch freezes on switch-back (D)

- PROVEN mechanism (code): `WebRtcCallManager.switchCamera()` was a
  bare `videoCapturer?.switchCamera(null)` — null
  `CameraSwitchHandler` (done/error invisible) and no in-flight
  guard; `createCapturer` also passed a null events handler. A
  camera switch is an async stop→open→start reconfiguration of the
  Camera2 session; the switch-BACK tap therefore landed mid-switch,
  the capturer wedged, capture never resumed, and the failure was
  silent — the frozen call the owner reported.
- Fix: switches are serialized through the pure
  `CameraSwitchStateMachine` (JVM-tested): one flight at a time
  (extra taps refused, never queued); facing flips ONLY on a
  confirmed `onCameraSwitchDone`; stale callbacks (arriving after a
  resolution) are rejected so they cannot corrupt the facing state.
- A real `CameraSwitchHandler` is now always passed. On
  `onCameraSwitchError`, on a synchronous throw, or on a 5s watchdog
  timeout with NO callback, `recoverCameraCapturer()` rebuilds the
  capturer for the camera the call is already on and restarts
  capture into the SAME video source — the peer connection, audio
  and video track are untouched, so the call stays alive; only if
  recovery itself fails does the user see «تعذر تبديل الكاميرا»
  (Toast via the new `cameraMessage` flow) while the call continues.
- CallActivity re-attaches the local renderer sink after every
  completed switch/recovery (`cameraSwitchCount`) so the preview
  cannot sit frozen on the old camera's last frame, and preview
  mirroring now follows the actual facing (`isFrontCamera`) instead
  of being hardcoded on.
- `endSession` cancels any pending switch watchdog.

## Addendum 2 — Official stories (owner, 17:54)

- Entry point: a «نشر حالة رسمية» SettingsRow (Campaign icon) in
  Settings, rendered ONLY when the signed-in account's numericId is
  in `Constants.ADMIN_NUMERIC_IDS` (10001/10002 — the same membership
  rule the owner specified; delegated moderators do NOT get it).
  Tapping it hands a one-shot request token through HomeScreen,
  which switches to the Status tab; StoriesScreen enters
  official mode.
- Official mode reuses the EXISTING composer flow (gallery
  photo/video, inline camera, voice, text): a verified-blue banner
  at the top of the create card («وضع النشر الرسمي: الحالة ستصل لكل
  مستخدمي وِصال. اضغط للخروج.») shows while the mode is armed;
  publishing (any of the three flows) stamps the story and disarms
  the mode. The ViewModel forces audience ALL_CONTACTS / visibility
  EVERYONE for official publishes regardless of the personal
  audience picker, and the flag rides the media retry request too.
- Publishing: `publishTextStory` / `publishMediaStory` /
  `publishAudioStory` (interface + impl + ViewModel) gained an
  `isOfficial` parameter (default false — every existing call site
  unchanged); the story doc gains `"isOfficial" to isOfficial`.
  Normal 24h expiry is untouched.
- Feed: `StoryItem.isOfficial` is parsed in `observeActiveStories`;
  the audience filter now returns true for official stories right
  after the expiry/own/blocked checks (pure decision:
  `OfficialStoryLogic.bypassesAudienceFilter`, JVM-tested), and the
  flat list is ordered by `OfficialStoryLogic.pinOfficialFirst`
  (official first, newest-first inside groups; a regular-only list
  is byte-identical to the old ordering — tested). The Status tab
  renders official stories in their own «تحديثات رسمية» section
  pinned above «تحديثات الأصدقاء»; each official row forces the
  verified badge and shows a «رسمي» chip on its OWN line under the
  name (never squeezing the name row).
- RULES AUDIT — NO RULES CHANGE NEEDED, NO CONSOLE DEPLOY REQUIRED:
  the stories match block in `WesalAndroid/firestore.rules` reads
  `allow read: if isSignedIn() && !isCurrentlyBanned();` — reads were
  ALREADY open to every signed-in user; the contacts restriction
  lived only in the client filter above. The create arm
  (`request.resource.data.ownerUid == request.auth.uid`) is
  satisfied because the admin publishes as himself. Nothing in the
  rules file was touched this round.
- Known environment behaviour (pre-existing, not introduced here):
  media stories upload through Firebase Storage, which is
  unprovisioned on this project — media story publishes (regular or
  official) fail with the existing honest error until Storage
  exists; TEXT official stories publish end-to-end today and are
  the reliable announcement channel.

## Addendum 3 — Contacts asymmetry: viewer=10001 sees ZERO registered (owner, 17:59)

### PROVEN mechanism
- `UserRepositoryImpl.ensureNumericIdAssigned()` writes
  `hiddenFromSearch = true` (merge) onto the SECONDARY-admin account's
  doc (10002, matched by `Constants.SECONDARY_ADMIN_EMAIL`) at every
  sign-in. Every phone-hash discovery filter dropped `hiddenFromSearch`
  targets → 10002 was undiscoverable by hash for EVERYONE, while 10001's
  doc carries no such stamp → the exact device-observed asymmetry
  (10002-as-viewer finds 10001; 10001-as-viewer finds nobody). Both docs
  were server-proven stamped with correct hashes — the failure was this
  viewer-independent target filter, not data.

### Fix
- NEW pure `core/util/PhoneDiscoveryLogic.acceptsTarget(isSelf,
  requireVerified, isPhoneVerified, isBanned, deletedAt)` — the ONLY
  acceptance decision for hash discovery. `hiddenFromSearch` is
  deliberately NOT an input (WhatsApp semantics per the owner's r11
  overrule of hidePhoneNumber: privacy flags hide a user from PUBLIC
  search/display, never from phonebook-hash discovery; public search
  still honours the flag, unchanged). `considerUserDoc` delegates to
  it; `observeUsersByPhoneHashes` drops the hiddenFromSearch exclusion
  (ban/deleted/self exclusions kept; the Firestore-stamp verified
  requirement kept for the legacy source).
- Chunked listeners degrade PER CHUNK: a chunk error is DEBUG-logged
  (tag `PhoneHashLookup`) and that chunk keeps its previous matches
  instead of zeroing the whole result; other chunks keep emitting.
- The r11 persisted cache can no longer mask a fresh sync:
  `ContactsViewModel.syncDeviceContacts(force)` — force cancels an
  in-flight sync; `init` force-syncs when the rendered cache has
  matched=empty + unmatched=non-empty.
- Phonebook reading also merges the device-owner Profile ("Me") data
  rows (best-effort, runCatching, deduped by the same number key), so
  no contact row carrying a number is skipped.
- `deriveMatches` audited clean (no admin/numericId filters).
- Tests: `R12AddendaLogicTest` — viewer=10001 → target=10002 included
  via both discovery sources; self-only exclusion; banned/deleted
  excluded; legacy source requires the verified stamp.
- Post-report confirmation: Saad (789671) completed verification and
  appeared in the owner's contacts live with his gifted frame+badge —
  the contacts chain is confirmed working on device.

## Addendum 4 — Admin-chat auto welcome (owner, 17:59)

- `ChatRepositoryImpl.openSupportChatByNumericId` already persisted a
  SYSTEM intro exactly once (deterministic id `support_intro_<chatId>`
  + hasAnyMessages gate). It is now PERSONALIZED with the opening
  user's own display name via pure `OfficialChatWelcome.textFor(name)`
  = «أهلاً بيك يا {name} 🌹 اكتب مشكلتك هنا وسيتم التواصل معك
  قريباً.» (fallback name «صديقنا»); the text seeds both the chat's
  lastMessagePreview and the message body.
- Presentation/rules honesty: the doc is authored from the USER's
  session, so `senderId` is the user's own uid — claiming the admin uid
  would be impersonation and is rules-rejected. It renders under the
  official sender name «إدارة WESAL (10001)», as this intro always has.
  Admins never trigger it (the path requires adminUid != myUid).
- Tests: exact personalized text; blank/null/whitespace name →
  «صديقنا».

## Addendum 5A — Framed photo still off-reference on r11 (owner, 18:01)

### Measured (visual grounding, owner's r11 screenshot 168891 vs the
### 167172 reference composite)
- Reference: figure ≈1.22× aperture height, head clearance 0.03,
  shoulders ≈0.92×D.
- Owner's r11 render: figure ≈1.00×D tall, **0.81×D wide**, clearance
  ≈0.07, head 0.60×D — matching the height-first bounds-fit prediction
  for a narrow bust (subject box ≈0.62w × 0.94h): the r11 fit WAS
  applying on the shared `WesalAvatar` path; it simply never filled
  the WIDTH, leaving frame-coloured glow gaps at the sides.

### Fix (`FramedCutoutLayout`)
- New constants `TARGET_MIN_WIDTH_FRACTION = 1.02`,
  `MAX_WIDTH_FILL_BOOST = 1.45`. In `compute()`: after the height-fit
  scale, if the width-fill scale (1.02×D / boxW) is larger, the scale
  rises to min(widthFillScale, heightScale × 1.45) and the anchor
  switches from bottom-anchor to HEAD-CLEARANCE anchor (box top pinned
  at apertureTop + 0.03×D; the extra height overflows further behind
  the bottom plaque, per the reference). The 1.35×D width cap still
  applies last (restoring bottom-anchor semantics).
- Plain statement (per the addendum's instruction): per-photo subject
  segmentation of arbitrary OPAQUE portraits is fundamentally
  unreliable, so the opaque path keeps r11's deterministic subject
  model (`opaqueSubjectFit`, model 0.70/0.44) as its stand-in; the
  owner's photo most likely renders through the cutout-bounds path
  above (its measurements match that path's predictions).
  `photoUserFramed` WYSIWYG and true cutouts are unregressed by
  construction.
- Tests: narrow bust renders ≥1.0×D wide with clearance ≈0.03 ±0.005
  and overflow ≥0.25; wide figure keeps the height-fit identity + the
  width cap; very narrow figure caps the boost at heightScale × 1.45
  with the clearance anchor intact.

## Addendum 5B — Update prompt verification (owner, 18:01)

- AUDITED, NO DEFECT, no code change. Flow verified end-to-end:
  `MainActivity` reads the config via `observeAppUpdateConfig()`
  (snapshot listener on `system_config/app_update`) and compares
  against `BuildConfig.VERSION_CODE`.
- EXACT config field names: `enabled` (Boolean), `latestVersionCode`
  (Long), `minSupportedVersionCode` (Long), `apkUrl` (String; falls
  back to `Constants.APK_DOWNLOAD_URL` = the tinyurl when blank),
  `messageAr`, `messageEn`, `mandatory` (Boolean), `updatedAt`,
  `updatedByUid`.
- Gating: blocking = enabled && current < latest && (mandatory ||
  current < minSupported); soft (dismissible per session) = enabled
  && !blocking && current < latest && current >= minSupported;
  current users (VERSION_CODE >= latest) NEVER see it; a missing doc
  or listener error yields the disabled default (fail-open).
- THIS build's versionCode = (CI run NUMBER of the final r12 commit)
  + 100 — reported in the round's final summary for the console setup
  at publish time.

## Addendum 6 — Gift grants notify + auto-revert (owner, 18:04)

- Grant entry points: `UserRepositoryImpl.setAccountVerification`
  (badge) and `setAccountFrame` (frame), called from
  `AdminVerificationViewModel.applyVerification` / `applyFrame`.
- NEW pure `core/util/GiftGrantLogic`: `shouldSnapshot` (only a NEW
  timed grant snapshots; a second timed grant never overwrites the
  snapshot with the gift itself), `shouldClearSnapshot` (permanent
  grant or revoke clears), `expiryAction` → RESTORE/NONE,
  `badgeGiftExpired`/`frameGiftExpired`, and `giftMessageText`
  composing the recipient notification from the actual grant contents
  (badge label, frame name, human duration or «بشكل دائم», admin note).
- Doc contract (recipient's user doc): markers `giftBadgeActive` /
  `giftFrameActive`; snapshots `preGiftIsVerified`,
  `preGiftVerificationType`, `preGiftVerificationGlowColor`,
  `preGiftVerificationGlowEnabled`, `preGiftVerificationGlowIntensity`,
  `preGiftVerificationExpiresAt`, `preGiftFrameId`,
  `preGiftFrameExpiresAt`. `WesalUser` carries all of them.
- Read side: `toWesalUser` resolves EFFECTIVE badge/frame values from
  the snapshot when a gift is expired (every reader reverts instantly;
  the snapshot's own expiry is honoured too). Write-back:
  `UserRepository.revertExpiredGiftGrants(uid)` (own doc only,
  diff-only) restores the stored fields + clears markers; called from
  `MainViewModel.recheckRegistryInBackground` next to the phone heal.
- Notify: after a successful badge/frame grant the admin VM sends ONE
  chat message to the recipient through the normal path
  (`getOrCreateDirectChat` + `sendTextMessage`, fire-and-forget — a
  chat failure never marks the grant failed). NOTE: for a recipient
  the admin never chatted with, this follows the standard
  message-request path (no admin bypass exists in the model; none was
  faked). Frame display name via the frame library/catalog titleAr.
- Permanent-grant path unchanged. Tests cover snapshot/restore
  decisions (had-before → restore; none-before → clear; not-expired →
  untouched) and message composition.

## Addendum 7 — APK size (owner, 18:06)

### Analysis of the published r11 APK (86,239,430 bytes)
- dex: 20 files, 31.96MB compressed (95.75MB stored — the CI ships a
  DEBUG build, no minify).
- Native libs: arm64-v8a ONLY, 31.60MB stored UNCOMPRESSED —
  `libxeno_native.so` 21.60MB (ML Kit native; USED by the
  cutout/segmentation features, must stay) +
  `libjingle_peerconnection_so.so` 9.95MB (WebRTC).
- res: 20.94MB (486 PNGs = 15.74MB across all res incl. libraries;
  the 63 frame artwork PNGs in drawable-nodpi dominate the app's own
  share). resources.arsc 1.16MB; assets 0.25MB.
- Exact-duplicate frame pairs exist (admin_14=admin_34,
  cust_04=cust_15, cust_07=cust_14, cust_12=cust_13) but they are
  separate catalog entries — left as separate resources.

### Signing continuity (HARD constraint — verified)
- The shipped debug APK is signed by the COMMITTED
  `app/wesal-debug.keystore` (build.gradle.kts debug signingConfig:
  alias "androiddebugkey"); continuity is structural as long as the
  signing configs/keystore are untouched — they are. Post-CI
  verification: both APKs' certificate fingerprints are extracted with
  openssl (pkcs7) and compared; values recorded in the final summary
  below (post-CI addendum to this section).

### Changes made
1. `packaging { jniLibs { useLegacyPackaging = true } }` in
   app/build.gradle.kts → the native libs deflate inside the APK
   (extracted at install). Expected saving ≈14MB. `git diff` verified
   to contain ONLY this block.
2. All 63 `wesal_frame_*.png` converted to LOSSLESS WebP with
   identical basenames (R.drawable resolution is extension-agnostic):
   14.86MB → 10.78MB (−4.08MB). Verified per file: alpha channel
   byte-identical everywhere AND RGB byte-identical wherever
   alpha > 0; differences exist ONLY in fully-transparent pixels' RGB
   (never rendered — Android composites premultiplied).
   drawable-nodpi now holds 113 WebP + 1 PNG (a non-frame file,
   untouched); the 50 pre-existing WebPs were distinct basenames
   (50 + 63 = 113, no collisions).
- NOT taken: a minified build. The release build type exists
  (minify + shrinkResources) but CI ships debug; R8 could cut ~20MB
  of dex yet risks runtime reflection regressions (Firestore /
  WebRTC / Gson) with zero device verification available, violating
  the owner's no-new-errors rule. Documented as the not-taken route;
  signing would be unaffected either way.
- One universal file remains; no feature/asset dropped (all 49 tiered
  frames + every other frame stay functional).
- AFTER numbers (post-CI, final commit 73caafb, run 46035882515):
  the new APK is **61,818,157 bytes** vs r11's **86,239,430** —
  **−24,421,273 bytes (−28.3%)**, one universal file. Signing
  continuity VERIFIED by extracting the APK Signature Scheme v2
  signer certificate from both APKs (neither carries JAR signature
  files; the CI keytool step prints nothing for v2-only APKs):
  r11 signer cert SHA-256 =
  `d59680f8722aae9bc3c744a5f5b4a95761e008c00205f7eaba794bd8d927dc0d`;
  r12 signer cert SHA-256 = the IDENTICAL value. Existing installs
  update in place.

## Addendum 8 — Global search by numeric ID broken (owner, 18:07)

### PROVEN mechanism
- Valid numeric IDs span 10000..1000000 (`WesalIdUtils`), but
  `searchUsers` gated its numeric branch on `isSpecSearchNumericId`
  (spec §4.5 range 10000..**100000**) → Saad's 789671 never planned a
  numeric lookup, fell through to name search, and returned «لم يتم
  العثور على حساب مطابق». The admin search plans with the full range
  → found him instantly. His numericId is stored as a STRING (live
  backend check 18:12), so the type-mismatch hypothesis was NOT his
  cause; dual-representation querying was still added as insurance.

### Fix
- NEW pure `core/util/UserSearchLogic.planNumericIdQuery(raw)` —
  delegates to `WesalIdUtils.extractNumericIdQuery` (normalizes
  Arabic-Indic digits, strips #/@/"ID:" prefixes, full-range valid
  IDs only, exact-only: partial IDs plan null). `searchUsers` plans
  through it and queries BOTH representations (`whereEqualTo` String
  and Long), unioning results.
- Registration stamping audited: numericId is always written as a
  String (`ensureNumericIdAssigned` + index writes); `nameSearchKey`
  writers exist (self-backfill, profile write,
  `backfillNameSearchKeys`); publicId normalized lowercase.
- Model hardening (shared with addendum 6): `toWesalUser` reads
  numericId representation-tolerantly (getString ?: getLong).
- Residual note: `findExactUserByNumericIdInternal`'s doc recheck
  still uses getString only — the model-level tolerant read covers
  display; left as-is.
- Tests: 789671 plans; "#789671" / "ID: 789671" / Arabic-Indic digits
  normalize; "78967", "saad", "", "1001" → null.

## Addendum 9/9b — WhatsApp OTP handoff is unmissable (owner, 18:09/18:10)

- Audit: the helper `rememberWhatsAppOtpHandoff` was already correct
  (persisted armed flag in SharedPreferences, 10-min TTL surviving
  process death; opens the two-app chooser via
  `WesalShareUtils.openWhatsAppLink`; auto-fires the send exactly once
  on ON_RESUME; direct-send fallback with a visible toast). All THREE
  primary buttons (gate `VerifyPhoneScreen`, `ProfileScreen` «تأكيد
  الرقم», `PhoneLoginScreen`) were already wired to it — 9b's core
  demand (the «إرسال الكود» button ITSELF performs the handoff) was
  the shipped r9/r10 wiring and is preserved. The skippable gaps were:
  step-1 «إعادة إرسال الكود» was a bare direct send; NO persistent
  not-arrived hint on the code-entry state; success copy overclaimed
  («بعتنا كود التحقق» — the send API accepts even when Meta later
  refuses with 131047); no same-number warning.
- NEW shared composables in WesalComponents.kt:
  `WhatsAppOtpSameNumberHint()` — «لازم تبعت «ابدأ» من نفس الرقم اللي
  بتوثّقه — لو واتساب شغال برقم تاني، الكود مش هيوصل.»; and
  `WhatsAppOtpNotArrivedHint(onOpenWhatsApp)` — «لو الكود موصلش على
  واتساب: ابعت كلمة «ابدأ» لرقم وِصال 01013545227 على واتساب الأول،
  وبعدين دوس إعادة إرسال الكود.» + a full-width outlined button «افتح
  واتساب وابعت «ابدأ»» wired to the handoff (on return the code
  re-fires automatically — that IS the resend).
- Placements: gate + phone-login + profile, step 0 (same-number hint
  under the handoff hint) and step 1 (not-arrived hint when the sent
  channel is WhatsApp). Profile support: `ProfilePhoneOtpState`
  gained `sentChannel`, stamped at both send-success sites.
- Honest copy at all 4 «بعتنا» sites: now «تم إرسال كود التحقق على
  {channel} لرقم {masked} — الكود صالح ١٠ دقايق» + (WhatsApp only)
  « — لو الكود موصلش، شوف التعليمات اللي تحت». SMS behaviour
  unchanged. The direct-send `WhatsAppOtpManualFallback` remains the
  small secondary text action.

## Addendum 10/10b/10c/10d — First contact: مراسلة dead, sends fail, duplicates (owner, 18:15–18:17)

### PROVEN mechanisms (code + live repo rules, stated before the fix)
1. **The button**: `ChatRepositoryImpl.getOrCreateDirectChat` hard-
   threw `require(isAccepted)` for any fresh pair without an ACCEPTED
   contact request (unless support target or the EMAIL-based
   super-admin check passed). The profile VM surfaces that failure
   only via a status message → the tap looked dead.
2. **The rules wall**: the LIVE `firestore.rules` chats CREATE arm
   allowed a normal 1:1 create ONLY when `areContactsAccepted(...)`
   (a contact_requests doc with status ACCEPTED in either id order),
   or the official-chat shape, or isAdminOrMod(), or group/support.
   No client could create a PENDING request chat — the WhatsApp-style
   flow (open → send → recipient sees a request) was impossible.
3. **Creator-only conversation (10d)**: the chats-list query
   (`whereArrayContains("participantIds", uid)`), the deterministic
   id (`dm_<sorted uid>_<sorted uid>`, computed identically by both
   sides — the ONLY two dm writers are getOrCreateDirectChat and
   openSupportChatByNumericId, both stamping real Firebase uids from
   doc-derived peer ids; every caller passes a doc uid), the read rule
   and the written doc shape all agree. So a SERVER-CONFIRMED chat is
   necessarily visible to both sides. The owner's creator-only thread
   (row + «اي» at a single ✓, recipient's list completely empty, and
   the mirror-image failure from Saad's side) is therefore a thread
   that never existed server-side: a create the server denied (client
   gate bypassed by the super-admin email check, rules-side
   contacts/admin checks failing) still renders on the creator's
   device from Firestore's local persistence + the app Room cache
   (the list flow upserts every emission, including locally-pending
   ones, into Room stamped with the owner's uid). The single ✓ is
   the local SENT stamp of a summary that was never acknowledged.
4. **Send into the void (10b)**: `sendTextMessage` had NO existence
   check — for a chat doc that doesn't exist server-side, its batch
   (message set + chat update) is denied (the messages-create rule
   reads the parent chat via isChatParticipant) while the local echo
   + persistent outbox keep the bubble hanging; retries reuse the
   same client id (sound), so the user saw a stuck send, not an
   honest failure.
5. **Duplicates (10c)**: `sendOrEditText` had NO in-flight guard —
   every invocation minted a NEW UUID; the send FAB cleared the input
   but was never disabled while a send was in flight; with a send
   stalled up to the 15s batch timeout (plus the REST probe), a user
   who re-typed and re-sent (or tapped a quick-reply preset) created
   DISTINCT messages that all eventually landed → 3–4 copies on both
   sides. The receiver side is NOT a merge failure: doc id == client
   id by construction, so document-id dedupe IS client-id dedupe, and
   `mergeChatMessages` already unions by id. Duplicates were
   sender-created distinct docs. (The global OutboxSendGuard mutex
   additionally serializes all sends, amplifying delay.)
- Rules that are FINE as-is: messages create (participant + own
  senderId), chats update (participant), chats read (participant),
  contact_requests create/read/update/delete.

### Fix
- NEW pure `core/util/DirectChatRequestLogic.initialState(...)` →
  ACCEPTED (support target / super admin / ACCEPTED request) /
  PENDING (no request yet, or one pending/held) / REJECTED (a
  rejected request is respected — clear Arabic error, never silent).
  JVM-tested.
- `getOrCreateDirectChat`: the hard throw is gone. A fresh pair's
  chat is created WITH `requestStatus="PENDING"`,
  `isMessageRequest=true`, `requestFromUid=myUid` (plus an explicit
  `isOfficialWesalChat=false` stamp the rules arm reads), and the
  matching `contact_requests` PENDING doc is ensured in exactly the
  shape `sendContactRequest` writes (same deterministic sorted id),
  so the recipient's contact-request surfaces light up too. Existing
  chats, ban/block/deleted-peer requires: unchanged. If the create
  is PERMISSION_DENIED (rules arm not yet deployed), it falls back to
  ensuring the contact request and fails with a CLEAR Arabic message
  («تم إرسال طلب تعارف إلى {name} — هتقدر تراسله أول ما يقبل
  الطلب») — honest, never a fake local-only chat.
- **REQUIRES CONSOLE DEPLOY** — narrowly-scoped chats-create arm
  added to `WesalAndroid/firestore.rules` (exact block):
  a create is also allowed when
  `request.resource.data.isMessageRequest == true &&
   request.resource.data.requestStatus == 'PENDING' &&
   request.resource.data.requestFromUid == request.auth.uid &&
   request.resource.data.participantIds.size() == 2 &&
   request.auth.uid in request.resource.data.participantIds &&
   request.resource.data.isGroup == false &&
   request.resource.data.isSupportChat == false &&
   request.resource.data.isOfficialWesalChat == false`.
  Nothing else in the rules was widened for this item. Until the
  parent deploys it, the client fallback above keeps first contact
  honest (contact request + clear message).
- Sender-side state (10b): NEW `ChatRepository.observeChatRequestState`
  streams the RAW doc state (the list preview is viewer-relative by
  design — the requester sees ACCEPTED so his thread stays in his
  main list); `ChatDetailScreen` shows the sender «طلب مراسلة —
  بانتظار قبول الطرف الآخر» (own line, softWrap=false, no buttons)
  via pure `DirectChatRequestLogic.senderPendingLabelVisible`. The
  recipient keeps the existing قبول/تعليق/رفض banner, and the
  recipient-side requests inbox split (ChatsListViewModel/Screen)
  already routes pending chats to طلبات المراسلة.
- Existence guard (10b/10d): `sendTextMessage` and
  `sendLocationMessage` now `require(chatSnap.exists())` with an
  honest Arabic message, so a phantom/legacy local-only chat fails
  as FAILED instead of hanging at SENDING.
- Duplicates (10c): NEW pure `SendInFlightGuard` — `sendOrEditText`
  ignores a submission whose identical (text + reply target) echo is
  still SENDING within a 20s window (the echo on screen IS the
  feedback). Edits are exempt; FAILED retries keep reusing the same
  client id (the r6 idempotent pattern, re-verified: doc id ==
  clientMessageId on both the SDK and REST commit paths).
- Sibling entry points (addendum 10): profile مراسلة, contacts-row
  message icon (`ContactsViewModel.startChatWith`), new-chat
  exact-ID path, InviteLanding, Stories, Admin and the chats-list
  request-reply path ALL funnel through `getOrCreateDirectChat` —
  the single fix covers them. Contacts-row call/video buttons go
  through `CallRepositoryImpl.initiateCall`, which writes its own
  call doc and does not depend on a chat doc — audited, unaffected.
- Tests: DirectChatRequestLogic (birth states + sender label) and
  SendInFlightGuard (duplicate inside window; distinct text/reply/
  status/stale echo allowed) in `R12AddendaLogicTest`.

## Addendum 11 — Automatic welcome gift for every new registrant (owner, 18:20)

- Trigger: `MainViewModel.recheckRegistryInBackground` (the throttled
  app-start / own-doc tick that already runs the phone heal and the
  gift revert) calls `UserRepository.grantWelcomeGiftIfEligible(uid)`
  AFTER the revert, so an expired gift frees the slot first. The
  repository re-reads the doc fresh; eligibility = completed profile
  (displayName + publicId + numericId) AND a complete verified-phone
  mirror (`PhoneOtpLogic.isCompleteVerificationMirror`) AND
  `welcomeGiftGrantedAt == 0`.
- Grant: frame `anim_04` (tier-2 «متوسط · حلقة ذهبية ملكية», renders
  for everyone) for exactly 1 hour (3,600,000 ms), through the
  addendum-6 slot verbatim — snapshot current frameId/frameExpiresAt
  into `preGiftFrameId`/`preGiftFrameExpiresAt`, set
  `giftFrameActive=true`, stamp `welcomeGiftGrantedAt` in the SAME
  write. Expiry needs no new machinery: the read-side revert in
  toWesalUser + `revertExpiredGiftGrants` restore the snapshot when
  the hour passes.
- Decision (pure, tested): `WelcomeGiftLogic.decide` → GRANT /
  MARK_ONLY / SKIP. Interplay rule (documented + tested): the welcome
  gift and an admin gift SHARE the single addendum-6 slot. If an
  admin gift is active at first entry, the welcome grant does NOT
  stomp its snapshot — it stamps `welcomeGiftGrantedAt` only
  (MARK_ONLY, no announcement) and never fires again. If the welcome
  gift is active and an admin grants later,
  `GiftGrantLogic.shouldSnapshot` already refuses to overwrite the
  active snapshot, so at the admin grant's expiry the user returns
  to his true pre-gift frame.
- Announce: MainViewModel emits `welcomeGiftEvent` ONLY when a gift
  was actually granted; MainActivity shows an unmissable dialog
  (owner's text: «أهلاً بيك في وِصال 🎉 تم توثيق حسابك، وأضفنا لك
  إطار هدية لتسجيلك معانا — هيفضل معاك لمدة ساعة.» + the granted
  frame's name) AND posts a persistent notification on
  `Constants.CHANNEL_SYSTEM`. NO official-account chat message is
  forged (per the addendum); the addendum-4 official-chat welcome is
  a persisted system intro in the support chat, a different surface,
  so the gift line is NOT appended there — dialog + notification are
  the announcement, as the addendum allows.
- **REQUIRES CONSOLE DEPLOY** (same surgical trip as addendum 10):
  the live users-update rules only let an owner change frameId to
  ''/a granted frame/the current frame/'all_customers'/the configured
  global default, and `grantedFrameIds` is admin-only — so the
  self-grant needs its own narrow arm, added to
  `WesalAndroid/firestore.rules` inside the frame self-pick
  carve-out: the write is allowed when the doc's
  `welcomeGiftGrantedAt` is unset/0, the new value is > 0, the new
  frameId is exactly 'anim_04', `giftFrameActive` becomes true, and
  the write touches ONLY the six gift keys (frameId, frameExpiresAt,
  preGiftFrameId, preGiftFrameExpiresAt, giftFrameActive,
  welcomeGiftGrantedAt). Until deployed, the grant write is denied,
  the stamp stays unset (the client does NOT mark on failure), and
  the grant simply retries on a later entry — nothing breaks.
  The MARK_ONLY stamp-only write and the expiry revert writes are
  allowed by the pre-existing arms (no frameId change / clearing).

## Addendum 12 — Send dies on a raw English timeout error (owner, 18:39, RELEASE BLOCKER)

### PROVEN timeout source (stated before the fix)
- `ChatRepositoryImpl.kt:62` — `private const val SEND_WRITE_TIMEOUT_MS
  = 15_000L`, applied via `withTimeoutOrNull(...)` around the Firestore
  SDK batch commit in `sendTextMessage` (and identically in
  `sendLocationMessage`). On the owner's ~1 KB/s connection the commit
  rarely ACKs inside 15s; the old code then crawled through an HTTP
  REST fallback (`FirestoreRest.documentExists` probe ×2 +
  `commitTextMessage`) that failed on the same link, and its
  `check(httpCode in 200..299)` threw a message BUILT FROM RAW
  EXCEPTION TEXT: «تعذر إرسال الرسالة (SDK timeout, REST fallback
  code=…) — REST: {e.message} — الخطأ الأصلي: {e.message}».
  `ChatDetailViewModel` then rendered `err.localizedMessage` as the
  toast — the owner's white dialog with "timeout" and "15000" in it.
- The durable truth was already written in the r6 comment in the same
  function: `withTimeoutOrNull` CANNOT cancel the SDK batch — with
  persistence on, the write stays in the SDK's mutation queue and
  commits asynchronously. The send was never actually lost; only the
  UI's verdict was wrong.

### Fix
- The 15s constant is now an ACK WINDOW, not a deadline (renamed
  semantics, same value). Both send paths (text + location) now:
  ACK inside the window → committed; the commit THREW (a real
  rejection, e.g. PERMISSION_DENIED) → rethrown as a permanent
  failure; window elapsed with no error → throw the new
  `MessageQueuedException` (core/util/SendFailureCopy.kt) meaning
  "queued in the SDK's persistent queue — still sending".
- The REST fallback is REMOVED from both send paths. Idempotency
  never needed it (the message doc id IS the client id on the SDK
  path); on links where the SDK stalls, HTTP stalls identically, and
  its failure was the raw-error dialog. (`FirestoreRest` itself stays
  — NetProbe still uses its probe.)
- VM behaviour (ChatDetailViewModel send + retry + location):
  QUEUED → the optimistic echo STAYS in SENDING (clock/pending), the
  persistent outbox entry STAYS (same client id — it backstops a
  queue entry the server later rejects, and replays are idempotent),
  and the only toast is the mapped Arabic queued copy «تعذر إرسال
  الرسالة — سيتم إرسالها تلقائياً عند تحسن الاتصال». PERMANENT →
  echo marked FAILED (tap-to-retry exists) + mapped Arabic copy.
  When the queued write lands, the snapshot delivers the server copy
  and `mergeChatMessages` dedupes by id — exactly one copy, ever.
- NO RAW ERROR TEXT sweep (the item-3 rule extended to chat): every
  `localizedMessage`/`Throwable.message` rendering in
  ChatDetailViewModel (send, retry, edit, media ×2, location send +
  forward, delete ×3, wallpaper, file open/save ×3, timer, request
  decision, block, report), ChatsListViewModel (request
  accept/hold/reject incl. three BARE `it.localizedMessage` assignments
  with no fallback at all, report, pin, mute, block, archive, delete,
  accept-and-open), ChatDetailScreen (video save), GroupsScreen
  (group send) and StoryRepositoryImpl (story publish ×2) was
  replaced with its fixed Arabic (or existing bilingual) fallback.
  Verified: `grep localizedMessage` over `chat/` now returns ZERO.
  Left as-is deliberately: AuthRepositoryImpl's auth error-mapping
  helpers (auth surface, not messaging; several Firebase auth texts
  there are intentionally user-facing and were mapped in earlier
  rounds) — listed here for completeness.
- Tests: SendFailureCopy mapping (queued → queued copy; a raw
  RuntimeException carrying "timeout: 15000ms…" maps to the fixed
  Arabic copy and provably contains neither "timeout" nor "15000").

## CI note

- FINAL round state: commit **73caafb** (addendum 12), Actions run
  **46035882515**, conclusion **SUCCESS** (verified with a direct
  `gh run view --json`), run NUMBER **197** → this build's
  **versionCode = 297**. Full unit-test suite green (210+ tests).
  Earlier r12 runs: d0a978e → 46028852158 FAILED compile (fixed in
  04965ed); 04965ed → 46029747972 SUCCESS; 5ad815c → 46034215831
  FAILED 4 tests (fixed in 818b2c0); 818b2c0 → 46035160509 SUCCESS.
- `system_config/app_update` for this build (parent sets at publish):
  `latestVersionCode` = 297 (field names in the Addendum 5B section).

## CI note (history)

- The first r12 commit (d0a978e) FAILED CI compile: the sibling fix
  in AuthRepositoryImpl left `uploadedPhotoUrl.isNotBlank()` on a
  nullable receiver (the old direct assignment had smart-cast it).
  Fixed openly in this addendum commit
  (`?.takeIf { it.isNotBlank() }?.let { ... }`); no behaviour change.
- The addenda commit (5ad815c) PASSED compile but FAILED 4 of 210
  unit tests (run 46034215831), fixed openly in the follow-up commit:
  (1) my addendum-8 test wrongly treated "78967" as a partial ID —
  it is a complete valid ID (the range starts at 10000); the test
  now uses "7896" as the partial case and asserts "78967" plans.
  (2–4) Three pre-existing `FramedCutoutLayoutTest` tests asserted
  the EXACT r11 height (1.22×D) and the exact bottom-anchor point
  for narrow figures — the geometry addendum 5 deliberately
  superseded (the owner's rejected 0.81×D-wide render is precisely
  the nonSquare case). They now assert the new contract (width
  filled to 1.02×D where the boost reaches it, head pinned at the
  0.03 clearance, bottom reaching AT LEAST the overflow point),
  and the shared helper's bottom equality was relaxed to the true
  invariant (never LESS than the overflow point — the void it
  exists to forbid). All other invariants (head inside, width cap,
  centring, aspect, strip sliver) are unchanged and still asserted.

## Remaining SUSPICION / owner-side (unchanged)

- Call MEDIA (ICE/TURN) untouched; TURN credential validity remains
  the owner-side suspicion if media ever fails after a proven ring.
- **REQUIRES CONSOLE DEPLOY (parent, surgical, r11 pattern)** — two
  narrowly-scoped arms added to `WesalAndroid/firestore.rules` this
  round: (1) the chats-create PENDING message-request arm (addendum
  10, exact block above); (2) the users-update welcome-gift arm
  (addendum 11). Official stories needed NO rules change. Until (1)
  is live, first contact falls back to a contact request + a clear
  Arabic message; until (2) is live, the welcome grant retries
  silently on later entries. Nothing else in the rules changed; the
  `groupMemberAdditionsAllowed` hardening remains NOT deployed, as
  required.
- On-device confirmation still belongs to the owner: submit a
  verification request (must land in the admin panel), place a video
  call (ring must loop on both sides), flip the camera
  front→rear→front repeatedly (must never freeze), as an admin
  publish an official TEXT story from Settings and confirm it tops
  the Status tab on the other account, message a brand-new user from
  his profile (must land in the chat as a pending request the
  recipient can accept; no duplicates on rapid re-sends), and
  register a fresh account (welcome dialog + gift frame for one
  hour, then auto-revert).
