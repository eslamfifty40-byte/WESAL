# WESAL — Round 2 Fix Log: Frames / Profile / Propagation / Animation

Date: 2026-11-27. Scope: implementation of the ROUND2_FRAMES.md fix plan + spec-6 §5/§6.4
rows + owner P0 (picker speed) + owner's definitive framed-avatar clarification.
Static correctness only — no Gradle in this VM; CI build is the compile gate.
Firebase project, package name, IDs and stored user data are untouched (zero data
migration: every change below works by re-pointing resolution, not by rewriting docs,
except the admin-triggered global batch in task 2 which keeps its previous semantics).

Files changed:
- `core/util/WesalFrameCatalog.kt`
- `core/util/WesalFrameLibrary.kt`
- `presentation/components/WesalComponents.kt` (WesalAvatar)
- `data/repository/UserRepositoryImpl.kt` (updateGlobalAppearance + setGlobalCustomerDefaults ONLY)
- `profile/ProfileScreen.kt`, `profile/UserProfileDetailScreen.kt`
- `chat/ChatsListScreen.kt` (official-chat frame line + one import ONLY)
- `WesalApplication.kt` (Coil decoder registration ONLY)
- `app/build.gradle.kts` (coil-gif dependency ONLY)
- `admin/AdminVerificationScreen.kt` (OFFICIAL tab, glow sliders, master animation toggle, picker thumbnails)

---

## Task 1 — BASIC customer default frame, distinct from ADMIN

- `WesalFrameCatalog.defaultCustomerFrame` (id `all_customers`) re-pointed from the royal
  ADMIN artwork to the existing basic customer frame **cust_01**
  (`R.drawable.wesal_frame_cust_01`, gold accent 0xFFFFD54F, generic aperture 0.50/0.62 —
  the same spec cust_01 already had).
- Zero-write migration as planned: every stored `frameId = "all_customers"` now renders
  the basic ring immediately; no user doc was touched.
- The royal frame stays exclusively the ADMIN frame (`wesal_admin_golden`, 1536 asset
  still bundled and still resolved for numeric IDs 10001/10002 via the existing
  `toWesalUser` override).

## Task 2 — Global defaults actually propagate (UserRepositoryImpl)

- `setGlobalCustomerDefaults` rewritten:
  - **Pagination**: the old `.limit(500)` read is gone; the users collection is paged
    with `limit(400)` + `startAfter(lastDoc)` until exhausted. Batch chunks of 380,
    empty batches are not committed.
  - **Tracking-corruption fix (intra-function)**: the config doc is now written **after**
    the user batch. Previously a mid-batch failure left the stored default pointing at
    the new frame, so users on the older default never matched `prevFrameId` again.
  - **Semantics preserved/extended**: a user is patched iff their frame is blank, equals
    the previous default, or equals `all_customers`; icons iff blank or equal to the
    previous global icon. Individually granted frames/icons are never stomped. New:
    when the admin *clears* the global icon in enabled mode, users still wearing the
    previous global icon are cleared too (was previously only handled in disable mode).
  - Protected admin accounts (10001/10002) are still skipped by the batch.
- `updateGlobalAppearance` no longer writes `globalCustomerFrameEnabled`,
  `defaultFrameId`, `defaultCustomerFrameId`, `defaultCustomerIconId`,
  `defaultCustomerIconUrl` at all (SetOptions.merge leaves the stored values untouched).
  This kills BUG P3: the theme section — including its "reset" button, which builds a
  factory-default `GlobalAppearanceConfig` — can no longer silently change the stored
  frame/icon defaults without a batch and corrupt the prev-default tracking.
- NOT in my file scope (flagged for the parent): BUG P2 — `AuthRepositoryImpl` still
  reads the toggle from the never-written `system_config/admin_settings` doc and stamps
  the literal `all_customers` id at registration/profile completion. After task 1 that
  stamp now yields the BASIC frame (the owner's headline complaint is fixed), but the
  auth-side reader should still be unified with `global_appearance` by whoever owns
  AuthRepositoryImpl.

## Task 3 — Cutout photo inside frames (owner's screenshot bug)

In `WesalAvatar` (WesalComponents.kt):
- The **×1.07 aperture inflation is removed** (`WesalComponents` old :175-179):
  `effectiveAperture = activeFrame.apertureDiameterFraction` verbatim (royal: 0.496 @
  centreY 0.396, as measured in ROUND2_FRAMES §0).
- **Cutout branch disabled inside frames**: `effectiveCutout = detectedCutout &&
  activeFrame == null`. Inside a frame the photo is forced through the normal opaque
  `ContentScale.Crop` + `Alignment.TopCenter` fill; the old 1.22× shrink layer is
  deleted, and the 0.04-alpha backdrop stop no longer applies to framed avatars.
  Unframed cutout rendering is byte-for-byte the old behaviour.
- See the owner's-clarification section below for the final backdrop + pop-out form.

## Task 4 — Avatar performance

- Every Coil request in `WesalAvatar` now carries an **explicit `.size()`** in pixels,
  derived from the composable's own dp size via LocalDensity: photo = inner aperture px,
  frame overlay = container px, nameplate icon = icon px, pop-out draws = (innerPx ×
  innerPx+stripPx). Small list avatars therefore decode a downscaled bitmap of the
  1536×1536 royal artwork instead of the full source.
- The frame overlay's built-in path no longer uses `painterResource` (full decode);
  it goes through Coil `AsyncImage` with `.data(frame.resId).size(containerPx)`.
- `allowHardware(false)` is no longer forced for static framed avatars — only for
  *animated* framed ones (rare, admin-side) where the corner-alpha cutout probe reads
  pixels. The probe itself is now fail-safe: `getPixel` is wrapped in `runCatching`
  (it throws on hardware bitmaps), and a failed probe neither crashes nor poisons the
  cutout cache (previously an unreadable bitmap was cached as "not a cutout").

## Task 5 — Profile layout (§5.1)

- `ProfileScreen.kt` and `UserProfileDetailScreen.kt`: below-cover spacer
  **64dp → 160dp**, header avatar **136dp → 118dp** (framed footprint ≈163dp), so the
  framed avatar overlaps only ~the bottom edge of the 16:9 cover and the cover photo
  stays clearly visible above it.
- NOT done here (outside my assigned files): the Settings account-card scrim
  (0.42→0.96 alpha) lives in `settings/SettingsScreen.kt:564`, which is not in my
  file list (and is being modified in parallel by another agent). Flagged for the
  parent to route.

## Task 6 — Animation control

- `WesalFrameLibrary.resolve(ADMIN_FRAME_ID)` now resolves through the **normal
  library-override path**: builtin defaults are the royal 1536 asset, aperture
  0.396/0.496, glow 0xFFFF3B1F, animated=true/PULSE_GLOW — but a
  `frame_library/wesal_admin_golden` doc overrides image, `animated`, `animationStyle`
  and glow exactly like any other frame. The hardcoded `animated = true` is gone, so
  the admin CAN turn the royal frame's animation off.
- The crest is now listed in `pickerItems("ADMIN")` (first item), so the existing
  AdminFrameAndNeonDialog item menu (animation on/off, glow, replace image…) can
  actually target it. `setAnimated`/`setGlow` tag its override doc as ADMIN/FRAME.
- **GIF frames animate**: `io.coil-kt:coil-gif:2.7.0` added (matches the project's
  Coil 2.7.0) and `WesalApplication.newImageLoader()` registers
  `ImageDecoderDecoder.Factory()` (API 28+) / `GifDecoder.Factory()` (below 28).
- **Master switch**: `framesAnimationEnabled` (default true) stored in
  `system_config/global_appearance`. `WesalFrameLibrary` keeps a Compose-state copy
  in sync via a snapshot listener started with the library listener, exposes
  `setFramesAnimationEnabled()` (merge write — never touches other config keys), and
  `WesalAvatar` gates ALL Compose-driven frame animation on it
  (`isAnimatedFrame = frame.animated && framesAnimationEnabled`), including
  FrameLayer's pulse/shimmer and both FanAuraSpinner layers. The toggle UI sits in
  the admin panel directly under the global-frame banner card
  (AdminVerificationAndAppearanceSection).
- Known limit: an uploaded GIF frame *file* animates at the drawable level once the
  decoder is registered; the master switch gates all Compose-driven animation
  (built-in/royal/admin frames) but does not freeze a GIF file's intrinsic animation
  (no first-frame decode path was added).

## Task 7 — Glow controls (§5.8)

- `glowIntensity` (0..1) and `glowSpeed` (0.5..2) added end-to-end:
  `FrameDoc` (+ `hasGlowIntensityOverride`/`hasGlowSpeedOverride`, parsed from the
  library listener), `ResolvedFrame`, `FramePickerItem` (all picker construction
  sites), and `WesalFrameLibrary.setGlow(id, intensity, speed)` (merge write with the
  same builtin/existing-doc/ADMIN tagging as `setAnimated`).
- Admin UI: two sliders + save button in AdminFrameAndNeonDialog's item menu
  (frames only, not icons), state keyed by item id.
- Consumption in `WesalAvatar`: PULSE_GLOW/SHIMMER/ROTATE durations are divided by
  `glowSpeed` (1500/1300/2800 ms bases), the glow-halo alpha and the FanAuraSpinner
  glow arcs are multiplied by `glowIntensity`. Defaults (1.0 / 1.0) preserve the
  previous look exactly.

## Task 8 — User frame picker (§5.6, admin-grant model)

- `ProfileScreen` gains an **"إطاري / My Frame"** row (with active/none state) opening
  a picker dialog that lists ONLY: the user's current granted frame (with a live
  framed-avatar preview + title from library doc/catalog) and **"بدون إطار" (No
  frame)**. The library is never opened to users.
- Selection calls the new `ProfileViewModel.applyMyFrame()` → the existing repository
  path `UserRepository.setAccountFrame(uid, frameId, 0L, "دائم")`.
- Data reality (accepted by the task): the user doc carries no granted-frame list, so
  the picker shows current + none. 
- Honest limit: `setAccountFrame` requires admin permissions in the repository, and
  `firestore.rules` lists `frameId` among the keys a non-admin owner may not change —
  so for a *regular* user the apply is currently rejected by that enforcement (the UI
  surfaces the error via uiStatus); for admin accounts it works today. Making granted
  frames self-pickable for regular users needs a rules carve-out + granted-frame
  tracking (`firestore.rules`, `WesalRepositories.kt`, `WesalModels.kt` — outside my
  assigned files). Flagged for the parent.

## Task 9 — §6.4 Copy ID

- `ProfileScreen` edit form's "Copy ID / نسخ المعرف" button now copies the **numeric
  WESAL ID** (`user.numericId`) and toasts `ID: <numeric>`; if the numeric ID is not
  assigned yet it toasts an explanatory message instead of copying the @handle.
  (Copying the @username remains available on the @handle row itself.)

## Task 10 — §5.7 OFFICIAL frames

- Library: `FrameCategory.OFFICIAL` added; `pickerItems("OFFICIAL")` returns
  library-uploaded OFFICIAL frames only (no bundled artwork), uploads from the new
  tab get `off_x_` ids and `category = "OFFICIAL"` docs.
- Admin dialog: new **"الرسمية"** tab (modeTab 5) in AdminFrameAndNeonDialog, wired
  through the same grid/duration/apply flow as CUSTOMER/ADMIN.
- `ChatsListScreen` (official-chat frame line only): the official WESAL chat avatar
  now resolves a frame — `chat.peerFrameId` when present, falling back to
  `WesalFrameLibrary.ADMIN_FRAME_ID` (the official/owner account's frame, since
  ChatRepositoryImpl does not populate peerFrameId for official chats) — instead of
  the forced `frameId = ""`.

---

## Owner's clarification (definitive spec) — opaque separation + head pop-out

Implemented in `WesalAvatar` after the first task-3 pass, superseding its backdrop
choice:

1. **Opaque separation**: the framed backing disc is now a **fully opaque dark radial
   gradient** — centre = the frame glow colour darkened to 30% (for the royal frame:
   deep dark red, echoing the reference artwork's interior), edge = near-black
   `0xFF080708`, every stop alpha 1. Applies to cutout AND normal photos; the cover or
   any background can never show through the aperture. (Unframed avatars keep the old
   translucent gradient.)
2. **Head pop-out** (framed cutouts only — `photoRemovedBg`/probe-detected): the photo
   is rendered in a virtual box of aperture width × (aperture height + strip), where
   strip = 10% of the container height, bottom-aligned with the aperture,
   Crop/TopCenter — i.e. the exact same scale/offset throughout — and shown through
   two clip windows of that single rendering:
   - window 1 (UNDER FrameLayer): a `GenericShape` oval = the aperture circle;
   - window 2 (OVER FrameLayer): a `GenericShape` rect = the strip above the
     aperture's top edge, horizontally bounded to the aperture's width.
   Only the head/shoulders (the cutout's opaque pixels) appear in the strip,
   overlapping the frame's upper ring — the reference look, no rectangular artifacts.
   Normal opaque photos keep the standard filled-circle rendering (no strip).

---

## Owner P0 — picker & image-selection speed

### Picker grids load fast
- Every thumbnail in the admin frame/icon pickers is now a Coil `ImageRequest` with an
  explicit **`.size(192)`** (128 for the 40dp global banner thumb): the global picker
  dialog's frame grid AND icon grid, and AdminFrameAndNeonDialog's grid. The
  `painterResource` full-decode branches in those cells were replaced by sized Coil
  loads (built-in artwork is loaded via `.data(resId)`), so the 1536×1536 royal PNG is
  never full-decoded for a thumbnail.
- No synchronous/blocking reads were added to any UI path: picker items come from the
  existing Compose snapshot state (`WesalFrameLibrary.docs`), so built-in/cached items
  render immediately and library items stream in as the listener delivers them.
- Avatar rendering itself got the same treatment (task 4: explicit sizes everywhere).

### Avatar/cover select → crop → upload path — VERIFIED, no fix needed
- Flow: PickVisualMedia/camera → `CropActivity` (uCrop via AvatarCropHelper) →
  `AvatarPreviewConfirmDialog` → `ProfileViewModel.saveImages` →
  `UserRepositoryImpl.updateProfileImages` (and `updateProfile` for the full form).
- Both repository paths wrap the upload in `withContext(Dispatchers.IO)` and call
  `uploadProfileMediaToStorageOrSmallFallback`, which decodes with
  `decodeArgbBitmap(maxSide)` and re-encodes before upload: **avatar maxSide 512,
  cover maxSide 1080, JPEG quality 84** (PNG/WebP only when the source has alpha, to
  preserve cutouts). Nothing uploads originals and no full-size bitmap is decoded on
  the main thread. Progress: the save button shows a `CircularProgressIndicator`
  while `uiStatus.isSaving`, and controls are disabled during the upload.
- Residual (pre-existing, out of scope): if the Storage upload itself fails, the
  helper falls back to a small base64 data-URL (≤512px) written to the user doc —
  the §5.4 item already tracked elsewhere.

### Icon apply path — VERIFIED for every builtin icon
Path: AdminFrameAndNeonDialog (grid select or item menu "تعيين هذه الأيقونة") →
`onApplyIcon(id, imageUrl)` → `AdminVerificationViewModel.applyIcon` →
`UserRepositoryImpl.setAccountIcon` (permission-checked; writes `iconId`/`iconUrl`
to the user doc) → render via `toWesalUser` → `WesalFrameLibrary.resolveIconUrl` →
`WesalAvatar` icon model.
- All 12 builtin icon ids (`builtin_icon_crown/diamond/fire/star/lightning/heart/
  shield/gem/wing/crescent/phoenix/vip`) resolve: pickerItems emits
  `imageUrl = "builtin_icon:<id>"`, `resolveIconUrl` finds the spec by id and returns
  the same token even with no library doc, and `wesalImageModel` maps the token to
  the bundled drawable. Uploaded library icons resolve via their doc `imageUrl`.
  **No builtin icon id fails.** (After task 2, the same applies to the global icon:
  the batch now reaches every user whose icon is blank or the previous global icon.)
