# REVIEW — Round 3, Pass 1, Domain B (framed avatar)

Base: HEAD `6a02bef` + round-3 working tree. Method: full diff read for all 11 domain
files, symbol/import audit against the codebase, hand-traced math (layout + glow +
alpha) and hand-traced 12 test assertions, string/comment-stripped brace/paren/bracket
scan (0 net on all 11 files). CI remains the compile gate.

## FIX APPLIED (1 — compile blocker)

- **WesalComponents.kt — missing `androidx.compose.ui.graphics.toArgb` import.**
  Line 579 calls `frameDiscGlowColor.toArgb()` (new round-3 code), but the file never
  imported the extension. Every other file in the codebase that calls `.toArgb()`
  (Theme.kt, ProfileScreen.kt) imports it. Without the import this is an unresolved
  reference and the build fails. Added the import next to the other graphics imports.

## Verified OK

- **AlphaBounds.kt** — single-pass analysis correct; threshold semantics (alpha >= 32
  opaque) match the tests; degenerate-box clamp centres correctly (traced the
  single-pixel case: box 0.495..0.515, centre 0.505 ✓); fully-opaque input returns the
  full-canvas box with fraction 0 (fixlog deviation #1, downstream-equivalent to null
  because `isCutoutBounds` is false and the caller stores the NOT_A_CUTOUT sentinel);
  `padded()` clamps to canvas ✓.
- **FramedCutoutLayout.compute — hand-verified on royal geometry** (S=1000,
  centreY 0.396, diameter 0.496 → apertureD 496, apertureTop 148, strip 100):
  composite-like bbox (0.05..0.95 × 0.02..0.98, 640²): scale 0.8611, person top lands
  at exactly 48 = apertureTop − strip, person width 496 = aperture, centred at 500 ✓.
  Owner-realistic bbox (person ≈55% of canvas width): the height guard engages
  (scale 1.4091 → 1.3361), person width 470 (≈95% of aperture), head still lands at
  exactly apertureTop − strip. **The guard clamps the uniform scale — it never
  squashes aspect** ✓. Full-canvas bbox degenerates sanely (canvas top at strip top,
  width == aperture, centred) ✓. The transform depends only on the bitmap's ASPECT
  (drawW = apertureD / b.width identically), so Coil decode-size differences between
  the legacy and bounds loads cannot destabilise it; the BoundsPhotoLayer onSuccess
  feedback loop is aspect-stable.
- **WesalImageModel.kt** — Coil 2.7 `Transformation` API used correctly
  (`override val cacheKey`, `suspend fun transform(input, size)`); returns the input
  bitmap unmodified; `android.util.LruCache<String, AlphaBounds>(512)` keyed by
  `wesalImageCacheKey(url)` — the SAME key WesalAvatar looks up (`imageCacheKey =
  remember(imageUrl) { wesalImageCacheKey(imageUrl) }`) ✓. Downsample ≤128px,
  `hasAlpha()` short-circuit, recycle discipline correct.
- **"#popout" suffix consistency** — PopOutPhotoLayer and BoundsPhotoLayer both use
  `imageCacheKey + "#popout"` for the pop-out requests; the bounds cache and all three
  `AlphaBoundsTransformation(imageCacheKey)` attachments use the plain key ✓.
- **State seeding** — `detectedBounds` seeded via `remember(imageUrl, cachedBounds)`
  (refreshes when the URL changes), updated from `onPhotoLoaded` when the
  transformation publishes mid-load; `photoBitmapSize` keyed on imageUrl, set only for
  intrinsic sizes > 0; layout is null (legacy rendering) until bounds AND aspect are
  both known ✓. Strip window is gated on `cutoutTransform != null` (verified bounds
  only) — the flag alone can no longer paint over the crest ✓.
- **Glow disc** — stops traced numerically for ADMIN red 0xFFFF3B1F and cust_01 gold
  at intensities 0/0.5/1: alpha is 0xFF in every stop at every intensity (both
  `scaleRgb` and `lerpRgb` force 0xFF000000) ✓; mid stop sits at
  `FrameGlowDisc.MID_STOP_FRACTION` = 0.55 ✓; the disc is drawn with `drawBehind`
  AFTER `.clip(CircleShape)` in the modifier chain, so it is confined to the aperture
  circle — no glow leaks outside the frame ✓; normal (non-cutout) photos render in
  the normal branch OVER the disc unchanged ✓. The `admin_39` hardcode is gone; the
  colour is `activeFrame.glow` from `resolve()` (falls back to the pre-existing
  backdrop colour), so changing frames recolours the disc ✓. One disclosed deviation
  from the report's §3 formula: intensity interpolates between the OLD dark core
  (glow ×0.30 at intensity 0) and the report's lightened core (at intensity 1, where
  it matches the report exactly, mid = glow ×0.55). Semantically sound for a §5.8
  intensity control (0 = glow off); accepted.
- **SettingsScreen account card** — diffed old vs new element by element: cover image,
  scrim (0.18/0.45/0.72, now confined to the 120dp strip), QR IconButton
  (`onOpenAccountShare`), Edit icon, WesalAvatar (76dp), name+badge, account-switch
  button (`showAccountsDialog = true`), ID line, phone line, bio — ALL present, all
  click handlers intact (card `onOpenProfile` included). Braces nest correctly
  (strip Box → card Column → Surface → item).
- **CropActivity trim** — gated on `preTrimHasAlpha` (bgRemoved verdict OR
  transparent corners) and explicitly never for MODE_COVER_16_9 / MODE_WALLPAPER ✓.
  A fully-opaque false positive returns a full-canvas box → `isCutoutBounds` false →
  `trimBitmapToAlphaBounds` returns null → legacy scaling untouched ✓. Trim uses the
  shared core on a ≤128px downsample, +3% padded box, coerced crop rect; trimmed
  output is aspect-fit into the 640×640 box (no squashing). Imports
  (analyzeAlphaBounds, isCutoutBounds, pre-existing max/roundToInt) ✓.
- **ProfileScreen passthrough** — `pendingCropBgRemoved` captured from
  `AvatarCropHelper.isBackgroundRemoved(...)`, threaded into
  `saveImages(..., bgRemoved = ...)` on the avatar confirm, reset on
  confirm/recrop/cancel; the other saveImages caller (cover) uses the default and is
  unaffected. (The ViewModel parameter is currently informational only — the
  repository re-derives the flag from its alpha probe; disclosed in FIXLOG_R3_B §6,
  behaviour-consistent because CropActivity now writes trimmed transparent PNGs
  exactly when the verdict is true.)
- **Tests — 12 assertions hand-traced, all pass**: FramedCutoutLayoutTest (all 6:
  composite, height guard, full-canvas degenerate, small-person, padded, non-square);
  GlowStopsTest (opacity at 5 glows × 5 intensities, monotonic darkening core→rim,
  intensity-0 core = glow ×0.30 ±1.5/channel, intensity-1 core brighter than the glow
  for both red and gold, channel-order hue preservation, core luminance monotonic in
  intensity); AlphaBoundsTest (centred person exact fractions 0.25/0.10/0.75/0.90 +
  tf 0.6, threshold boundary 31 vs 32, degenerate clamp, per-axis normalisation,
  verdict boundaries incl. area 0.9216 > 0.92 rejection, invalid input → null).
- **Perf gates** — `allowMotion = size >= 72.dp` gates both the frame
  infinite-transition and the icon pulse/tilt (the conditional `rememberInfiniteTransition`
  follows the same pattern round 2 already used for the frame transition; the branch
  depends only on the stable `size` parameter). All avatar/frame/icon requests in the
  file set `.crossfade(false)` ✓.

## Watch items (not fixed — cosmetic / pre-existing / out of scope)

1. Settings card: the avatar band's `offset(y = -30.dp)` does not reduce its layout
   height, so the card keeps ~30dp of empty surface at its bottom, and the 120dp
   cover strip renders even when the user has no cover (empty band with QR/edit
   buttons). Purely cosmetic; the report's design explicitly asked for the −30dp
   overlap.
2. `pendingCropBgRemoved` is set by the shared crop launcher for cover crops too and
   is only reset on the avatar paths — today it feeds only the informational
   `bgRemoved` parameter, so there is no behavioural impact; if the parameter is ever
   wired into the repository write, reset it in the cover confirm branch as well.
3. WesalApplication's global Coil `crossfade(true)` default remains (another batch's
   file); every avatar request overrides it per-request, so avatars are unaffected.

## Verdict

**READY** — one compile blocker found and fixed (toArgb import); math, glow opacity
invariant, cache-key plumbing, Settings card contents, crop-trim gating and all unit
tests verified by hand. Remaining confirmation is the CI build.
