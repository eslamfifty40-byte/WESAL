# ROUND 4 — Why the head does NOT pop out (ProfileScreen), and the Settings cover crop

Read-only investigation at HEAD `751ebfe`. Owner's evidence: ProfileScreen screenshot —
glow visible around him inside the royal frame (transparency renders, glow disc works),
person fills ~80% of the aperture width, hair ends **exactly at the aperture's top inner
edge**, frame ring visibly crosses his hairline («الصورة عليها اطار عند الدماغ»), zero
head above the frame. Settings screenshot: the new 120dp cover strip centre-crops his
portrait cover photo and cuts the face.

**Headline verdict:** the screenshot is the **legacy flag-only rendering**, not the
bounds path. In the code as built, the over-frame head strip exists **only** when
`cutoutTransform != null`, and the legacy path that renders when it is null has **no
strip window at all** — so his hair is clipped at the aperture's top edge by
construction. And even when the bounds path *does* engage, the fixed 10%-of-container
strip is **shorter than a human head**, so the ring still crosses the head at
56–71% of its height. Two independent defects; both must be fixed.

---

## 1. The large profile avatar: exact trace and every silent fallback

### 1.1 Which composable

ProfileScreen's large avatar is `WesalAvatar(size = 118.dp, frameId = user.frameId,
isCutout = user.photoRemovedBg)` — `profile/ProfileScreen.kt:723-733`. His frame is
`wesal_admin_golden`, resolved by the special case in
`core/util/WesalFrameLibrary.kt:244-280`: aperture centre-Y **0.396**, diameter
**0.496** (of the 1.38× container), glow `0xFFFF3B1F`, `animated = true` by default
(PULSE_GLOW). Container = 118 × 1.38 = **162.8dp**; aperture Ø = **80.8dp**;
`allowMotion = size >= 72.dp` is true (`WesalComponents.kt:170`) — note `allowMotion`
gates only the frame/icon infinite transitions (`:173`, `:751`); it does **not** gate
the strip. There is no size gate on the pop-out.

### 1.2 The two render paths inside WesalAvatar

- `verifiedBounds = detectedBounds?.takeIf { isCutoutBounds(it) }` —
  `WesalComponents.kt:231`.
- `framedCutout = activeFrame != null && (verifiedBounds != null || detectedCutout)`
  — `:238`. The stored flag alone opens the aperture window.
- `cutoutTransform` is non-null **only** when `verifiedBounds != null` **AND**
  `photoBitmapSize != null` — `:251-264` (hardcodes `stripFraction = 0.10f` at `:255`).
- Aperture window: `BoundsPhotoLayer` if transform != null, else legacy
  `PopOutPhotoLayer` — `:722-728`.
- **Head strip window: rendered ONLY `if (stripTransform != null)`** — `:741-744`.
  There is no legacy strip. Flag-only ⇒ strip structurally absent.

Legacy `PopOutPhotoLayer` (`:419-475`) draws the padded canvas in a virtual box of
aperture width × (aperture + strip) height, `ContentScale.Crop`/`TopCenter`, seen
**only** through the aperture circle, **under** `FrameLayer` (`:730-733`). Anything of
the person above the aperture's top edge is simply never drawn, and the frame artwork
is composited over the photo at the hole boundary.

**Screenshot ↔ legacy path, point by point** (math in §2.3): legacy puts his hair
6.6–13.4dp *above* the aperture top in the virtual rendering, but with no strip window
that part is clipped → visible hair starts **exactly at the aperture's top inner
edge**; the ring artwork then overlaps the hairline → «اطار عند الدماغ». The bounds
path, by contrast, would put 13.5–15.0dp of head **over** the artwork — unmistakable
and absent from the screenshot. Conclusion: on his device `cutoutTransform` was null.

### 1.3 Every condition that can silently force the legacy path for his photo

Bounds are published only by `AlphaBoundsTransformation`
(`presentation/components/WesalImageModel.kt:127-136`) attached at
`WesalComponents.kt:438` (legacy layer), `:493` (bounds layer), `:637` (in-disc
request — which does **not** render when `framedCutout` is true, `:624-626`), or by
the `onPhotoLoaded` fallback analysing the delivered bitmap (`:265-280`). The verdict
gate is `isCutoutBounds`: `transparentFraction >= 0.02 && area <= 0.92`
(`core/util/AlphaBounds.kt:139-140`); a failed verdict is cached as
`AlphaBounds.NOT_A_CUTOUT` **for the whole process** and never re-analysed
(`WesalImageModel.kt:44-53`, `:130`).

Ranked for HIS photo (glow visible around him ⇒ the delivered bitmap has real
transparency, which excludes several gates):

1. **Area gate vs a tight cutout (prime suspect).** `computeBitmapAlphaBounds`
   analyses a ≤128px **bilinearly downsampled** bitmap (`WesalImageModel.kt:66-90`);
   filtered downsampling averages edge alpha toward ≥32 (the threshold,
   `AlphaBounds.kt:80`), growing the measured box ~1 sample px per side ≈ +3% area.
   A head-and-shoulders cutout whose box truly measures ~0.90 of the canvas can be
   measured at ~0.93 > 0.92 → `NOT_A_CUTOUT`. This is aggravated if his stored asset
   is the round-3 CropActivity trim (bbox + 3% margin, `crop/CropActivity.kt:884-905`,
   `:1154-1164`): by construction its box area is ≈ 0.89 before measurement error —
   i.e. the source-side trim pushes assets *toward* the render-side rejection line.
   One rejection is cached per process (above), so a single bad measurement disables
   the pop-out until the app is restarted — and re-measures identically after restart.
2. **Animated drawable ⇒ no analysis at all.** Coil skips transformations for
   animated drawables (`WesalImageModel.kt:124-126`), and the `onPhotoLoaded`
   fallback needs a `BitmapDrawable` (`WesalComponents.kt:274-277`) — a GIF/WebP
   avatar would stay legacy forever. (His photo appears static; listed for
   completeness.)
3. **`photoBitmapSize` aspect is the REQUEST box, not the source** (degrades, does
   not null, the transform — see §2.4). `onPhotoLoaded` records
   `drawable.intrinsicWidth/Height` (`:267-270`); the first load's request is the
   legacy `.size(innerPx, innerPx + popOutStripPx)` (`:433`), so the recorded aspect
   is the aperture-box aspect (0.496 : 0.596), whatever the source's aspect is.
4. **`hasAlpha() == false` on the delivered bitmap** → `NOT_A_CUTOUT`
   (`WesalImageModel.kt:82-83`). Excluded as primary cause here: the glow disc is
   visible *around his silhouette*, which requires rendered transparency. (Upload
   preserves alpha: PNG ≤260KB else WebP, `data/repository/ImageEncode.kt:77-122`;
   the `.jpg` storage path at `UserRepositoryImpl.kt:792-797` is a name only — bytes
   keep the encoded PNG/WebP mime.)
5. **Analysis exception** → `runCatching` swallows, returns null, **not** cached
   (`WesalImageModel.kt:106-112`) — transient, retries next load; cannot explain a
   persistent failure.
6. **`transparentFraction < 0.02`** — excluded by the visible transparency.
7. Cache-key split: ProfileScreen passes `selectedAvatarUri ?: user.photoUrl`
   (`ProfileScreen.kt:724`); bounds are keyed by `wesalImageCacheKey(url)`
   (`WesalImageModel.kt:138-145`) — consistent within one URL, so this only delays,
   never blocks.

**No logging exists on any of these paths** — every fallback is silent, which is why
three rounds of "fixed" builds could not be distinguished on-device.

---

## 2. Geometry audit (royal frame: centre-Y 0.396, Ø 0.496, strip 0.10, pad 0.02)

Formulas from `core/util/FramedCutoutLayout.kt:56-86`: width-first fit (padded box
width = aperture Ø), padded-box top pinned to the strip's top edge
(`offsetY = (apertureTop − strip) − b.top·drawH`, `:83`), height guard caps person
height at aperture + strip + 0.35·aperture (`:70-74`). Square canvas; head = top 22%
of the bbox.

### 2.1 Bounds path, if it engaged

| Case | Avatar | Person width | Head height | Head above aperture (= strip content) | Ring crosses head at |
|---|---|---|---|---|---|
| A: bbox 55%w × 75%h | 118dp | 93% of Ø | 22.6dp | **13.5dp (60% of head)** | 60% down from crown |
| A | 200dp | 93% of Ø | 38.3dp | 23.0dp (60%) | 60% |
| B: bbox 80%w × 95%h (owner-like) | 118dp | 95% of Ø | 20.1dp | **14.4dp (71% of head)** | 71% |
| B | 200dp | 95% of Ø | 34.1dp | 24.3dp (71%) | 71% |
| C: full body 45%w × 97%h (guard on) | 118dp | 70% of Ø | 26.7dp | 15.0dp (56%) | 56% |
| C | 200dp | 70% of Ø | 45.3dp | 25.5dp (56%) | 56% |

The strip is 16.3dp (118dp avatar) / 27.6dp (200dp). A head is 20–27dp / 34–45dp.
**The 10%-of-container strip is only 56–71% of a head** — even in the success case
the aperture's top edge (where the ring sits) lands across the forehead/eyes, and
the crown is pinned flush to the strip's top edge with zero headroom, so the
alpha threshold (32, `AlphaBounds.kt:80`) shaving feathered hair reads as a haircut.
This alone reproduces «اطار عند الدماغ» whenever the bounds path *does* run
(e.g. looser cutouts on other screens).

### 2.2 Strip size that puts the ring behind the neck

Ring at the **chin** requires strip ≥ head height = 0.22 × rendered person height;
ring at the **neck** requires strip ≥ ~0.30 × rendered person height (head + neck):

- Case A: chin 22.6dp = **0.139 of container**; neck 30.8dp = **0.189**.
- Case B: chin 20.1dp = **0.123**; neck 27.4dp = **0.168**.
- Case C: chin 26.7dp = **0.164**; neck 36.5dp = **0.224**.

A fixed fraction cannot be right for all three (0.12–0.22 of container): **the strip
must be derived from the measured bbox** — `strip = HEAD_FRACTION × renderedBoxHeight`
with HEAD_FRACTION ≈ 0.30 — not a constant 0.10 of the container.

### 2.3 Legacy path (what he actually got)

Virtual box Ø × (Ø + strip), Crop/TopCenter of the padded canvas
(`WesalComponents.kt:419-475`): hair lands 13.4dp (case B) / 6.6dp (case A) **above**
the aperture top in the virtual image — and is clipped there because window 2 does
not exist in this path (`:741-744`). Visible result: hair flush with the hole's top
edge, artwork over it. Person width in-aperture: 96% (B) / 66% (A) of Ø by bbox
(silhouette reads less — consistent with his ~80%).

### 2.4 Secondary defect: wrong aspect fed to the layout

First-load `photoBitmapSize` = the legacy request's box (innerPx × innerPx+stripPx,
aspect 0.832) instead of the source bitmap's aspect (§1.3.3). `FramedCutoutLayout`
normalises bounds per axis against these wrong dimensions, so vertical placement and
head height are stretched by (1 + strip/aperture) ≈ **1.20×** for a square source —
the head gets *taller* against the same fixed strip, pushing the ring crossing even
lower on the face. The bounds layer's own `onSuccess` later overwrites the size with
its draw size, so the error is baked into the first computed transform.

---

## 3. Corrected design (proposal — no code changed)

### 3.1 Pop-out derived from the bbox

1. **Dynamic strip:** replace the `stripFraction = 0.10f` constant
   (`WesalComponents.kt:255`, `FramedCutoutLayout.kt:44-52`) with
   `stripPx = HEAD_FRACTION × boxH × scale`, `HEAD_FRACTION = 0.30f` (head + neck),
   computed *after* the width-first scale inside `FramedCutoutLayout.compute` (the
   height guard must use this strip, not the constant). Keep the bbox-top-at-strip-top
   pinning (`:83`) — with a 0.30-fraction strip, the aperture top then crosses the
   figure at the neck: head fully over the ring, ring hidden behind the neck,
   shoulders/body filling the aperture below. Add a crown margin: extend the strip
   window by ~0.02 × container above the bbox top so feathered hair is never shaved
   by the window edge.
2. **Cap for safety:** strip ≤ 0.40 × container; if the cap binds (extreme
   full-body), fall back to chin alignment (0.22) rather than exploding the figure —
   the height guard (`:70-74`) already bounds total height; re-derive it as
   aperture + strip + 0.35·aperture with the dynamic strip.
3. **Fix the aspect source:** publish the *source* bitmap's dimensions together with
   the bounds from `AlphaBoundsTransformation.transform` (its `input` is the decoded
   source at request size — so also change the legacy/bounds requests to request the
   photo at its natural aspect, e.g. drop the non-square `.size(innerPx,
   innerPx+stripPx)` at `:433`), and make `cutoutTransform` consume the published
   pair. Delete the `photoBitmapSize`-from-drawable path (`:267-270`) for framed
   avatars.
4. **Repair the verdict for tight cutouts:** the discriminator should be
   transparency + a *margin on at least one axis*, not total box area: accept when
   `transparentFraction >= 0.02 && (width <= 0.97 || height <= 0.97)` — a trimmed
   head-and-shoulders asset (box ≈ 0.94 × 1.00) is a real cutout, while a full-bleed
   photo with incidental alpha is not. Also analyse with nearest-neighbour (or
   unfiltered) downsampling so the measured box is not inflated past the gate.
   Keep the verified-only rule for the strip (`:741-744`) — it is correct; the gate
   feeding it was too strict.
5. **Observability:** log the verdict (bounds / NOT_A_CUTOUT + reason) once per URL
   in DEBUG so the next on-device failure is diagnosable from logcat instead of
   screenshots.

**Invariants preserved:** glow disc stops stay alpha 0xFF
(`core/util/FrameGlowDisc.kt:14`, `:42`, `:54-60`) and the disc still renders under
every framed avatar (`WesalComponents.kt:573-605`); the strip still opens only for
verified bounds; the strip still draws the *same* transform as the aperture window
(one coherent figure, `:482-517`); cover never shows through the aperture.

### 3.2 Settings cover strip (120dp) — options

Current: `settings/SettingsScreen.kt:617-635` — 120dp band, `fillMaxSize`,
`ContentScale.Crop`, **default centre alignment**. For his portrait cover (face in
the top third), a ~3.2:1 band centre-crops the vertical middle → face cut. Options:

- **(a) TopCenter alignment, same 120dp** — one-word change; face survives for
  portrait covers, bottom of the cover is cropped instead. Still a crop.
- **(b) Taller strip (150–160dp) + TopCenter** — less aggressive crop, changes the
  card's proportions the owner just approved in round 3.
- **(c) Fit + blurred fill (recommended):** draw the cover twice in the band —
  `ContentScale.Crop` copy blurred + darkened as backdrop, `ContentScale.Fit` copy
  on top. **No part of the cover is ever cut** (his exact complaint), works for
  portrait and landscape covers, and matches what messengers do for mismatched
  aspect media. Cost: two decodes of one small image, band-local.
- **(d) Persist a focal-point/offset from the cover crop UI** — most control, most
  work; unjustified for a settings card.

**Recommendation: (c)**, with (a) as the trivial interim if (c) must wait. Apply the
same treatment anywhere else a fixed-height band centre-crops the cover
(ProfileScreen's cover uses `ContentScale.Crop` at `ProfileScreen.kt:620` in a
taller header, lower risk, but TopCenter would be safer there too).

---

## Appendix — file map

- `profile/ProfileScreen.kt:723-733` — the 118dp avatar; `:614-620` its cover.
- `presentation/components/WesalComponents.kt:170` allowMotion; `:231` verifiedBounds;
  `:238` framedCutout; `:251-264` cutoutTransform (+ `:255` strip 0.10); `:265-280`
  onPhotoLoaded; `:400-417` clip shapes; `:419-475` legacy PopOutPhotoLayer;
  `:482-517` BoundsPhotoLayer; `:573-605` glow disc; `:622-628` disc emptied when
  framedCutout; `:637` transformation on disc request; `:722-728` aperture window;
  `:741-744` strip gate.
- `presentation/components/WesalImageModel.kt:44-53` bounds cache; `:66-103`
  downsampled analysis + NOT_A_CUTOUT; `:118-136` transformation (animated skip).
- `core/util/AlphaBounds.kt:80` threshold 32; `:139-140` verdict gates.
- `core/util/FramedCutoutLayout.kt:56-86` fit math; `:70-74` height guard.
- `core/util/WesalFrameLibrary.kt:244-280` royal frame geometry (0.396 / 0.496).
- `crop/CropActivity.kt:884-905`, `:1154-1164` — source trim to bbox + 3%.
- `data/repository/ImageEncode.kt:77-122` — alpha-preserving upload encode.
- `settings/SettingsScreen.kt:617-635` — the 120dp centre-cropped cover strip.
