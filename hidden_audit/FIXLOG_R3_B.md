# FIXLOG — Round 3, Impl B (framed avatar: alpha-aware fit, glow disc, Settings card, crop source fix)

Date: 2026-11-27. Base: HEAD 6a02bef + design in hidden_audit/ROUND3_AVATAR.md (§§2–5).
Static-code level only (no Gradle in this VM); CI is the compile gate. All test expectations
were additionally validated by re-implementing the three pure algorithms in Python and
running every test scenario through them — all matched exactly.

## Files changed (7 edited, 3 new core, 3 new tests)

Edited: `presentation/components/WesalComponents.kt`, `presentation/components/WesalImageModel.kt`,
`settings/SettingsScreen.kt` (account card only), `profile/ProfileScreen.kt` (crop passthrough only),
`crop/CropActivity.kt`.
New: `core/util/AlphaBounds.kt`, `core/util/FramedCutoutLayout.kt`, `core/util/FrameGlowDisc.kt`.
Tests: `app/src/test/.../AlphaBoundsTest.kt`, `FramedCutoutLayoutTest.kt`, `GlowStopsTest.kt`.

## 1. AlphaBounds pure core — `core/util/AlphaBounds.kt` (report §2.1)

- `AlphaBounds(left, top, right, bottom, transparentFraction)` — canvas fractions, per-axis
  normalised; `width/height/area` derived; `padded(f)` expands + clamps to the canvas.
- `analyzeAlphaBounds(pixels, w, h, alphaThreshold = 32)`: single pass; opaque = alpha >= 32
  (ML Kit feathering rides 1..254; 32 keeps the box on the solid body, layout adds pad back).
  Returns null only for no-opaque-pixels / invalid input; a fully opaque image returns the
  full-canvas box with transparentFraction 0 (the report's §5 test expectation; §2.1's "null
  for fully opaque" is observably equivalent downstream — the cache stores NOT_A_CUTOUT for
  it either way). Degenerate boxes are expanded symmetrically to >= 2% per axis so the
  layout scale stays finite.
- `isCutoutBounds`: transparentFraction >= 0.02 AND area <= 0.92 (rejects mere alpha-channel
  photos). `AlphaBounds.NOT_A_CUTOUT` sentinel (transparentFraction = -1) marks
  "analysed, not a cutout" in the cache.

## 2. Bounds cache + Coil transformation — `WesalImageModel.kt` (report §2.2)

- `alphaBoundsCache: LruCache<String, AlphaBounds>(512)` keyed by `wesalImageCacheKey(url)`,
  next to the existing boolean cutout cache; negative results stored as the sentinel, so
  each URL is analysed at most once per process.
- `computeBitmapAlphaBounds(bitmap)`: downsamples a copy to <= 128px side, extracts pixels,
  returns measured bounds iff `isCutoutBounds`, else the sentinel.
- `AlphaBoundsTransformation` (`cacheKey = "wesal_alpha_bounds:v1"`): publishes the verdict
  into the cache and returns the input bitmap UNMODIFIED. Coil hands transformations a
  software bitmap, so Cause A.3 of the report (corner probe dying on hardware bitmaps for
  static frames) disappears by construction. Coil skips transformations for animated
  drawables -> GIF/WebP avatars keep legacy rendering (report risk R3).
- Fallback: `WesalAvatar.onPhotoLoaded` also analyses the delivered bitmap when the cache
  has no entry yet (covers a first load that raced the transformation), via
  `analyzeAndPublishBitmapBounds` (runCatching-guarded).

## 3. WesalAvatar rendering — `WesalComponents.kt` (report §§2.3, 3.3, 2.4)

- New state: `detectedBounds` (seeded synchronously from the bounds cache) and
  `photoBitmapSize` (decoded bitmap's aspect, recorded in onSuccess).
- `verifiedBounds = detectedBounds?.takeIf { isCutoutBounds(it) }` is the ONLY evidence
  allowed to drive the new fit and the head strip. `framedCutout` (aperture window) now
  opens for verified bounds OR the legacy flag; before bounds/aspect are known, the legacy
  full-canvas PopOutPhotoLayer covers the first frame(s), then flips — the report's R4
  pattern, synchronous on all later binds via the cache.
- `cutoutTransform` from `FramedCutoutLayout.compute(...)` with the frame's own aperture
  fractions (royal 0.396/0.496) and strip fraction 0.10: person width == aperture diameter,
  bbox top at apertureTop - strip, height guard caps person height at
  aperture + strip + 0.35 x aperture, bbox horizontally centred. New `BoundsPhotoLayer`
  keeps the two-window clip architecture (aperture oval under the frame, strip rect over
  it) but places ONE bitmap by the transform (`Modifier.offset(IntOffset)` + explicit
  dp size, `ContentScale.FillBounds` — exact, since drawW/drawH derive from the bitmap's
  own aspect). The strip window renders ONLY when a transform exists (verified bounds).
- Pop-out requests use memory key `imageCacheKey + "#popout"` (report §1 secondary note:
  no more cross-size cache collision with the square normal-branch request).
- The transformation is attached to all three framed photo requests (normal branch +
  both pop-out layers).
- Perf: `allowMotion = size >= 72.dp` — small list avatars create NO
  `rememberInfiniteTransition` at all (frame pulse/rotation AND the icon pulse/tilt are
  gated); profile/settings/detail sizes keep full motion. All avatar/frame/icon requests
  in this file set `.crossfade(false)` (verified: 6/6 builders). NOTE: the global
  ImageLoader default in `WesalApplication.kt` still sets `crossfade(true)` — that file
  is outside this batch's ownership; every avatar request overrides it per-request, so
  avatars are unaffected. Flagging for the parent in case they want the default removed.

## 4. Glow backing disc — `core/util/FrameGlowDisc.kt` + WesalComponents (report §3.3)

- Pure helper `FrameGlowDisc.discStops(glowArgb: Long, intensity: Float)` -> 3 ARGB stops:
  core = lerp(glow x 0.30, lerp(glow, white, 0.22), intensity) — intensity 0 reproduces
  the OLD disc core exactly, intensity 1 is the luminous lightened core;
  mid = glow x (0.16 + 0.39 x intensity) (glow x 0.55 at full intensity), at radius 0.55;
  rim = lerp(0xFF080708, glow x 0.10, 0.35). EVERY stop is forced alpha 0xFF — the
  cover-show-through invariant is now unit-tested.
- The framed disc in WesalAvatar is drawn with these stops via drawBehind + radial
  gradient (centre at 0.46 x aperture height, radius = aperture radius), replacing the
  flat near-black 2-stop background.
- The `admin_39` hardcode is REMOVED: the disc colour is `activeFrame.glow` from
  `WesalFrameLibrary.resolve()` (catalog accent `0xFFFF1744` for admin_39 flows through
  the same path), so changing the frame recolours the glow automatically; per-frame
  `glowIntensity` (§5.8) drives the core brightness. (The report's optional upload-time
  dominant-colour derivation for uploaded frames was NOT implemented — it lives in
  WesalFrameLibrary, outside this batch's files; uploaded frames keep the existing gold
  fallback from resolve().)

## 5. Settings account card — `SettingsScreen.kt` (report §4.3)

Pure layout move of existing nodes (no state/ViewModel changes; brace structure verified
by a matcher script):
- Card interior is now a `Column`: a 120dp cover STRIP on top (cover AsyncImage with
  `fillMaxSize()` instead of `matchParentSize()`, the existing lightened scrim confined
  to the strip, QR/edit buttons inside the strip, top corners clipped to the card's
  18dp shape), then the avatar+name+ID+phone+bio column BELOW it with
  `Modifier.offset(y = (-30).dp)` for the ProfileScreen-style slight overlap, on the
  plain surface (no scrim behind the text any more). `onOpenProfile` click, the account
  switch button, and all content are untouched.

## 6. Source fixes (report §2.2 point 3)

- `ProfileScreen`: the crop launcher now captures `AvatarCropHelper.isBackgroundRemoved(result.data)`
  into `pendingCropBgRemoved` and passes it through the preview confirm into
  `ProfileViewModel.saveImages(..., bgRemoved = ...)` (new parameter, reset on
  confirm/recrop/cancel) — EXTRA_BG_REMOVED is no longer dropped. Scope note: the
  repository interface (`updateProfileImages(photoUri, coverUri)`, another batch's file)
  has no flag parameter, so the repository writer still derives `photoRemovedBg` from
  its own alpha probe of the saved file; the two now always agree because CropActivity
  writes a transparent PNG exactly when the verdict is true and its output is trimmed
  (probe samples see the transparency). Wiring the final hop needs a repository
  signature change — flagged for the parent.
- `CropActivity`: the confirm handler trims a background-removed avatar (never covers /
  wallpapers) to its measured alpha bounds + 3% margin BEFORE scaling, via a new
  `trimBitmapToAlphaBounds` (<=128px analysis with the shared core). The trimmed bitmap
  is scaled aspect-preserved into the 640x640 box (a tall full-body cutout is not
  squashed into a square — deliberate refinement of the report's "scale to 640x640";
  stored assets stay person-tight and undistorted, and old app versions' full-canvas
  Crop also benefits, report R7).

## 7. Unit tests (pure JVM, existing CoreDomainUnitTest pattern)

- `AlphaBoundsTest` (9 tests): full-opaque, centred person (exact fractions), one-sided
  transparency, all-transparent -> null, single-pixel degenerate clamp, alpha 31 vs 32 at
  threshold 32, non-square per-axis normalisation, verdict thresholds + sentinel,
  padded() expansion/clamping, invalid input.
- `FramedCutoutLayoutTest` (6 tests) on royal geometry (S=1000, 0.396/0.496, strip 0.10):
  composite-like person lands (top == apertureTop - strip, width == aperture, centred),
  full-body height guard (height == 769.6px cap), full-canvas degenerate placement,
  small-person scale-up capped + centred, default-padding invariants, non-square source.
- `GlowStopsTest` (6 tests): alpha == 0xFF for every stop x 5 glows x 5 intensities,
  monotonic core->rim darkening, intensity 0 == old glow x 0.30 core, intensity 1 core
  brighter than the glow, hue/channel-order preservation for ADMIN red 0xFFFF3B1F and
  cust_01 gold 0xFFFFD54F, core luminance monotonic in intensity.

## Static verification

- Brace/paren/bracket balance = 0 on all 11 edited/new files (string/comment-stripped scan).
- Greps: `admin_39` hardcode gone from WesalComponents; no `crossfade(true)` anywhere in
  presentation/components; transformation/cache symbols referenced consistently.
- Settings card nesting re-verified with a brace matcher (strip closes inside the card
  Column; avatar band column, card Column, Surface, item all close in order).
- All numeric test expectations cross-validated in Python against the algorithm
  semantics (see header). CI (build-apk.yml) remains the compile + test gate.

## Deviations / notes for the parent

1. analyzeAlphaBounds returns a full-canvas box (not null) for fully opaque input —
   matches the report's own §5 test bullet; downstream behaviour identical (sentinel).
2. CropActivity trimmed output is aspect-fit into the target box instead of force-scaled
   to exactly 640x640 (avoids squashing tall cutouts).
3. ProfileScreen verdict passthrough stops at ProfileViewModel.saveImages — the final
   hop into the user doc needs a repository interface change (not this batch's files).
4. WesalApplication's global Coil crossfade(true) default left as-is (not this batch's
   file); all avatar requests override it per-request.
5. Upload-time glow-colour derivation for uploaded frames (report §3.3, optional) not
   implemented — WesalFrameLibrary is outside this batch's files.
