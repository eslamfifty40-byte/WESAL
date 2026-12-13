# WESAL — Round-2 Review, Pass 1 of 2 — Domain B: Frames / Profile / Avatar / Admin-Frame UI

Date: 2026-11-27. Scope: round-2 diff vs commit `86b4e5b` for the frames domain.
Method: `git diff 86b4e5b` per file + full-context reads around hunks + cross-reference
greps (interface↔impl↔callers) + brace/paren/bracket balance scan (string/comment
stripped) on all 11 files: **0/0/0 everywhere**. Intent sources: FIXLOG_R2_FRAMES.md,
FIXLOG_R2_UPDATE.md. Static checks only; CI remains the compile gate.

## Verdict: READY — no defects requiring fixes were found in this domain.

No direct fixes were applied during this review (nothing met the "small, obvious
defect" bar). Watch items and residual risks are listed at the end.

## Per-file results

### OK — WesalFrameCatalog.kt
- `defaultCustomerFrame` ("all_customers") re-pointed to `R.drawable.wesal_frame_cust_01`
  (asset verified present in drawable-nodpi). The spec omits aperture overrides, so it
  inherits the data-class defaults 0.50 / 0.62 — **identical to cust_01's own spec**,
  so "all_customers" and "cust_01" render the same geometry. Royal 1536 asset and the
  ADMIN path untouched. `FrameCategory.OFFICIAL` added.

### OK — WesalFrameLibrary.kt
- `resolve(ADMIN_FRAME_ID)` now routes through the library-override doc: animated /
  animationStyle / glow / glowIntensity / glowSpeed / imageUrl all honour
  `frame_library/wesal_admin_golden`, with historical defaults (animated PULSE_GLOW,
  glow 0xFFFF3B1F, aperture 0.396/0.496) when no doc exists. The hardcoded
  `animated = true` is gone — the royal animation can finally be turned off.
- `pickerItems("ADMIN")` lists the crest first; the docs loop excludes ADMIN_FRAME_ID
  (no duplicate). `pickerItems("OFFICIAL")` = library uploads only (empty builtin list),
  upload prefix `off_x_` wired.
- Glow fields threaded end-to-end: FrameDoc parse (coerced 0..1 / 0.5..2, override
  flags via `contains`), ResolvedFrame, FramePickerItem at **all** construction sites,
  `setGlow()` merge write with builtin/existing-doc/ADMIN tagging (mirrors setAnimated).
- Master switch: `framesAnimationEnabled` snapshot state kept in sync by a dedicated
  config listener (`startConfigListener`, null-guarded, removed in `stop()`);
  `setFramesAnimationEnabled()` merge-writes only its own key + updatedAt.

### OK — WesalComponents.kt (WesalAvatar)
- ×1.07 aperture inflation removed; measured aperture used verbatim.
- **Pop-out math verified numerically**: virtual box (inner × inner+strip, offset
  `apertureOffsetY − strip/2`, centred) has its bottom edge exactly at the aperture
  circle's bottom and its top at apertureTop − strip; the oval clip
  (centre = container centre + apertureOffsetYPx, radius = innerPx/2) matches the
  photo disc's circle in container coordinates; the strip clip is
  [apertureTop − stripPx, apertureTop] × aperture width. Both windows render the
  **same** PopOutPhotoLayer (same box, same Coil size/key), so the figure is coherent
  across the seam. Zero-size safety: all px values `coerceAtLeast(1)`; strip top stays
  ≥ 0 for both shipped geometries (royal 0.048, generic 0.09 of container) and an
  off-box rect would clip harmlessly anyway — no crash path.
- `GenericShape { size, _ -> addOval/addRect }` confirmed correct against the official
  API: the constructor is `GenericShape(builder: Path.(Size, LayoutDirection) -> Unit)`
  — two value params, Path receiver — exactly as written.
- Framed backdrop is now a fully opaque dark radial gradient (glow colour ×0.30 →
  0xFF080708, alpha 1 at both stops) for cutout AND normal photos; unframed cutout
  rendering unchanged (`effectiveCutout = detectedCutout && activeFrame == null`).
- Perf: explicit Coil `.size()` on photo / frame overlay / icon / both pop-out draws;
  builtin frame artwork loads via Coil instead of full-decode `painterResource`;
  `allowHardware(false)` only for animated framed avatars; the corner-alpha probe is
  `runCatching`-wrapped and a failed probe neither crashes nor poisons the cache.
- State hygiene: all `remember`s unconditional; `detectedCutout` keyed on
  (imageUrl, isCutout, cachedCutout); local @Composable helpers capture only locals
  declared before them.

### OK — ProfileScreen.kt
- Header: spacer 64→160dp, avatar 136→118dp (§5.1) — framed footprint ≈163dp, cover
  clearly visible.
- "إطاري" picker: lists `grantedFrameIds ∪ {current frame}` + "بدون إطار" only
  (never the library); selection → `ProfileViewModel.applyMyFrame()` →
  `UserRepository.setOwnFrame` (interface + impl + caller chain verified). Check icon
  only on the worn frame. Icons used (Image, CheckCircle) are covered by the file's
  `material.icons.filled.*` wildcard import.
- §6.4: "Copy ID" copies `user.numericId` only, with an explanatory toast when the
  numeric ID is not yet assigned.

### OK — UserProfileDetailScreen.kt
- Same header geometry as own profile (160dp spacer, 118dp avatar). Nothing else touched.

### OK — AdminVerificationScreen.kt
- OFFICIAL tab (modeTab 5) wired through tab row, grid, duration row and the upload
  category mapping (`5 -> "OFFICIAL"`).
- Picker thumbnails: Coil `ImageRequest.size(192)` in both grids (global picker +
  frame dialog), `size(128)` for the 40dp banner thumb; `painterResource` full-decode
  branches removed. `remember(item.id, item.imageUrl, item.resId)` sits inside
  LazyGrid item content — legal, per-item composition.
- Master animation switch: reads `WesalFrameLibrary.framesAnimationEnabled`
  (snapshot state → recomposes), writes via `setFramesAnimationEnabled` from an
  unconditionally-declared `rememberCoroutineScope`. No duplicate context vals
  (`localCtx` once, `pickerCtx` nested in the dialog block).
- §5.8 glow sliders in the frame item menu call `WesalFrameLibrary.setGlow` with
  coerced ranges; state keyed by item id.
- App-update card (Impl D): draft state re-seeded via `remember(appUpdateConfig)`;
  `AdminVerificationViewModel.appUpdateConfig` / `saveAppUpdateConfig()` match the
  repository interface exactly; card shows `BuildConfig.VERSION_CODE/VERSION_NAME`.

### OK — ChatsListScreen.kt (frame lines only)
- Official WESAL chat: `peerFrameId.ifBlank { ADMIN_FRAME_ID }` replaces the forced
  `frameId = ""`. Verified in ChatRepositoryImpl that `peerFrameId` is populated only
  in the 1:1 peer branch, so group chats still resolve "" — no behaviour change there.
  `WesalFrameLibrary` import present. (The rest of this file's diff is the §8
  hidden-chats work — outside this domain's scope.)

### OK — WesalApplication.kt
- Coil registers `ImageDecoderDecoder.Factory()` (API 28+) / `GifDecoder.Factory()`
  (below) alongside the existing VideoFrameDecoder; matching dependency
  `io.coil-kt:coil-gif:2.7.0` added in build.gradle.kts (project Coil = 2.7.0).

### OK — UserRepositoryImpl.kt (frame batch / config / update-config parts)
- `setGlobalCustomerDefaults` rewrite verified: pagination `limit(400)` +
  `startAfter(lastDoc)` terminates (empty-page and short-page breaks; a user-count
  multiple of 400 costs one extra empty read); batch chunks of 380 ≤ Firestore's 500
  limit; empty batches never committed; protected admins (10001/10002) skipped;
  **granted frames preserved** — only blank / previous-default / "all_customers"
  frames are patched, icons only blank / previous-global (plus the new symmetric
  clear of the previous global icon in enabled mode). `prevFrameId`/`prevIconId` are
  read **before** the batch and the config doc is written **after** it — the
  tracking-corruption loop from round 1 is closed.
- `updateGlobalAppearance` no longer writes the frame/icon default keys at all
  (merge leaves stored values intact) — theme saves/resets can no longer diverge the
  config from the user base.
- `setAccountFrame` now `FieldValue.arrayUnion`s non-blank grants into
  `grantedFrameIds`; `setOwnFrame` gate verified: blank always allowed; non-blank
  requires full-super-admin / any moderator access / admin numeric ID /
  `frameId ∈ grantedFrameIds` / `frameId == current frameId` (legacy grants) —
  mirrors the firestore.rules carve-out.
- `observeAppUpdateConfig()` fail-open (missing doc / listener error → disabled
  default); `updateAppUpdateConfig()` gated on full super admin or
  canCustomizeGlobalTheme, merge-writes all fields, stamps updatedAt/updatedByUid,
  writes an APP_UPDATE_CONFIG_UPDATED audit log. Interface declarations in
  WesalRepositories.kt match both implementations and all callers
  (MainViewModel.appUpdateConfig, MainActivity dialog logic, admin VM/card).

### OK — WesalModels.kt
- `AppUpdateConfig` with fail-open defaults (enabled=false). `WesalUser.grantedFrameIds`
  defaults to emptyList and is parsed in `toWesalUser` with a safe List<*> cast.

### OK — WesalRepositories.kt
- New declarations (`observeAppUpdateConfig`, `updateAppUpdateConfig`, `setOwnFrame`)
  all have exactly one implementation in UserRepositoryImpl and consistent call sites.

## Watch items / residual risks (not fixed — not small/obvious, or by design)

1. **Glow-slider `remember` inside the item-menu dialog** (AdminVerificationScreen):
   `remember(item.id)` for glowI/glowS sits inside `if (!isIconItem)` in the
   `menuFor` AlertDialog. The `if` forms its own Compose group and `menuFor` is nulled
   before another item opens, so slot-corruption risk is low — but it is the same
   pattern family as the round-1 conditional-remember bug. If CI or device testing
   shows dialog instability, hoist both states next to `selectedFrameId`.
2. **Pop-out only triggers for flagged/cached cutouts.** For a *static* frame the
   corner-alpha probe runs on a hardware bitmap and fails safe, so an unflagged
   cutout in a static frame never gets the head-strip — it still gets the task-3
   treatment (opaque Crop fill over the opaque disc), i.e. the owner's screenshot
   bug stays fixed; only the pop-out flourish is skipped. Documented trade-off in
   FIXLOG_R2_FRAMES task 4.
3. **Shared Coil memoryCacheKey across sizes** (pre-existing scheme): the pop-out
   request (innerPx × innerPx+stripPx) uses the same `imageCacheKey` as the square
   photo request. Both pop-out windows share size+key, so the seam stays coherent;
   worst case is a resampled bitmap, never a crash or a wrong image.
4. **Clip shapes are recreated on every recomposition** in WesalAvatar (the two
   GenericShape vals are not remembered). Perf nit only; geometry inputs change with
   size/frame anyway.
5. **GIF files' intrinsic animation** is not frozen by the master switch (no
   first-frame decode path) — Compose-driven animation (all builtin/admin frames)
   is gated. Already disclosed in FIXLOG_R2_FRAMES task 6.
6. `resolve(ADMIN_FRAME_ID)` still ignores `frameExpiresAt` and the doc's
   `deleted` flag — unchanged historical semantics for the forced admin crest.

## Bottom line
Domain B is internally consistent: every new interface method is implemented and
called consistently, the basic-frame re-point is geometry-identical to cust_01, the
apply-to-all batch terminates and preserves granted frames, the pop-out rendering
math is sound, and no compile-level defects were found. Remaining exposure is the
usual one for this project: CI (build-apk.yml) is the compile gate, and §§14–15
device acceptance is still owner-side.
