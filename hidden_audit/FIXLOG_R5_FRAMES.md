# FIXLOG R5 — Animated frames integration + tier expansion + official account

Date: 2026-11-27. Scope: frames only + official-account presence. Phone/auth/notification
code untouched. No commit/push (parent reviews and pushes). No Android SDK in this VM —
all verification is static + JVM unit tests (run in CI).

---

## 1. Audit findings (existing frame system, before changes)

- **Catalogue** = `core/util/WesalFrameCatalog.kt`: `WesalFrameSpec(id, titleAr, titleEn,
  category, resId, overlayOnTop, accentColorHex, apertureCenterYFraction=0.50,
  apertureDiameterFraction=0.62, defaultAnimated=false, defaultAnimationStyle)`;
  categories {DEFAULT_ALL_CUSTOMERS, CUSTOMER, ADMIN, OFFICIAL}; lists customerFrames (22),
  adminFrames (39), builtinIcons (12). Assets in `res/drawable-nodpi/wesal_frame_*.png`.
  The royal crest (`wesal_frame_royal_admin_1536.png`) is NOT in the catalogue;
  `WesalFrameLibrary.ADMIN_FRAME_ID = "wesal_admin_golden"` resolves it specially.
- **Library / admin settings mechanism** = `core/util/WesalFrameLibrary.kt`, Firestore
  collection **`frame_library`**: built-ins can carry an override doc with the SAME id
  (animated on/off + style, glow intensity/speed, hidden, deleted, replacement image);
  custom frames are docs with a Storage `imageUrl`. `docs` is Compose snapshot state
  (reactive). `resolve()` / `pickerItems(category, includeHiddenAndDeleted)` merge
  catalogue + docs. Write paths existed for everything needed: `uploadNewFrame`
  (GIF stored raw + forced animated; other images processed via FrameImageProcessor —
  transparency cleanup + dominant glow — and uploaded to Storage; §5.4: no data-URI
  fallback), `replaceFrameImage`, `setAnimated`, `setGlow`, `setHidden`, `setDeleted`,
  `permanentlyDelete`, `rename`, `restoreOriginalImage`.
- **Master animation switch**: `WesalFrameLibrary.framesAnimationEnabled` (snapshot
  state, default true) ← snapshot listener on
  `system_config/global_appearance.framesAnimationEnabled`; admin write path
  `setFramesAnimationEnabled`; admin UI switch exists in AdminVerificationScreen
  («حركة الإطارات المتحركة»).
- **Rules**: `firestore.rules` — `frame_library/{id}` writable by
  `canManageLibrary`/`canManageFramesAndNeon`; `system_config/{doc}` writable by super
  admin / canCustomizeGlobalTheme / canBroadcastAnnouncements.
  **Conclusion: the existing mechanism covers per-frame toggles, custom-frame uploads
  and live propagation. NO new Firestore collection and NO rules change were needed —
  no blocker.**
- **Renderer** = `WesalAvatar` in `presentation/components/WesalComponents.kt`:
  resolves via `WesalFrameLibrary.resolve(frameId, frameExpiresAt)`; glow disc via
  `FrameGlowDisc.discStops` (all stops alpha 0xFF — cover never shows through);
  cutout photos via alpha-bounds analysis (`AlphaBounds.kt`, `FramedCutoutLayout.kt`,
  `AlphaBoundsTransformation`); aperture is horizontally CENTRED (only centre-Y is
  modelled per frame). Pre-existing animation: scale/alpha pulse + ROTATE_AURA fan for
  avatars ≥ 72dp only.
- **Coil gap found**: `WesalApplication.newImageLoader()` registers GifDecoder /
  ImageDecoderDecoder, and the frame layer loaded artwork through that loader — so an
  intrinsically animated frame file (GIF / animated WebP) animated REGARDLESS of every
  switch. Fixed with a dedicated still loader (below).
- **Admin UI** = `AdminFrameAndNeonDialog` in `admin/AdminVerificationScreen.kt`
  (tabs: 0 Customer, 1 Admin, 2 Icons, 3 Neon, 4 Nameplate, 5 Official): per-item
  manage menu already had setAnimated (styles + off), glow sliders, rename, hide,
  replace image, restore, delete. Gaps found: (a) no ANIMATED tab; (b) the upload flow
  uploaded INSTANTLY with a blank title and no animated/static choice; (c) the global
  defaults picker listed only CUSTOMER + ADMIN frames; (d) thumbnails ignored the
  animation switches.

## 2. Frames integrated — 49 in «إطارات متحركة»

- Assets: `hidden_audit/frames_new/frame_new_01..49.png` (masters, kept in hidden_audit)
  → `app/src/main/res/drawable-nodpi/wesal_frame_new_01..49.webp`.
- **Encoding decision**: WebP quality 90 with alpha (the frame-loading path — Coil
  AsyncImage over drawable resources — tolerates WebP natively; Android supports
  alpha WebP since API 14). 49 frames = **4.67MB** total vs 15.86MB of PNG masters
  (the first 42 PNGs alone were 13.45MB). Lossless WebP only saved ~25%, hence q90.
- anim_01..28: inventory apertures/glow. anim_29..42: measured in expansion #1
  (720-ray radial inner-edge, α≥200, 25th-percentile radius; validated ±0.017 Ø
  against inventory frames). anim_43..49: measured by the same method (values in
  `/tmp/skipped_measurements.json`, same validated scale — cross-checked: B11_07
  reads 0.570 there, exactly the value registered for anim_29).
- Aperture centre-X is not modelled (renderer centres horizontally): 47/49 measured
  centres sit at x≈0.49–0.50; the two 0.446 readings (anim_19/anim_23) were visually
  verified as ornament-pull artefacts — openings are centred.

### Expansion #2 picks (anim_43..49) — all visually inspected, NO baked-in text
| id | source | Ø | cy | glow | tier | look |
|----|--------|-----|-----|------|------|------|
| anim_43 | B08_07 | 0.488 | 0.457 | #fae0a2 | 4 ملكي | jeweled gold/green square, emerald gems |
| anim_44 | B07_07 | 0.480 | 0.453 | #fcd381 | 4 ملكي | gold crown arch + phoenix |
| anim_45 | B05_04 | 0.460 | 0.445 | #fbd382 | 4 ملكي | winged gold ring, crown, lion statues |
| anim_46 | B05_02 | 0.461 | 0.493 | #fae5b7 | 3 فاخر | gold winged wreath |
| anim_47 | B04_03 | 0.445 | 0.496 | #fad296 | 3 فاخر | gold wreath, violet gems, blank ribbon |
| anim_48 | B07_04 | 0.484 | 0.467 | #e0dbfb | 2 متوسط | violet crystal ring (SHIMMER) |
| anim_49 | B07_06 | 0.430 | 0.489 | #fad772 | 3 فاخر | gold/green crescent + castle (thick ring; renderer clamp 0.46 covers the sub-0.44 aperture) |

**Excluded after visual inspection** (baked-in text/rank banners — hard rule):
B10_05 TOP1, B12_06 TOP1, B03_01 TOP 1, B12_07 TOP1, B08_02 "Best friend",
B13_03 TOP2, B13_05 TOP3, B08_05 TOP 2, B11_05 "Sincere friends", B13_02 TOP2,
B08_06 TOP 3, B13_04 TOP2, B10_02 TOP3, B13_01 TOP1, B03_07 "Lucky King",
B04_04 "TOP 1 SUNUCU", B13_07 TOP3, B06_07 (lion frame — Arabic rank banner),
plus B05_03 (children's party art, centre x=0.536 genuinely off-centre) and
B04_01 (Ø 0.418, thin spike ring would be half-covered by the 0.46 photo clamp).
**Count note**: the owner asked for ~50–56; the no-text rule eliminated 18 of the 25
remaining KEEP-pool frames, so the honest maximum from this pool is **49** clean,
measured frames. No banner frame was shipped to pad the count.

### Tiers (owner requirement: simple → luxurious, for customers AND admins)
`WesalFrameSpec` gained `tier: Int = 0` (0 = untiered legacy frames). The animated
list is ordered by tier (sortOrder grouping in every picker) and every Arabic/English
title carries its tier name:
- **Tier 1 «بسيط» (7)**: anim_03, 16, 25, 28, 30, 35, 40 — plain rings & laurels.
- **Tier 2 «متوسط» (12)**: anim_04, 06, 09, 18, 20, 21, 22, 23, 31, 33, 38, 48.
- **Tier 3 «فاخر» (19)**: anim_01, 05, 07, 10, 13, 14, 17, 19, 24, 26, 29, 34, 36, 37,
  41, 42, 46, 47, 49 — wings, phoenix, gems.
- **Tier 4 «ملكي» (11)**: anim_02 (dragons), 08 (crowned ice wings), 11, 12 (crown),
  15, 27 (crowns), 32 (crown), 39, 43, 44, 45 (lions).
**Customer/admin split**: all 49 live in «إطارات متحركة» (grantable to customers under
the existing model); tier-4 frames ADDITIONALLY surface in the ADMIN picker
(`pickerItems("ADMIN")` = adminFrames + tier-4 animated) — same spec, same single
override doc, so managing them from either tab is equivalent.

## 3. Renderer living treatment (SVGA-style)

In `WesalAvatar` (shared component → profile, chats, contacts, everywhere):
- New pure logic `core/util/FrameAnimationPolicy.kt`:
  `effectiveAnimated(frame, master) = frame && master`;
  `motionTier(sizeDp, effective)`: NONE < 52dp, REDUCED 52–96dp, FULL ≥ 96dp.
- **FULL**: glow-disc pulse (disc intensity breathes via animAlpha — disc stops stay
  fully opaque), slow shine sweep around the ring + 7 twinkling four-point sparkles
  (`FrameShineSparkles`, plain Compose Canvas, seeded by frame id, phase from the
  sweep angle), existing scale pulse / ROTATE_AURA fan.
- **REDUCED** (small/mid avatars): glow pulse only — artwork stays a plain static
  image, no sweep/sparkles, no fan.
- **NONE** (< 52dp chat rows, or animation off): no infinite transition is created
  at all. Animations exist only while the avatar is composed → off-screen avatars
  cost nothing (infinite-transition lifecycle).
- **Intrinsic animation guarantee**: `WesalStillImageLoader`
  (`presentation/components/WesalImageModel.kt`) — a Coil ImageLoader built with NO
  GifDecoder/ImageDecoderDecoder, so GIF/animated-WebP decode as their FIRST FRAME
  (own memory/disk caches: 6% / 25MB `image_cache_still`). The frame layer (both URL
  and resId branches) and the admin thumbnails route through it whenever effective
  animation is OFF, and through the normal loader when ON.

## 4. Admin control (owner's requirements)

- **Per-frame animated/static toggle for EVERY frame** (built-ins incl. royal crest
  and admin frames, the 49 new ones, customs): already the library's manage menu in
  `AdminFrameAndNeonDialog` (إيقاف الحركة / PULSE_GLOW / SHIMMER / ROTATE_AURA) →
  `WesalFrameLibrary.setAnimated` → `frame_library/<id>` override doc. This session:
  the dialog gained the **«إطارات متحركة» tab (modeTab 6)** wired through the same
  grid/manage/apply/duration paths, and override docs for ANIMATED frames are now
  tagged `category="ANIMATED"` (new `categoryKeyOf`, applied in all 4 write paths —
  previously they were mistagged CUSTOMER).
- **Master switch**: unchanged mechanism (`system_config/global_appearance` via
  `setFramesAnimationEnabled`, admin UI switch in the admin panel). Effective
  animation = per-frame flag AND master switch, both snapshot state → flips apply
  immediately everywhere, no restart.
- **Add a custom frame**: the dialog's upload button now opens a details dialog —
  name field + animated/static Switch — then `uploadNewFrame(ctx, uri, name,
  category, kind, animated)` (existing Storage upload path; GIFs forced animated;
  aperture = renderer's alpha-analysis with the 0.50/0.62 defaults as fallback).
  The new frame is auto-selected for granting, appears in the library immediately,
  and is grantable like any other frame.
- **Availability surfaces completed**: global-defaults picker now includes ANIMATED
  frames; the Settings subscription/verification-request dialog lists CUSTOMER +
  ANIMATED frames. Profile «إطاري» picker needed no change (it lists granted frames
  via WesalAvatar).
- Admin grid + defaults-picker thumbnails honour the same on/off rule via the
  still loader (a frame whose animation is off previews still in the panel too).

## 5. Official account (expansion: "natural like any other account")

### What the official account actually is (audit)
A composite, not a single object:
1. **Virtual sender** `WESAL_SYSTEM` ("WESAL Messenger") authors the welcome/system
   messages — it has no user doc and never renders an avatar in message bubbles.
2. **The 10001 account** (`Constants.OWNER_ADMIN_NUMERIC_ID`, @wesaladmin) — intended
   as a REAL user doc; the welcome chat's photo was seeded from its `photoUrl`
   (`fetchOwnerAdminAvatarUrl`). ⚠️ **Finding: the round-4 console check found NO
   user doc holding numericId 10001 in the named Firestore DB.** If that is still
   true, every 10001-doc lookup below degrades gracefully to the historical
   behaviour, and the wiring activates automatically the moment the account signs
   in once (its doc is created by the normal skeleton flow). The admin section now
   says exactly this instead of failing silently.
3. **Per-user official chat docs** `chats/wesal_official_<uid>` whose
   `groupAvatarUrl` the §9.6 identity editor rewrites in bulk.
4. **The team channel doc** `channels/wesal_official_team_channel`, whose avatar
   auto-syncs from the 10001 doc's photo (unless editor-set, `avatarSetByOfficialEditor`).

### What already existed (verified, left as-is)
- §9.6 identity editor (admin section 10, «فريق وصال»): pick a photo → Storage →
  `updateOfficialChatIdentity` rewrites the channel avatar + every official chat's
  `groupAvatarUrl`.
- Chats-list official row already wore a frame (royal crest fallback) and the
  account's photo.
- **Channel editing exists** through the normal path: ChannelDetailScreen
  «تعديل بيانات القناة» → `ChannelRepositoryImpl.updateChannel` (title, description,
  public, avatar upload), gated for the official channel to the owner super admin.
  No parallel system was built. (Channels as a whole have no frame system — no
  channel wears a frame; the channel header shows the channel avatar, which is the
  official photo per the sync above.)
- The per-user verify dialog and frame/neon dialog already operate on ANY
  WesalUser — including 10001 — from section 9.

### Gaps found and filled this session
1. **`toWesalUser` forced the royal crest onto BOTH admin accounts**, discarding any
   stored `frameId` — so a frame granted to 10001 could never show anywhere.
   → 10001 is now natural: its stored frame (with normal expiry rules) is honoured,
   and the crest is only the DEFAULT when no live frame is set/expired, so the
   official presence never renders unframed. 10002 keeps the historical
   always-crest rule (not part of this request).
2. **Official surfaces ignored the account**: `mapChatPreview` hardcoded
   verified/BLUE and never set a frame. → New cached `fetchOwnerAdminIdentity()`
   (photo, live frame + expiry, verification state + type, 60s cache) feeds the
   official branch: photo fallback, `peerFrameId/peerFrameExpiresAt`,
   `peerVerified/peerVerificationType` all derive from the 10001 doc (missing doc →
   historical defaults).
3. **Welcome conversation header wore NO frame** (chats list did). →
   ChatDetailScreen header: official chats use
   `peerFrameId.ifBlank { ADMIN_FRAME_ID }`, and the badge now follows the account
   (was hardcoded BLUE + forced verified). Same fix applied to both badge sites in
   ChatsListScreen (row + long-press menu): badge/type now come from the account
   via the preview fields.
4. **§9.6 photo never reached the account's profile page** (it wrote chats +
   channel only). → `updateOfficialChatIdentity` now also merge-writes `photoUrl`
   onto the 10001 user doc (best-effort step 3: steps 1–2 landing is not rolled
   back if the doc doesn't exist).
5. **Channel-edit avatar could be overwritten by the owner-photo auto-sync.** →
   `updateChannel` now stamps `avatarSetByOfficialEditor = true` when the official
   channel's avatar is set through the normal edit dialog (same stickiness as §9.6).
6. **Section 10 («فريق وصال») had no account editing.** → New «الحساب الرسمي» card:
   live WesalAvatar + name/badge preview of the 10001 user exactly as rendered
   everywhere, with buttons opening the SAME parent-hosted dialogs as for any user —
   «التوثيق والشارة» (verify dialog) and «الإطار والنيون ولون الاسم والأيقونة»
   (frame/neon dialog, incl. its ANIMATED + tier-4 ADMIN tabs and nameplate tab).
   Permission-gated like the rest of the section; a clear hint shows when the 10001
   doc isn't loaded/registered yet.
- Deliberate non-change: the official CHAT title's neon stays suppressed in list/
  header (it is a conversation title — "WESAL Messenger" — not the account's name;
  the account's nameplate colour applies on the account's own surfaces: profile,
  contacts, admin preview — all fed by the same user doc).

### Consistency result
Photo (§9.6 editor → chats + channel + 10001 doc; or the account's own photo →
welcome-chat fallback + channel auto-sync), frame (10001 doc → profile/contacts via
`toWesalUser`, welcome chat list + header via `mapChatPreview`, crest default),
badge (10001 doc → all of the above), nameplate/icon/neon (10001 doc → profile and
account surfaces) — one source of truth: the 10001 user doc.

## 6. Tests

New `app/src/test/java/com/wesal/messenger/FrameAnimationPolicyTest.kt` (9 tests):
effectiveAnimated truth table; motionTier boundaries (51.9/52/95.9/96, off ⇒ NONE at
any size); FrameOverrideResolver (null doc, doc without override flags, doc with
flags — animated/style/glowIntensity/glowSpeed); catalogue integrity (49 frames,
tier distribution 7/12/19/11, tier-ordered list, ANIMATED category + defaultAnimated
on all, aperture sanity ranges, unique ids across allFrames, builtinGlow coverage,
findActiveFrame). No existing test was changed or weakened; existing catalogue
invariants (e.g. allFrames.size == builtinGlow.size) still hold.

## 7. Files changed (frames + official only; round-5 phone/notifications files untouched by this task)

- `core/util/WesalFrameCatalog.kt` — ANIMATED category (earlier), tier field,
  49-frame tiered ANIMATED list.
- `core/util/FrameAnimationPolicy.kt` — NEW: effective-animation + tier + override
  resolution (pure).
- `core/util/WesalFrameLibrary.kt` — resolver-based resolve/pickerItems, ANIMATED
  picker, tier-4 in ADMIN picker, `categoryKeyOf` in all write paths, `anim_x_`
  upload prefix.
- `presentation/components/WesalImageModel.kt` — `WesalStillImageLoader`.
- `presentation/components/WesalComponents.kt` — motion tiers, glow-disc pulse,
  `FrameShineSparkles` (shine sweep + sparkles), frame-layer still-loader routing.
- `admin/AdminVerificationScreen.kt` — ANIMATED tab + upload details dialog
  (name + animated choice), defaults picker + ANIMATED, thumbnail still-loaders,
  «فريق وصال» official-account card + dialog wiring.
- `settings/SettingsScreen.kt` — subscription dialog lists ANIMATED frames too.
- `data/repository/UserRepositoryImpl.kt` — toWesalUser 10001 carve-out;
  updateOfficialChatIdentity step 3 (photo → 10001 doc).
- `data/repository/ChatRepositoryImpl.kt` — fetchOwnerAdminIdentity +
  mapChatPreview official branch derives photo/frame/badge from 10001.
- `data/repository/ChannelRepositoryImpl.kt` — updateChannel official-avatar
  stickiness.
- `chat/ChatsListScreen.kt` — official badge follows the account (2 sites).
- `chat/ChatDetailScreen.kt` — welcome-conversation header frame + badge.
- `res/drawable-nodpi/wesal_frame_new_01..49.webp` — NEW assets (4.67MB total).
- `app/src/test/java/com/wesal/messenger/FrameAnimationPolicyTest.kt` — NEW tests.

## 8. Blockers

- **Frames: none.** No new collection, no rules change (existing admin-writable
  docs cover everything).
- **Official account — one flagged dependency**: if no user doc with numericId
  10001 exists in the named DB (per the round-4 console check), the account must
  sign in once so its doc is created; all wiring above then attaches automatically.
  Until then the official presence renders exactly as it does today (§9.6 photo,
  royal crest, BLUE badge).
- Known rendering note: frames with measured Ø < 0.46 (anim_02..anim_08, anim_47,
  anim_49) render their photo disc at the renderer's 0.46 clamp — the photo tucks
  slightly under the ring, as with the pre-existing small-aperture frames.
