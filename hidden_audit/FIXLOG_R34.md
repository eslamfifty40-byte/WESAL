# FIXLOG R34 — the full frames round (branch `r34-frame-geometry`, NOT merged, NOT released)

Owner go-word: 2026-11-29 16:53 EET («ابدأ r34»). Binding spec pack:
`~/workspace/frames-cleaned/R34_RESUME.md` + the day's rulings in MEMORY.md.
Delivery rule for this round: branch + green CI + this fixlog only — the
coordinator reviews before any merge/release. The owner's on-device test
is the only verdict; nothing below is claimed as "working", only as
built + CI-verified.

## NOT DONE / حدود صريحة (read first)

1. **Supabase mirror does not carry `glowBlend` yet (server follow-up).**
   The client publishes `glowBlend` in the profile-mirror payload and
   reads it back in both directory clients, but the deployed
   `profile-mirror` Edge Function whitelists fields and the
   `profile_mirrors` table has no `glow_blend` column — so on the
   mirror-fallback path (quota-dead nights) a peer's avatar falls back
   to the frame-default glow until a server pass adds: (a) column
   `glow_blend text` on `profile_mirrors`, (b) the two mappings in
   `supabase/functions/profile-mirror` (write `glow_blend`, read
   `glowBlend`), (c) the same read mapping in `admin-directory`.
   Firestore (the field's home) carries it everywhere else. Deploying
   needs the owner's transient dashboard-token session, as in r25/r32.
2. **Two source defects ship as-is (owner's materials, not repainted):**
   - `admin_51` (cleaned admin_12 ← source upload idx 11,
     `180005_11_12tx.png`): garbled/smudged «WESAL Messenger» text at
     the bottom of the bronze ADMIN frame.
   - `diamond_17` (source idx 31, `179965_31_p5u0.png`): residual
     white-splatter traces on the green-velvet eagle frame's arms; its
     aperture centre-x is 0.515 (measured, honoured by the renderer).
3. **Nine apertures are hand-measured** (alpha methods fail on them —
   baked dark-glass discs and open wreaths), verified by eye on the
   contact sheets: admin_15, admin_16, admin_32, anim_01, anim_05,
   anim_06, anim_09, anim_23, anim_46. If the owner's device test shows
   one of these nine sitting wrong, it is a one-line catalog fix.
4. **The glow disc gradient is circular** even inside diamond
   apertures (the radial gradient pads to its opaque rim colour, so
   the diamond corners read near-black — consistent with the "mostly
   dark disc" ruling). The nebula texture path is shape-clipped
   correctly. Not a defect per the spec; noted for the device verdict.
5. **Admin-panel frame management for the new frames** rides the
   existing frame_library override docs (same as every built-in): the
   ADMIN picker lists admin_40..54 + tier-4 diamond frames; the
   ANIMATED picker lists the diamond set. No new admin UI was built.
6. **Crop**: the square guide for diamond frames reuses the existing
   `MODE_SQUARE` crop (1:1, square guide box). The bg-removal/brush
   tools inside the cropper are unchanged and mode-independent.

## What was built

### 1. The 34 new frames (assets + registration)
- Converted from `~/workspace/frames-cleaned/` (1600×1600 RGBA,
  apertures already cut transparent) to **640×640 WebP q88** in
  `res/drawable-nodpi/`: `wesal_frame_admin_40..54.webp` (the 15 round
  crystal-wing ADMIN frames) and `wesal_frame_diamond_01..19.webp`
  (the 19 diamond frames). 34 files = **3,584 KB total (~105 KB avg)**,
  in line with the existing animated set's per-frame weight.
- Registered in `WesalFrameCatalog`: admin_40..54 as
  `FrameCategory.ADMIN`; diamond_01..19 in a new `diamondFrames` list
  as tier-4 «ملكي» ANIMATED (the anim_45 precedent), so they list
  under «إطارات متحركة» and also surface in the ADMIN picker like the
  other tier-4 royals. Titles name each frame's motif (Arabic +
  English). Nothing existing was removed or re-pointed.

### 2. Per-frame aperture geometry for ALL 145 frames
- New `core/util/FrameAperture.kt` (`ApertureShape`, `FrameAperture`)
  and generated `core/util/FrameApertureCatalog.kt`: centre-X,
  centre-Y, width, height, shape for **every** frame — the 111 existing
  (incl. `wesal_admin_golden` + `all_customers`) and the 34 new.
- Measurement method (re-done this round; the previous agent's /tmp
  output was lost): enclosed transparent component per asset +
  a 360-ray radial inner-edge fit (circle vs diamond models, centre
  search with sanity guards). Cross-validation anchor: the radial fit
  measured the royal crest at **0.500 @ cy 0.395 (iqr 0.002)** vs its
  historical hand values 0.496 / 0.396.
- **All 145 results were verified visually** on 8 contact sheets
  (frame on dark backdrop, aperture outline + centre dot): 136 machine
  values confirmed; 9 hand-fixed (see NOT DONE #3). Merge rule:
  radial when confident (iqr < 0.02, valid rays ≥ 0.85), else a sane
  component value, else weak radial, else the old catalog value.
  Sheets + raw measurements: `~/workspace/r34-scratch/`.
- `WesalFrameSpec` gained `apertureCenterXFraction`,
  `apertureHeightFraction` (0 = use diameter), `apertureShape`;
  `ResolvedFrame` mirrors them. `WesalFrameLibrary.resolve()` consults
  the measured catalog FIRST (spec values are the fallback; the new
  frames' specs carry the same measured values). The golden-crest
  branch reads the catalog too.

### 3. Design12 composition (FramedCutoutLayout)
- `HEAD_CLEARANCE_APERTURE_FRACTION` 0.03 → **0.05**;
  `BOTTOM_OVERFLOW_APERTURE_FRACTION` 0.25 → **−0.08** (bottom anchored
  INSIDE, behind the bottom ornaments). Figure height is therefore
  **0.87 × aperture height**, head ≈0.18×D fully inside with ~0.05×D
  clear glow above — the owner's design12 ratios. The opaque subject
  fit derives from the same constants, so it lands on the same split.
- The round-12 **width-fill boost is removed** (the «صورة 1» square
  crop supplies the width); the width cap tightens 1.35 → **1.05**.
- `compute()` generalized to the measured aperture RECT (fractions of
  aperture height vertically, of aperture width for the cap; figure
  centred on the aperture centre-X — admin_32's aperture sits at
  x = 0.40). The old signature delegates, so nothing else moved.
- `OPAQUE_REFERENCE_ZOOM` reconciled: 1.22 → **1.2429**
  (= 0.87 / 0.70, the canvas zoom that puts the modelled editor-canvas
  subject at the design12 figure height; legacy helper only).

### 4. NO ARM-CUTTING — ring-band pop-out
- The r33 bottom pop-out (full-width band below the centre line, minus
  the circle, down to the bitmap's bottom) is **replaced** by the
  **ring band**: the annulus between the aperture edge and **1.24×**
  the aperture (the renderer's shine-ring factor), **bottom half
  only** — for diamond frames, between the aperture diamond and its
  1.24× scaling. The crossed arm stays whole over the ring's bottom
  arc; whatever passes the ring's outer edge stays BEHIND the frame
  artwork. `FramedCutoutLayout.ringBandPopOut` + `RingBandPopOut
  .contains` (pure, JVM-tested); the renderer builds the clip with
  PathOperation Difference ∩ Intersect.
- `FramedAvatarPathLogic` gates are **preserved verbatim**
  (isCutoutForRender / stripAllowed / bottomPopOutAllowed — the strict
  verified verdict still gates both over-frame windows).

### 5. Renderer (WesalAvatar, WesalComponents.kt)
- The backing disc is now the aperture **rect**: sized per axis,
  offset by (centreX − 0.5, centreY − 0.5), clipped by an oval or a
  diamond polygon per the frame's shape. The old inner-size clamp
  (0.46..0.80) widened to **0.30..0.90** — the smallest new aperture
  is 0.363 and must not be inflated past the real opening.
- Aperture centre-X is honoured everywhere it was implicitly 0.5:
  aperture clip, strip clip, glow halo centre, shine-ring centre,
  fan spinner (new centerOffsetX), legacy pop-out box, cutout fit.
- The shine/sparkle ring stays circular (mean half-extent) — it is an
  effect layer, not the aperture.

### 6. Glow — multi-colour nebula blends (owner: «لا عاوز كذا لون»)
- New `core/util/FrameGlowBlend.kt`: FRAME_DEFAULT ("" = the frame's
  own colours, the historical gradient — zero regression), COOL
  (blue+violet+pink+teal) and WARM (violet+pink+orange) — the two
  blends the owner approved — plus LAGOON and SUNSET derived by
  hue-rotating the approved multi nebula (+150° / +290°), and BLUE
  (the single-colour dark blue he approved first). Textures: the two
  generated nebula masters in `frames-cleaned/`, downscaled to
  **512×512 WebP q82 (12–20 KB each, 84 KB total)**.
- Rendering: when a blend is chosen, the nebula texture is the disc's
  first child (behind the photo, shape-clipped); the gradient is
  skipped. Glow lives **only inside the aperture**; outside the frame
  artwork everything stays transparent, per the owner's correction.
- Plumbing (mirrors frameId's exact route): `WesalUser.glowBlend`,
  Firestore doc mapper, `setOwnGlowBlend()` (canonicalized through
  the enum — unknown keys store as ""), `ProfileMirrorRow.glowBlend`,
  Supabase mirror publish/read + admin-directory read,
  MirrorMergeLogic, ContactsCache JSON, `ChatPreview.peerGlowBlend`
  via ChatRepositoryImpl (incl. the official-chat owner identity) and
  ChatDetailViewModel. `WesalAvatar(..., glowBlend)` is wired at every
  call site whose source object carries the field (19 sites).
- Chooser UI: a «توهج الخلفية» chip row in the profile frame-picker
  dialog («إطاري») — thumbnail chips for every blend, selection saves
  immediately via `ProfileViewModel.applyMyGlowBlend`, and the
  dialog's own avatar previews re-render with the chosen blend.

### 7. Crop shapes (owner: «خلي القص دائري ومربع»)
- `FramedAvatarPathLogic.avatarCropUsesSquareGuide` (pure, tested):
  ProfileScreen's avatar crop launches `CropActivity.MODE_SQUARE`
  when the worn frame's aperture is DIAMOND, `MODE_CIRCLE_AVATAR`
  otherwise. Cover crop unchanged; ProfileSetupScreen keeps circle
  (no frame is worn at setup). The crop itself remains the «صورة 1»
  square (head→waist) — the guide shape is what changes.
- `AvatarPreviewConfirmDialog` gained a `glowBlend` parameter so the
  post-crop preview matches the saved rendering exactly.

## Tests
- `FramedCutoutLayoutTest`, `R33LogicTest`, `R12AddendaLogicTest`:
  expectations updated to the design12 split with explicit r34
  supersession comments (the width-boost and r33-band tests were
  rewritten as width-cap and ring-band tests). The r33 path-logic
  GATE tests are untouched.
- New `R34LogicTest` (11 tests): catalog coverage (145 entries, every
  catalog id), value sanity ranges, shape assignments, the golden
  crest cross-check, design12 fit on a diamond aperture + an
  off-centre aperture + overload equivalence, ring-band `contains`
  for circle and diamond, band null rule, glow-blend parsing/picker,
  crop-guide choice.
- CI evidence: **run 46279894670 (run number 292) — SUCCESS** on the
  final code HEAD (`3e3434c`): compile + full debug unit-test suite +
  debug APK all green. Three earlier branch runs failed and were fixed
  in-branch, each catching a real defect: 46277809402 (compile —
  `OwnerAdminIdentity` lacked `glowBlend`), 46278336939 and
  46279049327 (one R34 test asserting the wrong picker contract; the
  second failure exposed that the picker could never re-select
  FRAME_DEFAULT — fixed in the enum so the default stays selectable,
  see §6).

## Asset-size delta
- +34 frame WebPs: **+3,584 KB**; +5 nebula WebPs: **+84 KB**.
  Total ≈ **+3.67 MB** of drawable assets (before AAPT/zip
  compression in the APK).

## Commits (branch r34-frame-geometry, base = main 5b10764 / r33)
- `949186d` — assets + aperture catalog + registration
- `46e6bc0` — design12 fit + ring-band pop-out + aperture-rect renderer
- `a84f3be` — glow plumbing + chooser + square crop + R34 tests
- `938915a` — OwnerAdminIdentity carries glowBlend (CI compile fix)
- `6345e46` — R34 test picker-size assertion fix
- `3e3434c` — picker offers FRAME_DEFAULT too (switch-back fix)
