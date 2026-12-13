# WESAL — Round 2 Investigation: Frames, Profile Header, Global-Frame Propagation, Animation

Date: 2026-11-27. Scope: READ-ONLY investigation of build `86b4e5b` against the owner's five
complaints after device testing (profile cover hidden by framed avatar; photo inside the royal
frame does not match his reference composite; every customer shows the ADMIN royal frame/icon and
admin-panel global frame/icon changes do not propagate; admin toggles not obeyed; animated ADMIN
frames wanted with an on/off toggle). All findings are code-verified with file:line evidence.
No app code was modified.

Files examined in depth:
- `presentation/components/WesalComponents.kt` (WesalAvatar, lines 102–520)
- `core/util/WesalFrameCatalog.kt`, `core/util/WesalFrameLibrary.kt`
- `profile/ProfileScreen.kt` (header 551–700), `profile/UserProfileDetailScreen.kt` (header 528–625)
- `admin/AdminVerificationScreen.kt` (VM 459–508, global banner/picker 2460–2680, AdminFrameAndNeonDialog 3430+)
- `data/repository/UserRepositoryImpl.kt` (toWesalUser 120–175, observeGlobalAppearance 1596–1629,
  updateGlobalAppearance 1631–1667, global-frame functions 2198–2292)
- `data/repository/AuthRepositoryImpl.kt` (296–308, 415–416, 710–714)
- `WesalApplication.kt` (Coil ImageLoader 56–76), plus a pixel-level measurement of the shipped
  `res/drawable-nodpi/wesal_frame_royal_admin_1536.png`.

---

## 0. Measured ground truth: the royal artwork's actual opening

Pixel scan of the shipped 1536×1536 RGBA asset (alpha < 30 = transparent):

- Horizontal transparent run through the opening: max width **0.495 of width** at y ≈ 0.40
  (x from 0.253 to 0.748), centre X = 0.50.
- Vertical transparent run at centre X: y from **0.148 to ≈0.53** — the opening's lower part is
  NOT transparent: the crest's shield + "ADMIN" ribbon artwork is opaque from y ≈ 0.53 down.
- Conclusion: the artwork's photo circle is a **full circle of diameter ≈ 0.496 centred at
  (0.50, 0.396)** whose bottom segment is *covered by the crest artwork itself*. In the owner's
  reference composite the man's photo is exactly that: a full filled circle, head large at the
  top of the circle, torso continuing down *behind* the shield/ribbon. The photo is never
  supposed to be visible only inside the transparent region — it must be drawn as the full
  0.496-diameter circle and the frame drawn OVER it (`overlayOnTop = true`).

The constants in code are therefore geometrically correct as a pair
(`WesalFrameCatalog.kt` defaultCustomerFrame: `apertureCenterYFraction = 0.396`,
`apertureDiameterFraction = 0.496`; duplicated in `WesalFrameLibrary.resolve()` for
`ADMIN_FRAME_ID`, WesalFrameLibrary.kt:186–206). The rendering defects are elsewhere (see §2).

---

## 1. Complaint (1): framed avatar sits ON the cover; cover barely visible — CONFIRMED

`ProfileScreen.kt:552–700` (own profile) and the identical pattern in
`UserProfileDetailScreen.kt:528–625` (other users' profiles):

- Cover box: `fillMaxWidth().aspectRatio(16f/9f)` (ProfileScreen.kt:562–564). With the screen's
  20 dp horizontal padding (ProfileScreen.kt:548) the content width is ≈ 320 dp on a 360 dp
  phone, so the cover is ≈ **180 dp tall**.
- Under the cover, the Column adds only `Spacer(Modifier.height(64.dp))` (ProfileScreen.kt:661;
  UserProfileDetailScreen.kt:607).
- The avatar Box is `Alignment.BottomCenter` of the outer Box (ProfileScreen.kt:664–672) and
  contains `WesalAvatar(size = 136.dp, …)` (ProfileScreen.kt:673–685).
- But a framed WesalAvatar is NOT 136 dp: `containerSize = size * 1.38f` (WesalComponents.kt:173)
  → the framed avatar occupies **187.7 dp**. Total header height = 180 + 64 = 244 dp; the avatar
  container anchored to the bottom therefore starts at y ≈ 56 dp, i.e. **it overlaps ≈ 124 dp of
  the 180 dp cover (≈ 69 % of the cover's height)**, and the crest artwork is nearly as wide as
  the cover is tall. This is exactly screenshot 1: only a strip of the cover peeks out around the
  crest.
- The 64 dp spacer was evidently sized for an *unframed* 136 dp avatar (overlap ≈ 72 dp). Nobody
  adjusted it for the 1.38× framed container. The Settings header (SettingsScreen.kt:~598,
  avatar 76 dp → 105 dp framed, over a full-bleed cover with a 0.42→0.96 alpha gradient scrim)
  has the same family of problem, milder.

**Fix (concrete):** in both profile headers, make the below-cover spacer account for the framed
container size: spacer = `containerSize − desiredOverlap`. With avatar size 136 dp the framed
container is 187.7 dp; for a deliberate, modest overlap of ~28 dp the spacer should be
≈ **160 dp** instead of 64 dp (equivalently: put the avatar in normal flow *below* the cover with
a negative offset of −28 dp). Also reduce the profile avatar `size` to ~118 dp (framed container
≈ 163 dp) so the crest no longer dominates the header. Apply the same change to
UserProfileDetailScreen.kt (spacer at :607, avatar at :611–622). Owner's wording: "نزّل الصورة
لتحت وخَلّي الخلفية ظاهرة" — avatar mostly below the cover, cover fully visible above it.

---

## 2. Complaint (2): photo inside the royal frame doesn't match the reference — CONFIRMED, two causes

How the photo is drawn today (`WesalComponents.kt`, WesalAvatar):

- Photo box: `innerAvatarSize = containerSize * effectiveAperture` (:180–184), where for the
  royal frame `effectiveAperture = 0.496 * 1.07 = 0.531` (:175–179) — the photo circle is drawn
  **7 % larger than the artwork's real opening**, centred at
  `apertureOffsetY = containerSize * (0.396 − 0.50)` (:185–190). The 1.07 fudge hides the photo's
  edge under the gold ring; it is not the main defect.
- The photo `AsyncImage` uses `ContentScale.Crop` + `Alignment.TopCenter` (:418–419) clipped to
  `CircleShape`. For an ordinary opaque portrait this *does* fill the circle head-at-top — proven
  by the owner's own chat-list screenshot, where other users' photos fill the same frame
  correctly. So the pipeline is right for normal photos.
- **Cause A — cutout (background-removed) photos are honoured inside the frame, and they are
  what the owner himself uses.** If the avatar bitmap has transparent corners (auto-detected at
  :380–398, or `user.photoRemovedBg`), `detectedCutout` becomes true and:
  - the photo is scaled only **1.22×** (:399–403) — the cutout bitmap's own transparent margins
    (a full-body cutout is mostly empty space) still leave the person small in the middle of the
    circle;
  - the circle's backdrop is a *semi-transparent* radial gradient whose outer stop for cutouts is
    `innerBackdropColor.copy(alpha = 0.04f)` (:356–361) — i.e. **whatever is behind the avatar
    shows through the circle**. In the profile header that is the cover photo itself. This is
    precisely screenshot 1: a small cut-out figure floating inside the crest with the cover
    visible behind him inside the frame. The reference composite is an **opaque** photo filling
    the whole circle — the opposite rendering.
- **Cause B — source-photo framing.** Crop+TopCenter fills the box, but if the user's source
  photo is a full-body/long shot, the head is small in the source and stays small. The in-app
  avatar crop (`media/AvatarCropHelper.kt` → `crop/CropActivity`, MODE_CIRCLE_AVATAR) is the
  only place this can be corrected at capture time; nothing in WesalAvatar can invent a
  head-and-shoulders crop. (Secondary; Cause A is the owner's actual screenshot.)

**Fix (concrete), to reproduce the reference look exactly:**
1. When a frame is active, render the photo as an **opaque filled circle**: ignore cutout
   transparency inside framed avatars — i.e. in WesalAvatar, when `activeFrame != null`, do not
   apply the cutout branch at all: force the non-cutout path, draw the photo with
   `ContentScale.Crop`/`TopCenter`, and make the circle backdrop fully opaque
   (`palette.surface` at alpha 1f, or the frame's glow colour solid) so nothing behind the
   avatar (cover/background) can ever show through the opening. Keep cutout rendering only for
   *unframed* avatars.
2. Drop the 1.07 aperture fudge (:175–179): use the measured aperture verbatim
   (diameter 0.496, centreY 0.396 for the royal artwork). The frame is drawn over the photo
   (`FrameLayer`, :451–454, `ContentScale.Fit` at :289/:296 filling the whole container), so a
   photo circle of exactly the aperture size meets the gold ring cleanly, with the torso
   continuing behind the shield — the reference look.
3. For already-uploaded cutout avatars (like the owner's), the stored bitmap's transparent
   margins cap how large the person can render; the durable fix is (a) when a framed avatar's
   source is a cutout, trim transparent borders before display (Coil transformation trimming
   alpha bounds, then Crop), or (b) prompt re-upload through the circle crop. (a) is
   implementable in `wesalImageModel`/a Coil `Transformation` without touching stored data.

---

## 3. Complaints (3)+(4): everyone shows the ADMIN frame; global frame/icon changes don't propagate; toggles not obeyed — CONFIRMED, five distinct bugs

### 3.0 Why every customer wears the royal ADMIN crest today

- `WesalFrameCatalog.defaultCustomerFrame` (WesalFrameCatalog.kt, object starting ~line 340s;
  `DEFAULT_ALL_CUSTOMERS_FRAME_ID = "all_customers"`) **is** the royal lion ADMIN artwork:
  `resId = R.drawable.wesal_frame_royal_admin_1536`, category `DEFAULT_ALL_CUSTOMERS`. It is
  also entry #1 of `customerFrames`, and `WesalFrameLibrary.resolve("wesal_admin_golden")`
  returns the *same* 1536 asset (WesalFrameLibrary.kt:186–206). By the round-1 design there is
  literally one artwork for "admin" and "every customer".
- It is stamped onto accounts automatically:
  - registration: `AuthRepositoryImpl.kt:415–416` → new user doc gets
    `frameId = "all_customers"` whenever the global toggle reads as enabled;
  - profile completion: `AuthRepositoryImpl.kt:710–714` → any user with blank frameId gets
    `frameId = "all_customers"` stamped again.
- Admin accounts proper are forced separately: `UserRepositoryImpl.kt:125–133` (`toWesalUser`)
  overrides `activeFrameId = WesalFrameLibrary.ADMIN_FRAME_ID` for numeric IDs in
  `Constants.ADMIN_NUMERIC_IDS` (10001/10002) regardless of the stored field — correct behaviour,
  and the reason admins keep the crest even if their stored frameId is changed.
- Note the leftover of the original design: `GlobalAppearanceConfig.defaultCustomerFrameId`
  defaults to **`"cust_01"`** (`domain/model/WesalModels.kt:183`) — a plain customer frame was
  the intended basic default before round 1 pointed everything at the royal crest.

### 3.1 The config document and who writes/reads it

- Single config doc: `system_config/global_appearance` (`Constants.COLLECTION_SYSTEM_CONFIG`).
  Fields: `globalCustomerFrameEnabled`, `defaultFrameId` + `defaultCustomerFrameId` (written
  twice, both keys), `defaultCustomerIconId`, `defaultCustomerIconUrl`
  (`UserRepositoryImpl.kt:1631–1667` updateGlobalAppearance; `:2236–2246` setGlobalCustomerDefaults).
- Admin writes: (a) banner Switch → `AdminVerificationViewModel.toggleGlobalCustomerFrame`
  (AdminVerificationScreen.kt:459–476) → `UserRepositoryImpl.setGlobalCustomerFrameEnabled`
  (:2207–2217); (b) banner tap opens the global picker dialog (AdminVerificationScreen.kt:
  2486–2625) whose confirm calls `saveGlobalCustomerDefaults` (VM :478–500) →
  `UserRepositoryImpl.setGlobalCustomerDefaults` (:2219–2292); (c) the theme section's
  `updateGlobalAppearance` (:1631) writes the same fields *without* touching any user doc.
- **Clients never resolve frames/icons from this config at render time.** Every avatar call site
  passes the *user document's own* fields: `frameId = user.frameId` (ProfileScreen.kt:677,
  ChatsListScreen.kt:1196 via `chat.peerFrameId` ← ChatRepositoryImpl.kt:269, ChatDetailScreen
  .kt:383, NewChatContactsScreen.kt:1115, UserProfileDetailScreen.kt:616, SettingsScreen.kt:598,
  admin lists), and `iconUrl = WesalFrameLibrary.resolveIconUrl(user.iconId, user.iconUrl)`
  (UserRepositoryImpl.kt:144–147, 173). `observeGlobalAppearance()` is consumed only by
  MainViewModel→MainActivity for **theme colours** (MainActivity.kt:93, WesalTheme) and by the
  admin screen itself. So the config reaches users **only** through writes to their user docs:
  the admin batch (3.2) and the registration/profile-completion stamping (3.3). Any gap in those
  two paths = the owner's "I changed it and nothing changed".

### 3.2 BUG P1 — the batch rewrite is partial by construction

`setGlobalCustomerDefaults` (UserRepositoryImpl.kt:2249–2285):

- **Only the first 500 users** are even read: `firestore.collection(USERS).limit(500).get()`
  (:2249). Every account beyond 500 is silently never updated.
- A user is rewritten **only if** their current `frameId` is blank, equals the *previous*
  default (`prevFrameId`), or equals `"all_customers"` (:2262). Anyone wearing any other frame
  (a granted customer frame `cust_xx`, a library-uploaded frame, an expired-but-stored id) is
  skipped — in a real user base that is most of the people the owner looks at, so "set frame for
  ALL customers" visibly changes only some.
- Icons are narrower still: patched only if the admin picked a non-blank icon AND the user's
  `iconId` is blank or equals the previous global icon (:2267). Turning the global icon *off*
  only clears users whose icon equals the previous global one (:2275–2278).
- Protected admin accounts are skipped entirely (`Constants.isProtectedAdminNumericId`, :2257)
  — correct for 10001/10002, but it means the owner's own secondary account never changes via
  the batch (his display is forced by §3.0 anyway).
- The disable branch (:2270–2274) only clears users whose frame equals prev/chosen/all_customers
  — a user who received the global frame and later got any other stored value keeps a frame after
  the owner "turned everything off".

### 3.3 BUG P2 — registration/profile-completion ignore the chosen default AND read the toggle from a document nobody writes

- `AuthRepositoryImpl.isGlobalCustomerFrameEnabled()` (:296–308) reads
  `system_config/`**`admin_settings`**`.globalCustomerFrameEnabled`. **Nothing in the codebase
  ever writes a document named `admin_settings`** (grep: the only occurrence is this reader).
  The admin panel writes the flag to `global_appearance`. So this reader always falls through to
  `?: true` — **the toggle is permanently ON for the auth paths, whatever the owner sets.**
- Worse, both stamping sites hardcode the royal id instead of the configured default:
  `initialFrame = WesalFrameCatalog.DEFAULT_ALL_CUSTOMERS_FRAME_ID` (:416) and
  `updates["frameId"] = WesalFrameCatalog.DEFAULT_ALL_CUSTOMERS_FRAME_ID` (:712). Even if the
  owner picks a basic frame in the global picker, **every new signup and every profile
  completion still gets the royal ADMIN crest**, forever. This alone guarantees complaint (3)
  reappears for every new account.
- No icon is ever assigned at registration (the new-user map at :418–445 has no `iconId`/
  `iconUrl`), so a global default icon can never reach new customers either.

### 3.4 BUG P3 — `updateGlobalAppearance` silently diverges from `setGlobalCustomerDefaults`

The admin theme/appearance save (`updateGlobalAppearance`, :1631–1667) writes
`defaultFrameId`/`defaultCustomerFrameId`/`defaultCustomerIconId`/`globalCustomerFrameEnabled`
into the config doc but performs **no user batch at all**. If the owner changes values through
that section (or any future UI that uses it), the config and the user base diverge with no
visible effect — and it also *overwrites prevFrameId tracking*: the next
`setGlobalCustomerDefaults` call computes `prevFrameId` from the config, so users stamped with
the older default no longer match `prevFrameId` and are skipped by P1's condition. The two
writers must be unified (see §5).

### 3.5 BUG P4 — frame/icon resolution order (for the record)

Render-time resolution for a non-admin user is exactly: user doc `frameId` → expiry check →
`WesalFrameLibrary.resolve()` (library doc override → builtin catalog spec → null = no frame).
There is **no** "global default" step and no fallback: blank `frameId` = no frame at all
(WesalAvatar `activeFrame = null`, WesalComponents.kt:131–133). For admins the order is:
numeric-id override (§3.0) → `ADMIN_FRAME_ID`. For icons: user doc `iconId`/`iconUrl` →
`resolveIconUrl` (library image → `builtin_icon:<id>` token → stored URL fallback;
WesalFrameLibrary.kt:170–179) → drawn as a small animated badge at the avatar's bottom-start
(WesalComponents.kt:458–505). "Icon" in this codebase = that nameplate/avatar badge icon
(catalog: `WesalFrameCatalog.builtinIcons`, 12 items, WesalFrameCatalog.kt ~line 440s; plus
library uploads with kind=ICON). There is no separate "app icon" concept in the frame system.

### 3.6 BUG P5 — the admin royal frame's animation toggle cannot work (see also §4)

`resolve()` returns early for `ADMIN_FRAME_ID` with **`animated = true` hardcoded**
(WesalFrameLibrary.kt:200) and never consults `frame_library/wesal_admin_golden`. The id is also
absent from `WesalFrameCatalog.allFrames`/`adminFrames`, so it never appears in
`pickerItems("ADMIN")` and the AdminFrameAndNeonDialog's animation menu (§4) cannot even target
it. `WesalFrameLibrary.setAnimated("wesal_admin_golden", …)` would write a doc that is never
read. The owner's "ألغيت الأيقونات/الحركة ومش بتتلغي" is, for the admin crest, literally true.

---

## 4. Complaint (5): animated ADMIN frames with an on/off toggle — what exists, what's missing

Existing animation infrastructure (more than expected):

- **Model fields already exist end-to-end**: `FrameDoc.animated` / `animationStyle`
  (WesalFrameLibrary.kt:36–51), `ResolvedFrame.animated` / `animationStyle` (:54–64),
  `WesalFrameSpec.defaultAnimated` / `defaultAnimationStyle` (WesalFrameCatalog.kt, data class
  ~line 330s), styles `PULSE_GLOW | ROTATE_AURA | SHIMMER | SPARKLE` (+ `ROTATE_FAN` alias).
- **Renderer implements them** in WesalAvatar (WesalComponents.kt:145–171, 262–301):
  PULSE_GLOW = scale pulse 0.985↔1.025 + glow alpha pulse; SHIMMER = alpha/scale shimmer;
  ROTATE_AURA/ROTATE_FAN = `FanAuraSpinner` — rotating arc/blade aura around the aperture while
  the crest itself stays still. The nameplate **icon is always animated** (pulse+tilt,
  :458–490) with no toggle at all.
- **Catalog**: exactly two builtin frames ship animated: `admin_39` and `admin_02`
  (`defaultAnimated = true, ROTATE_AURA`; WesalFrameCatalog.kt adminFrames list). All customer
  frames and the royal default are static in the catalog.
- **Admin UI to toggle exists per-item**: AdminFrameAndNeonDialog's item menu
  (AdminVerificationScreen.kt:3555–3581) offers "enable ROTATE_AURA", "enable/switch PULSE_GLOW
  ↔ SHIMMER", and (when animated) "إيقاف الحركة" → `WesalFrameLibrary.setAnimated(id, animated,
  style)` (WesalFrameLibrary.kt:443–459) writes a `frame_library/{id}` override doc;
  `resolve()` honours it via `hasAnimatedOverride`/`hasAnimationStyleOverride`
  (WesalFrameLibrary.kt:209–220). Upload flow can also store real GIFs
  (`uploadNewFrame` → `processAndStoreRawGif`, animated auto-true).
- **What's missing/broken**:
  1. The ADMIN royal crest (`wesal_admin_golden`) bypasses all of it (BUG P5) — always
     PULSE_GLOW, no toggle, not in any picker.
  2. **GIF frames don't actually animate**: `WesalApplication.newImageLoader()` (:56–76)
     registers only `VideoFrameDecoder` — no `GifDecoder`/`ImageDecoderDecoder`, and
     `coil-gif` is not a dependency (app/build.gradle.kts:170–171 has coil-compose + coil-video
     only). An uploaded "animated" GIF frame renders as a static first frame.
  3. No *global* animation on/off (per-frame only), and no animation control in the global
     picker dialog (AdminVerificationScreen.kt:2486–2625 has frame grid + icon grid + enable
     switch only).
  4. Only 2 of 39 admin frames use the existing animation; there is no admin UI to upload a new
     *animated* frame as such beyond the generic upload in the per-user dialog (which does set
     `animated` for GIFs automatically).

**Fix (concrete):**
1. Route `ADMIN_FRAME_ID` through the normal resolution path: keep its builtin spec (royal
   1536 asset, aperture 0.396/0.496) but read the `frame_library/wesal_admin_golden` override
   for `animated`/`animationStyle` exactly like other frames (delete the hardcoded
   `animated = true` at WesalFrameLibrary.kt:200), and add the id to `pickerItems("ADMIN")`
   (or a dedicated row in section 9) so the existing dialog menu can toggle it.
2. Add `coil-gif` (`io.coil-kt:coil-gif`, same 2.7.0) and register
   `ImageDecoderDecoder.Factory()` (API 28+) / `GifDecoder.Factory()` in
   `WesalApplication.newImageLoader()` so uploaded GIF frames genuinely animate; gate GIF
   playback on the same `animated` flag (render first frame when off).
3. Add a global animation switch the owner asked for ("أقدر أشغّل التحرك أو ألغيه"): a
   `framesAnimationEnabled` boolean in `system_config/global_appearance`, written from a Switch
   in the global-frame banner (next to the existing toggle, AdminVerificationScreen.kt:
   2669–2671), and checked in WesalAvatar (`isAnimatedFrame = activeFrame.animated &&
   globalFramesAnimationEnabled`) via the already-observed `GlobalAppearanceConfig`
   (MainViewModel already exposes it app-wide). Per-frame `setAnimated` stays as the fine
   control; the global switch is the master.
4. More animated admin frames: mark additional existing admin frames `defaultAnimated = true`
   with `ROTATE_AURA` (the aura is drawn procedurally — no new assets needed), and the upload
   flow already accepts new animated GIF frames into category ADMIN.

---

## 5. Fix plan for a BASIC customer frame distinct from ADMIN + working global propagation

1. **New basic default**: point `WesalFrameCatalog.defaultCustomerFrame` at a plain customer
   asset — `cust_01` (360×360 RGBA ring, already bundled; its spec currently uses the generic
   aperture 0.50/0.62) — under the existing id `all_customers`, OR introduce
   `DEFAULT_ALL_CUSTOMERS_FRAME_ID = "wesal_basic_default"` mapped to cust_01. Keep
   `wesal_admin_golden` exclusively for numeric IDs 10001/10002 (the `toWesalUser` override at
   UserRepositoryImpl.kt:127 already guarantees exclusivity). Restore
   `GlobalAppearanceConfig.defaultCustomerFrameId`'s natural default `"cust_01"`
   (WesalModels.kt:183) as the config's fallback instead of the royal id (today
   `observeGlobalAppearance` :1617–1619 and the writers :1649–1650, :2211–2212, :2230–2233 all
   fall back to `DEFAULT_ALL_CUSTOMERS_FRAME_ID`).
   ⚠️ Data note: existing users already carry `frameId = "all_customers"` in their docs. If the
   `all_customers` id is re-pointed at the basic artwork, all of them change at once with zero
   writes (desirable here); if a new id is introduced instead, a one-time migration must
   rewrite `all_customers` → new id (the batch in §5.3 does this naturally via its prevFrameId
   rule if the config's stored default is updated first).
2. **One config reader**: delete `AuthRepositoryImpl.isGlobalCustomerFrameEnabled()`'s
   `admin_settings` read (:296–308); read `global_appearance` like everyone else, and read the
   *chosen* `defaultCustomerFrameId` + `defaultCustomerIconId/Url` from it. Registration
   (:415–416) and profile completion (:710–714) must stamp the configured frame (and icon),
   not the hardcoded royal constant.
3. **Make the batch actually "all"**: in `setGlobalCustomerDefaults` remove `.limit(500)`
   (paginate the users collection), and — for the explicit "apply to ALL customers" action —
   rewrite every non-admin user's `frameId`/`iconId` (the current prev/blank-only rule at
   :2262/:2267 is a *sync* rule, not an *apply-to-all* rule; keep the gentle rule for the plain
   toggle if desired, but the dialog's "تطبيق على جميع العملاء" button must mean all).
   Unify `updateGlobalAppearance` to call the same propagation path when frame/icon fields
   change (kills BUG P3).
4. **Belt-and-braces render-time fallback** (optional but robust): in `toWesalUser`
   (UserRepositoryImpl.kt:125–133), when a non-admin user's stored frameId is blank AND the
   global toggle is on, substitute the configured default frame id (the config is already
   observed app-wide; this needs the config cached in the repository). This makes toggle/frame
   changes effective for blank-frame users with no writes at all, and makes the OFF toggle
   instantly effective everywhere.

## 6. Summary of confirmed root causes

| # | Owner complaint | Root cause (verified) |
|---|---|---|
| 1 | Cover hidden behind framed avatar | 64 dp spacer sized for unframed avatar; framed container is 1.38× (187.7 dp) → ~69 % of the 180 dp cover overlapped (ProfileScreen.kt:661, WesalComponents.kt:173; same in UserProfileDetailScreen.kt:607) |
| 2 | Photo small / cover visible inside frame | Cutout photos honoured inside frames: 1.22× scale only + backdrop alpha 0.04 → person small, cover shows through (WesalComponents.kt:356–361, 399–403). Aperture constants themselves are correct (measured: ⌀0.496 @ centreY 0.396, bottom covered by crest art) |
| 3 | All customers get ADMIN frame | `defaultCustomerFrame` IS the royal admin artwork; registration + profile completion stamp `all_customers` on everyone (WesalFrameCatalog.kt; AuthRepositoryImpl.kt:416, 712) |
| 3/4 | Global frame/icon change doesn't reach all | Batch limited to 500 users and only rewrites blank/prev-default frames (UserRepositoryImpl.kt:2249, 2262, 2267); render uses user-doc fields only — no config fallback (§3.1, §3.5) |
| 4 | Toggle OFF not obeyed | Auth paths read the flag from `system_config/admin_settings`, a document nothing writes → always defaults ON (AuthRepositoryImpl.kt:296–308); new users keep getting stamped |
| 4 | Admin crest animation can't be turned off | `resolve(ADMIN_FRAME_ID)` hardcodes `animated = true`, ignores library overrides, id absent from pickers (WesalFrameLibrary.kt:186–206) |
| 5 | Animated admin frames | Infrastructure exists (FrameDoc/ResolvedFrame fields, WesalAvatar PULSE/SHIMMER/ROTATE_AURA renderer, per-item admin menu, GIF upload) but: only admin_39/admin_02 animated, no master toggle, and **GIFs can't animate — no GIF decoder in Coil** (WesalApplication.kt:56–76; build.gradle.kts:170–171) |
