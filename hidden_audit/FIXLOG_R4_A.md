# FIXLOG R4-A — Round-4 avatar fixes (per ROUND4_POPOUT.md)

Base: HEAD `751ebfe`. Scope: avatar verdict + pop-out geometry + aspect source +
DEBUG observability + Settings cover strip. No rules files touched; no tests touched
outside the avatar math (`AlphaBoundsTest`, `FramedCutoutLayoutTest`).

## 1) Verdict fix — the reason the owner's photo never popped out

**`core/util/AlphaBounds.kt`**
- `isCutoutBounds`: the round-3 total-area gate (`area <= 0.92`) is replaced with the
  report's per-axis margin gate: `transparentFraction >= 0.02` (new constant
  `AlphaBounds.MIN_TRANSPARENT_FRACTION`) AND (`width <= 0.97` OR `height <= 0.97`)
  (new constant `AlphaBounds.MAX_BOX_AXIS_FRACTION`). A tight head-and-shoulders
  cutout at ~0.94 area (box 0.94 × 1.00) now PASSES; a full-bleed photo near-full on
  BOTH axes still fails; the `NOT_A_CUTOUT` sentinel still fails by construction
  (transparentFraction = −1). Doc comment rewritten to record why.
- The gate is shared, so `CropActivity`'s source-side trim (its only other caller)
  now agrees with the render-side verdict on tight cutouts.

**`presentation/components/WesalImageModel.kt`**
- `computeBitmapAlphaBounds`: downsample is now UNFILTERED
  (`Bitmap.createScaledBitmap(..., filter = false)`) so bilinear edge-alpha averaging
  no longer inflates the measured box (~+3% area at 128px) past the gate.

## 2) Dynamic pop-out strip (ring behind the neck, not across the face)

**`core/util/FramedCutoutLayout.kt`**
- `compute()` no longer takes `stripFraction`. New constants: `HEAD_FRACTION = 0.30`,
  `CHIN_FRACTION = 0.22`, `MAX_STRIP_CONTAINER_FRACTION = 0.40`,
  `CROWN_MARGIN_CONTAINER_FRACTION = 0.02`.
- Algorithm: width-first scale → strip = 0.30 × width-first person height; if that
  exceeds 0.40 × container, chin alignment (0.22, capped) feeds the height guard
  instead; height guard re-derived as `aperture + strip + 0.35 × aperture` with the
  dynamic strip; if the guard clamps the scale, the strip is recomputed from the
  FINAL person height (still capped) so the ring stays behind the neck.
- `FramedCutoutTransform` gains `stripPx` = person strip + crown margin (0.02 ×
  container) — the exact height the renderer must use for the strip clip window, so
  feathered hair at the crown is never shaved by the window edge.

**`presentation/components/WesalComponents.kt`**
- `popOutStripClipShape` now uses `cutoutTransform?.stripPx` (was the fixed
  10%-of-container `popOutStripPx`); the shape is only rendered when a transform
  exists. Same transform still drives BOTH windows (aperture + strip) — invariant kept.
- Call site updated to the new `compute()` signature.

## 3) Aspect source — source bitmap dimensions, not the delivered drawable

**`WesalImageModel.kt`**
- New `CachedAlphaBounds(bounds, sourceWidthPx, sourceHeightPx)` record; the bounds
  cache (`LruCache<String, CachedAlphaBounds>`) and `get/putCachedAlphaBounds` now
  carry it. `analyzeAndPublishBitmapBounds` returns the record and publishes the
  analysed bitmap's own dimensions.
- `AlphaBoundsTransformation` publishes from its `input` bitmap (the decoded source)
  and its cacheKey is bumped to `wesal_alpha_bounds:v2`.

**`WesalComponents.kt`**
- `photoBitmapSize` (fed by the delivered drawable's intrinsic size — the legacy
  request's non-square box, aspect 0.832 for a square source) is DELETED, along with
  the now-unused `IntSize` import. `cutoutTransform` consumes
  `record.sourceWidthPx/sourceHeightPx`. State is now `detectedBoundsRecord`.
- The legacy `PopOutPhotoLayer` request is now SQUARE
  (`.size(innerPx + popOutStripPx)` instead of `.size(innerPx, innerPx + popOutStripPx)`)
  so the decode is no longer forced into the aperture-box aspect (report §3.1.3);
  `ContentScale.Crop` in that layer still does the window fitting.

## 4) DEBUG-only verdict logging

- `WesalImageModel.kt`: `logAlphaDecision` (tag `WesalAlpha`, `BuildConfig.DEBUG`
  gated — no logging in release) on every analysis outcome: CUTOUT (bounds +
  transparentFraction + source size), NOT_A_CUTOUT with reason (`no-alpha-channel`,
  `gate-rejected` with measured bounds/tf, `empty-bitmap`), and analysis failure.
- `WesalComponents.kt` (`WesalAvatar`): a `remember(url, record, path)` block logs
  once per decision change (tag `WesalAvatar`, DEBUG-gated): `path=BOUNDS` with
  bounds/source/strip/scale, or `path=LEGACY` with the exact fallback reason
  (`no-bounds-record`, `verdict-not-a-cutout (cached NOT_A_CUTOUT)`, `gate-rejected`,
  `verified-bounds-but-no-transform`).

## 5) Settings cover strip — report option (c)

**`settings/SettingsScreen.kt`** (account card, 120dp band)
- Was: single `ContentScale.Crop` centre-aligned image → portrait covers lost the face.
- Now: blurred (`Modifier.blur(24.dp)`, overscaled 1.15× so blur fade never uncovers
  the band edges) + darkened (45% background overlay) Crop copy as backdrop, with the
  FULL cover drawn on top at `ContentScale.Fit` — no part of the cover is ever cut.
  The existing legibility gradient and the QR/edit buttons are unchanged. On API < 31
  blur no-ops; the darkened backdrop + complete Fit cover still satisfy the requirement.
  New imports: `androidx.compose.ui.draw.blur`, `androidx.compose.ui.draw.scale`.

## Invariants verified

- Glow disc: untouched — `FrameGlowDisc` stops remain alpha 0xFF; the disc still
  renders under every framed avatar; cover still cannot show through the aperture.
- Same transform in aperture + strip windows; strip opens for VERIFIED bounds only
  (flag-only cutouts keep the legacy in-aperture path, which has no strip by design).
- `firestore.rules` untouched. Tests touched: only `AlphaBoundsTest` and
  `FramedCutoutLayoutTest` (avatar math).

## Test changes

**`AlphaBoundsTest.kt`**
- `verdictThresholds_rejectMarginalTransparencyAndOversizedBoxes` →
  `verdictThresholds_rejectMarginalTransparencyAndFullBleedBoxes`: the old
  "area > 0.92 ⇒ reject" case (0.96 × 0.96 box) now correctly PASSES (margin on both
  axes); rejection now asserted for a box > 0.97 on BOTH axes (0.98 × 0.98).
- NEW `tightCutout_areaAboveOldGateStillCutout`: box 0.94 × 1.00 (area 0.94 > old
  0.92 gate) passes; transposed case passes too.
- NEW `tightCutoutMeasuredFromPixels_passesVerdict`: synthetic 100×100 grid, person
  x 3..96 full height → measured width 0.94, tf 0.06 → cutout.
- NEW `nearFullBleedMeasuredFromPixels_rejectedByVerdict`: 98% box on both axes with
  tf 0.0396 (≥ 2%) → NOT a cutout.

**`FramedCutoutLayoutTest.kt`** — rewritten for the dynamic strip:
- Helper now asserts the round-4 invariant (`assertRingBehindNeck`): bbox-top −
  strip puts at least the top 30% of the person above the aperture top (equality in
  unclamped cases), and `transform.stripPx == 0.30 × personHeight + crown margin`.
- `compositeLikePerson_fillsApertureRingBehindNeck` (was `...HeadAtStripTop`).
- NEW `ownerTightCutout_wholeHeadAboveAperture`: 80% × 95% cutout; strip clears the
  full head (≥ 22% of person height above the aperture top).
- `tallFullBody_heightGuardClampsScale`: expected max person height now 1041.6
  (guard derived with the 372px dynamic strip, was 769.6 with the fixed strip).
- NEW `extremeFullBody_stripCapFallsBackToChinForGuard`: width-first strip 496px >
  40% cap → guard derived with chin strip 363.7 → person height 1033.3; window
  strip ≤ cap + crown.
- `fullCanvasBounds_placedByDynamicStrip` (offsetY now apertureTop − 0.30 × 496 = −0.8).
- `smallPerson_...`: expected max person height now 967.2 (guard with 297.6px strip).
- `defaultPadding_...`, `nonSquareImage_...`: landing assertions converted to the
  neck invariant + width/centre/aspect.

## Verification

- No JVM/Android SDK in this VM, so tests could not be executed here; instead every
  numeric expectation in `FramedCutoutLayoutTest` was recomputed by an independent
  Python simulation of the new algorithm — all 8 cases match exactly (scale, person
  width/height, above-aperture = 30% of person height, stripPx, guard values
  1041.6 / 1033.3 / 967.2, full-canvas offsetY −0.8). CI (GitHub Actions unit tests)
  remains the executing check.
- Static sweep: no remaining references to the old `compute(stripFraction=...)`
  signature, the old `putCachedAlphaBounds(key, bounds)` signature, `photoBitmapSize`,
  or `detectedBounds`; glow-disc code untouched.

## Files changed

- `WesalAndroid/app/src/main/java/com/wesal/messenger/core/util/AlphaBounds.kt`
- `WesalAndroid/app/src/main/java/com/wesal/messenger/core/util/FramedCutoutLayout.kt`
- `WesalAndroid/app/src/main/java/com/wesal/messenger/presentation/components/WesalImageModel.kt`
- `WesalAndroid/app/src/main/java/com/wesal/messenger/presentation/components/WesalComponents.kt`
- `WesalAndroid/app/src/main/java/com/wesal/messenger/settings/SettingsScreen.kt`
- `WesalAndroid/app/src/test/java/com/wesal/messenger/AlphaBoundsTest.kt`
- `WesalAndroid/app/src/test/java/com/wesal/messenger/FramedCutoutLayoutTest.kt`
