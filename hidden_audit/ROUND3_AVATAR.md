# ROUND 3 — Framed-avatar investigation (cutout renders small, glow backing, pop-out, Settings card)

Read-only investigation at HEAD `6a02bef`. All file:line citations verified against the working tree.
Owner evidence: his avatar is a background-removed CUTOUT (transparent PNG, produced with the in-app
ML Kit selfie segmentation in CropActivity). Inside the royal ADMIN frame (`wesal_admin_golden`) the
person renders SMALL with dark margins; the pop-out never visibly triggers; the in-frame backing is
flat near-black; in Settings the framed avatar sits OVER the cover photo.

---

## 1. Exactly why his cutout renders small

There are **two stacked causes**. Either alone produces the owner's screenshot; both are present.

### Cause A — cutout detection is unreliable (three single points of failure)

`WesalAvatar` only takes the pop-out path when `detectedCutout == true`
(`presentation/components/WesalComponents.kt:126–128`, initialised as
`isCutout || cachedCutout == true`; `framedCutout = detectedCutout && activeFrame != null` at
`WesalComponents.kt:210`). The inputs to that flag are fragile:

1. **The stored flag `photoRemovedBg` is written by only two functions, from a source-URI probe.**
   - Model/parser: `domain/model/WesalModels.kt:270` (`photoRemovedBg: Boolean = false`),
     `data/repository/UserRepositoryImpl.kt:175` (`getBoolean("photoRemovedBg") ?: false` — any doc
     written before the flag existed, or by any other flow, reads `false` forever).
   - Writers: `UserRepositoryImpl.kt:785–801` (`completeUserProfile`) and
     `UserRepositoryImpl.kt:887–900` (`updateProfileImages`). Both compute
     `hasUriAlphaChannel(context, photoUri)` (`data/repository/ImageEncode.kt:140–148`, a 20×20-grid
     alpha sample, `:150–159`) **OR** string-match the *uploaded* value for
     `"image/png" / "image/webp" / ".png"`.
   - The string arms are dead for the real upload path: `uploadProfileMediaToStorageOrSmallFallback`
     (`ImageEncode.kt:186–214`) uploads the re-encoded bytes to Firebase Storage at
     `avatars/<uid>/avatar_<ts>.jpg` and returns a tokenised
     `firebasestorage.googleapis.com/…avatar_<ts>.jpg?alt=media&token=…` URL — it contains neither
     `image/png` nor `.png`. So the flag rests **entirely** on the source-URI probe at upload time.
     (The encoder itself is alpha-safe: `uriToBase64Smart`, `ImageEncode.kt:68–138`, preserves
     transparency as PNG ≤260 KB or alpha WEBP — the stored asset really is a transparent PNG/WEBP;
     only the *flag* and the *fit* are broken.)
2. **The crop flow's own verdict is thrown away.** `CropActivity` returns
   `EXTRA_BG_REMOVED = hasAlpha` (`crop/CropActivity.kt:122–137`, output written PNG when alpha,
   JPEG otherwise) and `media/AvatarCropHelper.kt:44–45` exposes `isBackgroundRemoved(resultData)` —
   but `ProfileScreen`'s crop launcher (`profile/ProfileScreen.kt:460–466`) reads only the URI and
   drops the extra. The save path then re-derives the flag from the file (works for this flow, but
   the authoritative signal was available and ignored).
3. **The runtime corner-probe cannot run for static frames.** `needSoftwareCheck`
   (`WesalComponents.kt:212`) enables a 2-corner pixel probe in `onSuccess`
   (`WesalComponents.kt:512` normal branch, `:372` pop-out branch), but `allowHardware(false)` is
   applied **only when `isAnimatedFrame`** (`:372`, `:512`). For a static frame Coil returns a
   hardware bitmap, `getPixel()` throws, `runCatching` swallows it → probe returns null → no
   detection, no cache write (`WesalImageModel.kt:13–22` cache stays empty). Even when it runs, the
   probe checks only pixels (1,1) and (w−2,1) at alpha < 20 — two corners of the *canvas*, nothing
   about the person's bounds.

### Cause B — even when detected, the fit uses the whole padded canvas (the visible bug)

Nothing in the pipeline ever measures or trims the transparent padding:

- **Crop**: `CropActivity`'s confirm handler crops the *viewport* and scales to 640×640
  (`crop/CropActivity.kt:874–878`). If the person occupies the centre ~55 % of the source photo,
  the output PNG is a 640×640 canvas whose centre ~55 % is the person, ringed by transparency.
- **Upload**: `uriToBase64Smart` re-encodes the canvas as-is (no trim).
- **Render (pop-out branch)**: `PopOutPhotoLayer` (`WesalComponents.kt:355–405`) draws the **entire
  canvas** with `ContentScale.Crop` + `Alignment.TopCenter` into a virtual box of
  aperture × (aperture + 10 % strip) (`:213`). Crop-fit scales the *canvas* to the box, so the
  person keeps their canvas-relative size (~55 %) inside the aperture. The two clip windows
  (aperture oval under the frame `:340–347`, strip rect over the frame `:348–354`) are geometrically
  correct — they just window a too-small figure.
- **Render (normal branch, when Cause A bites)**: identical full-canvas `ContentScale.Crop` into
  the aperture circle (`WesalComponents.kt:~500–540`).
- **The "dark margins"** are the opaque backing disc showing through the PNG's transparent padding:
  radial gradient from the frame glow colour darkened ×0.30 to `Color(0xFF080708)`
  (`WesalComponents.kt:450`, `:466–479`). The disc is doing its job (the cover no longer shows
  through — the round-2 fix); it is precisely because the disc is opaque and near-black that the
  untrimmed padding reads as flat black margins.

The owner's reference composite fills the frame because in that image the person's bounding box
≈ the whole canvas. WESAL never establishes that condition for real uploads.

**Secondary observation:** both photo branches reuse the same explicit `memoryCacheKey`
(`imageCacheKey`) for different request sizes (square vs aperture+strip); give each branch a
suffixed key in the redesign to avoid cross-size cache resampling (already noted as a round-2
review watch item).

---

## 2. Alpha-aware rendering — implementation design

Goal: detect transparency from the loaded bitmap itself, trim to the opaque bounding box, scale
the **person** to fill the aperture, head popped above the frame — without depending on the
`photoRemovedBg` flag (keep the flag as a prior, not a gate).

### 2.1 Pure analysis core (new file `core/util/AlphaBounds.kt`, Android-free)

```kotlin
data class AlphaBounds(           // all fractions of the canvas, 0..1
    val left: Float, val top: Float, val right: Float, val bottom: Float,
    val transparentFraction: Float
) { val width get() = right - left; val height get() = bottom - top; val area get() = width * height }

fun analyzeAlphaBounds(pixels: IntArray, width: Int, height: Int, alphaThreshold: Int = 32): AlphaBounds?
fun isCutoutBounds(b: AlphaBounds?): Boolean =
    b != null && b.transparentFraction >= 0.02f && b.area <= 0.92f
```

- Single pass over a **downsampled** pixel array (max side 128 → ≤ 16 384 px). Count alpha <
  threshold as transparent; track min/max opaque x/y. Return `null` for fully opaque
  (`transparentFraction == 0`) and fully transparent inputs.
- Threshold 32 (not 248): ML Kit segmentation feathers edges with alpha 1–254
  (`CropActivity.removeBackgroundPreservingPerson`); 32 keeps the bbox on the solid body, and the
  layout step adds a 2 % safety pad back.
- Verdict thresholds (`transparentFraction ≥ 2 %` AND `area ≤ 92 %`) reject photos that merely
  have an alpha channel (PNG screenshots, logos on opaque photos) — see Risk R1.

### 2.2 Where the analysis runs — Coil transformation + bounds cache

Two cooperating pieces; either alone is insufficient (a transformation can't feed numbers back
into Compose layout; a Compose-side probe can't get a software bitmap reliably — Cause A.3).

1. **Bounds cache** — extend the existing pattern in
   `presentation/components/WesalImageModel.kt:13–22` (`cutoutAlphaCache: LruCache<String,Boolean>(512)`)
   with `LruCache<String, AlphaBounds>(512)` keyed by `wesalImageCacheKey(url)`, storing negative
   results as a sentinel (analysed, not a cutout) so each URL is analysed at most once per process.
2. **Analysis producer** — a Coil `coil.transform.Transformation`
   (`AlphaBoundsTransformation`, `cacheKey = "wesal_alpha_bounds:v1"`):
   - Coil transformations always receive a **software** bitmap → the hardware-bitmap failure of
     Cause A.3 disappears by construction.
   - It downsamples a *copy* to ≤128 px, runs `analyzeAlphaBounds`, publishes the result into the
     bounds cache, and returns the **original bitmap unmodified** (no visual change from the
     transformation itself; layout does the work). Returning the input also keeps Coil's disk cache
     from storing a second full copy.
   - Attach it in `WesalAvatar`'s framed photo requests only (framed avatars are the consumers),
     and read the published bounds in the existing `onSuccess` callback → `detectedBounds` state →
     one recompose, the same flip pattern as today's `detectedCutout`.
   - Fallback for the very first frame of a chat-list bind: render exactly as today (flag/full-canvas)
     until bounds arrive; the LruCache makes every subsequent bind synchronous.
3. **Optional but recommended source fix** (makes the stored asset itself composite-like, fixing
   even old app versions): in `CropActivity`'s confirm handler (`CropActivity.kt:874–878`), after
   scaling, trim the bitmap to `analyzeAlphaBounds(...)` expanded by 2–3 % before `onDone`, and in
   `ProfileScreen.kt:460–466` pass `AvatarCropHelper.isBackgroundRemoved(result.data)` through to
   the save call so `photoRemovedBg` is written from the crop's own verdict. Neither replaces the
   render-side fix (existing users' already-uploaded padded PNGs need it).

### 2.3 Layout math (pure function, `core/util/FramedCutoutLayout.kt`)

Inputs: container px `S`, aperture centre-Y fraction `cyF` (0.396 royal), diameter fraction `dF`
(0.496 royal), strip fraction `stripF` (existing 0.10, `WesalComponents.kt:213`), bounds `b`
(padded by 2 % and clamped to the canvas).

```
apertureD   = S * dF
apertureTop = S * cyF - apertureD / 2
strip       = S * stripF
// Width-first fit, like the composite: person's width == aperture diameter
scale       = apertureD / (b.width * imgW)            // imgW = bitmap width px
// Height guard: full-body cutouts must not explode — cap total person height
maxPersonH  = apertureD + strip + 0.35 * apertureD
if (b.height * imgH * scale > maxPersonH) scale = maxPersonH / (b.height * imgH)
// Placement: head (bbox top) at the top of the strip; body falls through the aperture;
// the frame's own shield/ribbon (drawn OVER, bottom of the artwork) hides the lower overflow,
// exactly as in the composite.
drawW = imgW * scale;  drawH = imgH * scale
offsetX = S / 2 - (b.left * drawW + (b.width * drawW) / 2)     // bbox centred on aperture centre
offsetY = (apertureTop - strip) - b.top * drawH                // bbox top == strip top
```

Rendering: keep the existing two-window clip architecture (aperture oval under `FrameLayer`,
strip rect over it — `WesalComponents.kt:340–354`, `:355–405`) but replace
`ContentScale.Crop`/`TopCenter` inside `PopOutPhotoLayer` with one `AsyncImage` using
`ContentScale.None` and a `graphicsLayer { translationX/Y; scaleX = scaleY = scale }` (or
`Modifier.offset` + explicit `size(drawW, drawH)`), driven by the computed transform — both windows
then show the same transformed rendering, so the figure stays coherent across the ring.
Gate the strip window on **verified alpha bounds** (not on the flag alone) so an opaque photo can
never leak a rectangular slice over the frame (Risk R6).

Non-cutout framed photos keep today's path untouched (full-canvas Crop, `:500–540`).

### 2.4 Performance guards

- Analysis bitmap ≤ 128 px side, single pass, runs inside Coil's transformation thread pool
  (already background); ≤ 16 K pixel reads per URL, once per URL per process (LruCache 512, same
  size as the existing boolean cache).
- Skip analysis when: no active frame AND `isCutout == false` AND no neon styling needs it;
  drawable is not a `BitmapDrawable` (animated GIF/WebP — Coil skips transformations for animated
  drawables anyway; guard the cast like the current probe does).
- No new network or disk I/O; the transformation reuses the avatar's own decode.
- List rows: first bind may paint one frame with the legacy fit, then flip — identical behaviour
  to today's `detectedCutout` flip; rows bound after the first analysis are synchronous from cache.

---

## 3. Glow backing inside the frame

### 3.1 Where each frame's glow colour already comes from (it already follows the frame)

`ResolvedFrame.glow: Color` (`core/util/WesalFrameLibrary.kt:58–69`), resolved per `frameId`:

| Frame kind | Colour source | Citation |
|---|---|---|
| Royal ADMIN (`wesal_admin_golden`) | `frame_library/wesal_admin_golden` doc `glowColor` override, else **`Color(0xFFFF3B1F)`** (red-orange, the crest's own colour) | `WesalFrameLibrary.kt:271–272` |
| Built-in (cust_*/admin_*) | `glowOf()`: doc `glowColor` → `WesalFrameCatalog.builtinGlow[id]` = the spec's `accentColorHex` → fallback `0xFFFFC107` amber | `WesalFrameLibrary.kt:220–223`; `WesalFrameCatalog.kt:290–303, 415` (e.g. cust_01 gold `0xFFFFD54F`, admin_39 red `0xFFFF1744`) |
| Uploaded/custom | doc `glowColor` (admin-set; parsed `WesalFrameLibrary.kt:158`, written by the admin glow path `:471, :492`, `setGlow(frameId, intensity, speed)` `:554`) | as cited |

Per-frame intensity/speed (§5.8) ride along: `ResolvedFrame.glowIntensity` (0..1) /
`glowSpeed` (0.5..2), consumed in `WesalAvatar` at `WesalComponents.kt:146–149`.

`WesalAvatar` already selects `avatarGlowColor = activeFrame.glow` when a frame is worn
(`WesalComponents.kt:135–142`; the user's neon preset is second priority) and already draws an
**outer** halo behind the whole container with it (`drawBehind` radial gradient,
`WesalComponents.kt:413–445`, alpha scaled by `glowIntensity` and the pulse animation).

### 3.2 What is wrong today

The **in-aperture** disc is not a glow: radial gradient from `innerBackdropColor × 0.30` to
`0xFF080708` (`WesalComponents.kt:450`, `:466–479`) — a dark tint that reads as flat black. The
reference composite instead has a *luminous* radial glow in the frame's colour inside the circle
(bright red core behind the man, deepening to near-black at the rim). There is also a leftover
special case hardcoding the disc colour for `admin_39` (`WesalComponents.kt:450–451`,
`0xFFFF1744`) which duplicates what `ResolvedFrame.glow` already yields for that frame.

### 3.3 Design — luminous opaque disc in the frame's colour

Replace the framed branch of the disc gradient (`WesalComponents.kt:466–479`) with a 3-stop
radial gradient built **only** from `avatarGlowColor` (so it follows the frame automatically —
change frame → `resolve()` returns a new `glow` → disc recolours, zero extra plumbing):

```
core  = lerp(glow, White, 0.22) at alpha 1, brightness scaled by (0.45 + 0.55 * glowIntensity)
mid   = glow × 0.55 (alpha 1)                       at radius 0.55
rim   = glow × 0.10 → 0xFF080708 (alpha 1)           at radius 1.0
centre = aperture centre, shifted up slightly (0.46 × aperture height) to sit behind the head/torso
radius = aperture radius × 1.0 (disc is already clipped to the aperture circle)
```

- **Opacity invariant (non-negotiable): every stop keeps alpha = 1.** The disc remains a fully
  opaque backing — the cover/background can never show through the frame's opening (the round-2
  requirement). Only the *brightness distribution* changes: luminous core → dark rim, instead of
  uniformly dark.
- **Adjustability the owner asked for** ("add/adjust a glow behind the photo"):
  - Per frame (admin): the existing `glowColor` + `glowIntensity` controls already feed this disc —
    `glowIntensity` becomes the disc's core brightness as well as the outer halo's alpha. No new
    fields needed. `glowSpeed` already animates the halo; optionally let animated frames breathe
    the disc core with the existing `animAlpha` (same tween, no new animation plumbing).
  - Per user: the crop editor already previews exactly this idea — `CropActivity` draws a radial
    glow behind the cutout using `EXTRA_GLOW_COLOR`, which `ProfileScreen` fills from the active
    frame's glow (`profile/ProfileScreen.kt:471–475`; preview toggle in CropActivity's bg-removed
    state). That glow is **preview-only** today. The render-time disc above makes the preview
    honest. A user-level colour override (reuse `NeonColorPreset` when the frame has no explicit
    `glowColor`) is a possible phase 2 — note today's precedence is frame-first
    (`WesalComponents.kt:135–138`), so a user override must slot in *below* an explicit frame
    colour and *above* the builtin default to respect "the glow follows the frame".
  - Remove the `admin_39` hardcode (`:450–451`) and let its catalog accent (`0xFFFF1744`) flow
    through the same gradient.
- **Frames without a defined colour:** the resolution chain already always terminates in a
  colour — builtin accent, else `0xFFFFC107` gold (`WesalFrameLibrary.kt:221`), ADMIN default
  `0xFFFF3B1F`. Uploaded frames whose doc has `glowColor == 0` currently land on the gold
  fallback. Better than a fixed default: derive it **once, at admin upload time**, from the frame
  artwork itself (the library already decodes frame bitmaps when cleaning uploads,
  `WesalFrameLibrary.kt:610, 633`) — saturation-weighted average of opaque pixels → store as the
  doc's `glowColor`. Never derive from the *photo*: the glow must follow the frame, not the person.
  No androidx.palette dependency exists in the codebase today (verified by grep) — a hand-rolled
  average over a ≤128 px downsample is ~20 lines and unit-testable.

---

## 4. Settings account card — avatar over the cover

### 4.1 Current layout (exact)

`settings/SettingsScreen.kt:606–731` ("User Profile Card"): a `Surface` → a single
`Box(Modifier.fillMaxWidth())` containing:

- cover `AsyncImage` with `Modifier.matchParentSize()` (`:619–624`) + lightened scrim
  (`:625–645`, alphas 0.18/0.45/0.72 after the round-2 fix) — the cover fills the **entire card**,
  whose height is driven by the content below;
- QR / edit `IconButton`s overlaid at the top corners (`:647–663`);
- a centred `Column` (`:664+`) with `WesalAvatar` size **76 dp** (`:665–678`,
  `isCutout = user?.photoRemovedBg == true` at `:671`), then name row, ID line, username.

Because the avatar (framed footprint 76 × 1.38 ≈ 105 dp) is a sibling drawn *inside* the same box
as the cover, it sits on top of the cover's centre — in the owner's screenshot, directly over his
face in the cover photo, and the scrim further washes the cover out.

### 4.2 ProfileScreen pattern to copy

`profile/ProfileScreen.kt:585–741`: parent `Box(fillMaxWidth, contentAlignment = BottomCenter)`
containing a `Column { cover Box (16:9, :590–697); Spacer(160.dp) (:698) }` and the avatar `Box`
aligned `BottomCenter` (`:701–741`, avatar 118 dp at `:710–723`). The framed avatar's ~163 dp
footprint lives almost entirely in the 160 dp band **below** the cover, with only a small
deliberate overlap of the cover's bottom edge (§5.1 comment at `:694–697`).

### 4.3 Minimal change for Settings

Keep the card a compact header; only restructure its interior:

1. Replace the single `Box` with a `Column`:
   - **Cover strip**: `Box(Modifier.fillMaxWidth().height(120.dp))` — move the existing cover
     `AsyncImage` (change `matchParentSize()` → `fillMaxSize()`), the scrim (now confined to the
     strip; it can return to a slightly stronger bottom stop since no text sits on the cover any
     more), and the QR/edit buttons (unchanged, `:647–663`) into it. Clip the card's top corners
     (the Surface's 18 dp shape already clips children only if `clip` is set — add
     `.clip(RoundedCornerShape(topStart = 18.dp, topEnd = 18.dp))` on the strip).
   - **Avatar band**: the existing avatar+name+ID `Column` (`:664–731`) moves *below* the strip,
     pulled up with `Modifier.offset(y = (-30).dp)` (or negative top padding) for the same slight
     overlap ProfileScreen has, on the plain `palette.surface` background — no scrim needed behind
     the text any more, which also removes the legibility hack.
2. `onOpenProfile` clickable, `showAccountsDialog` switch button, and all state stay untouched —
   this is a pure layout move of existing nodes; no ViewModel or repository changes.
3. Card height grows by roughly the avatar band (~40–60 dp net). It is the first item of the
   settings `LazyColumn` (`:592+`), so nothing else reflows.

`UserProfileDetailScreen` already follows the ProfileScreen pattern (spacer fix landed in round 2)
and needs no change.

---

## 5. Risks and unit-test plan

### Risks

- **R1 — False-positive cutouts.** Photos with an alpha channel but no real transparency cutout
  (PNG screenshots, sticker borders) could trigger pop-out. Mitigations: verdict thresholds in
  §2.1 (≥ 2 % transparent AND bbox ≤ 92 % of canvas AND transparency reaching the canvas edges);
  treat `photoRemovedBg` as a prior that *lowers* the required evidence, never as the sole gate
  for the over-frame strip.
- **R2 — Feathered edges.** ML Kit alpha ramps (1–254) make the bbox threshold-sensitive.
  Threshold 32 + 2 % layout padding keeps hair/shoulders intact; a too-large threshold visibly
  eats hair — covered by the threshold unit tests below.
- **R3 — Animated avatars.** GIF/WebP animations: Coil skips transformations for animated
  drawables and the analysis would see frame 0 only. Guard: apply the transformation path only
  for static bitmaps; animated avatars keep today's rendering.
- **R4 — One-frame flicker on first bind.** Bounds arrive async → one recompose (same pattern as
  today's `detectedCutout` flip). The LruCache bounds cache makes all later binds synchronous;
  chat-list scrolling reuses cached bounds.
- **R5 — Memory.** The transformation returns the input bitmap (no extra full-size copy); the
  analysis copy is ≤ 128 px. Cropped-bitmap output (if the §2.2 crop-time trim is also adopted)
  is *smaller* than today's 640×640 canvas.
- **R6 — Rectangular leak over the frame.** The strip window draws *over* the frame artwork; for
  a truly transparent cutout it contains only person pixels, but a false positive would show a
  photo rectangle over the crest. Gate the strip on verified alpha bounds (§2.3), never on the
  flag alone.
- **R7 — Crop-time trim changes the stored asset.** A tight canvas also improves rendering in
  older app versions (their full-canvas Crop now fits the person). Keep the 2–3 % safety margin
  so legacy Crop/TopCenter never clips hair. No data migration needed either way.
- **R8 — Settings card growth.** ~40–60 dp taller first item; verify the QR/edit hit areas after
  the move and that the strip's rounded-corner clip doesn't clip the frame's pop-out strip — the
  avatar band is *outside* the strip, so a framed cutout's head strip renders over the card
  surface, not over the cover strip; confirm visually that the −30 dp overlap doesn't push the
  head strip into the cover photo (it will overlap the cover's bottom edge slightly, like
  ProfileScreen — acceptable and intended).
- **R9 — Glow disc brightness.** A luminous core behind a *normal* (opaque) photo is invisible
  (the photo covers the disc) — the glow only shows around cutouts and through semi-transparent
  edges, which is exactly the composite look. No risk to normal photos; do not "fix" this by
  shrinking normal photos.

### Unit tests (pure JVM, `app/src/test` — pattern exists: `CoreDomainUnitTest.kt`,
### `WesalLogicUpgradesTest.kt`; CI runs them via `build-apk.yml`)

- **`AlphaBoundsTest`** (synthetic `IntArray` grids, no Android classes):
  full-opaque → bbox = full canvas, `transparentFraction = 0`, `isCutoutBounds = false`;
  centred person (transparent border) → exact expected fractions; transparency on one side only →
  one-sided bbox; all-transparent → `null`; single opaque pixel → degenerate bbox clamped to a
  minimum size; pixels with alpha 1–31 treated as transparent at threshold 32, alpha 32 counted
  opaque; non-square canvas (e.g. 200×100) → fractions normalised per-axis.
- **`FramedCutoutLayoutTest`** (royal geometry: S = 1000, cyF = 0.396, dF = 0.496, stripF = 0.10):
  composite-like bbox (person = 90 % of canvas) → scale ≈ aperture/bboxWidth, bbox top lands
  exactly at `apertureTop − strip`, bbox horizontally centred; tall full-body bbox → height guard
  clamps scale to `maxPersonH`; bbox = full canvas → transform degenerates to the legacy
  Crop/TopCenter result within 1 px (no regression for normal photos routed through the same
  math); very small bbox (person 20 % of canvas) → scale-up capped so draw size stays finite and
  offsets keep the bbox inside the container horizontally.
- **`GlowStopsTest`** (extract the disc-stop computation into a pure helper taking ARGB longs):
  every stop's alpha == 0xFF for intensity ∈ {0, 0.5, 1} (the cover-show-through regression
  test); stops are monotonically darkening core → rim; intensity 0 yields a near-flat dark disc
  (≤ today's brightness), intensity 1 yields core luminance > glow luminance (the lightened core);
  ADMIN default `0xFFFF3B1F` and cust_01 gold `0xFFFFD54F` produce hue-preserving stops.
- **Property test** (parameterised/random bboxes): for any valid bbox, the transformed bbox top
  == `apertureTop − strip` ± 1 px and transformed bbox width == aperture diameter ± 1 px whenever
  the height guard does not engage; when it does engage, height == `maxPersonH` ± 1 px.

---

## Appendix — evidence index

- Renderer: `presentation/components/WesalComponents.kt` — signature/detection `:106–128`,
  glow pick `:135–149`, geometry `:190–214`, clip shapes + pop-out layer `:340–405`, outer halo
  `:413–445`, backing disc `:450–489`, normal photo branch + probe `:500–540`.
- Caches: `presentation/components/WesalImageModel.kt:13–51`.
- Flag writers: `data/repository/UserRepositoryImpl.kt:785–801, 887–900`; parser `:175`;
  model `domain/model/WesalModels.kt:270`.
- Encoder/alpha: `data/repository/ImageEncode.kt:68–159, 186–214`.
- Crop: `crop/CropActivity.kt:122–137` (output + `EXTRA_BG_REMOVED`), `:874–878` (640×640
  viewport crop, no trim); `media/AvatarCropHelper.kt:40–45` (verdict accessor, unused by
  ProfileScreen); `profile/ProfileScreen.kt:460–466` (launcher drops the verdict),
  `:471–475` (frame glow passed as crop preview colour).
- Frames/glow: `core/util/WesalFrameLibrary.kt:35–88` (FrameDoc/ResolvedFrame),
  `:158` (glowColor parse), `:220–223` (glowOf chain), `:246–280` (ADMIN resolution, default
  glow `0xFFFF3B1F`, aperture 0.396/0.496), `:554` (setGlow); `core/util/WesalFrameCatalog.kt:290–303`
  (spec incl. accentColorHex), `:326+` (cust_01 gold), `:415` (builtinGlow map).
- Layouts: `profile/ProfileScreen.kt:585–741`; `settings/SettingsScreen.kt:592–731`
  (card `:606`, cover `:619–645`, avatar column `:664–731`).
