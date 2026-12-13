# FIXLOG R7 — Cover treatment: blurred ghost backdrop REMOVED (owner rejection)

**Date:** 2026-11-27 · **Scope:** cover rendering only, 3 files, no other behaviour touched.
**Verification:** static only (no Android SDK on this machine) — brace/paren/bracket
balance 0 in all 3 files (string/comment-aware check), no duplicate imports, no
remaining `.blur(`/`.scale(` call sites, removed imports confirmed unused elsewhere.

## Owner's complaint (from his current-build screenshots)

The cover must be good, CLEAR and fully apparent. The blurred enlarged copy of the
cover must NOT appear as a background around/behind the personal-photo area. If the
cover needs enlarging to fill its band, enlarge it — just no ghost/blur background
(«خلفيه صوره شخصيه» — the side pillars in his Settings card screenshot were the
blurred copy showing around the Fit image).

## Before (rounds 4–6 treatment, all three surfaces)

Three layers inside the cover band:
1. `AsyncImage` — the same cover, `ContentScale.Crop`, `Modifier.scale(1.15f).blur(24.dp)`
   (the blurred ghost backdrop filling the band);
2. a scrim `Box` — `palette.background.copy(alpha = 0.35f)` over the whole band;
3. `AsyncImage` — the cover again with `ContentScale.Fit` on top (whole image visible,
   letterboxed over the ghost backdrop — the side pillars the owner rejected).

## After (round 7, identical on all three surfaces)

ONE `AsyncImage` per band:
- `contentScale = ContentScale.Crop` — fills the band edge-to-edge (this is the
  "enlarge it if needed" the owner explicitly allowed);
- `alignment = Alignment.TopCenter` — crop is biased to the TOP of the image, so a
  portrait cover enlarged into a wide band keeps the head/face at the top instead of
  centre-cropping it away;
- NO backdrop layer, NO scrim/gradient wash;
- the image is `fillMaxSize()` inside the same clipped band Box as before, so no
  cover pixels can render outside the band; the area behind/below the framed avatar
  is the plain surface colour (unchanged code — avatar block + gap untouched).

## Per surface

### `profile/ProfileScreen.kt` (own profile, 16:9 band)
- Removed: blurred Crop `AsyncImage` (was `.scale(1.15f).blur(24.dp)`), the 0.35 scrim
  `Box`, and the `ContentScale.Fit` `AsyncImage`.
- Added: single Crop/TopCenter `AsyncImage` over `wesalImageModel(coverPreview)`.
- Removed now-unused imports `androidx.compose.ui.draw.blur` / `.draw.scale`
  (each had exactly one call site — the deleted backdrop).
- Preserved: band Box (aspect 16:9, rounded clip, `surfaceElevated` placeholder
  background), tap-to-change clickable on the band, empty-cover placeholder
  (Wallpaper icon + hint), the TopEnd action row (add-photo / download-to-gallery /
  delete), avatar fully below with its gap, header comment updated to the round-7 spec.

### `profile/UserProfileDetailScreen.kt` (other-user profile, 16:9 band)
- Same three-layer stack removed; single Crop/TopCenter `AsyncImage` added.
- The fullscreen-viewer tap (`clickable { fullscreenMediaUrl = target.coverUrl }`)
  moved from the deleted Fit image onto the single Crop image — preserved.
- Removed the same two unused imports.
- Preserved: `showCover`/`hideCoverPhoto` privacy gates, the hidden/empty-cover
  placeholder (Lock/Wallpaper over the Box's pre-existing brand gradient — that
  gradient is the placeholder background, not cover pixels, and only shows when no
  cover is displayed), the download-cover Surface button, the 20.dp gap + avatar below.

### `settings/SettingsScreen.kt` (account card, 120.dp band)
- Same three-layer stack removed (incl. the round-6 comment block documenting the
  earlier gradient removal); single Crop/TopCenter `AsyncImage` added.
- Removed the same two unused imports.
- Preserved: band Box (120.dp, top-rounded 18.dp clip), the QR (TopStart) + Edit
  (TopEnd) overlay buttons inside the strip, card tap → profile, avatar band fully
  below the strip with its 14.dp gap on the plain card surface.

## Notes
- A shared composable was NOT extracted: after this change each surface's cover is a
  single `AsyncImage` with identical parameters, but each sits in a differently-shaped
  band (16:9 vs 120.dp, different placeholder/button overlays and click targets), so
  extraction would add indirection without removing real duplication. The treatment
  itself (Crop + TopCenter, no backdrop/scrim) is now identical across the three.
- Nothing staged or committed (parent reviews and pushes).
