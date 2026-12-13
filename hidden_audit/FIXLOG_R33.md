# FIXLOG R33 — Framed-avatar geometry unification + bottom pop-out

Branch: `r33-frame-geometry` (from main a91828d, via a dedicated worktree —
the main tree's uncommitted r32 work was left untouched).
Commits: b71f4d4 (path unification) + a541445 (bottom pop-out).
CI: run 46235642731 (b71f4d4) SUCCESS; run 46235984696 (a541445) SUCCESS —
both verified by direct `gh run view --json status,conclusion`.
NOT merged, NOT released (coordinator's step).

## Owner complaint (2026-11-29 08:47) + clarification (08:57, binding)

Screenshot `179760_0_6cqu.jpg` (Settings header, own account 10002, frame
admin_07): the framed photo renders TOO SMALL inside the ring — figure
floating mid-aperture on the frame's gold glow (admin_07 glow = 0xFFFFD740,
aperture 0.56 @ centre-Y 0.415 — the gold in the screenshot is the frame's
glow disc showing around a cutout, not a photo background).

Clarification: the target is BOTH properties of his reference composite
(`167172_1_oc17.jpg`) together — (1) the person CUT OUT on the frame's
glow, and (2) the figure POPS OUT at the bottom: torso overflows the ring's
bottom edge IN FRONT OF the frame's bottom artwork; head stays inside,
clearance 0.03, crown/ornaments never on face/hair. Opaque-inside-the-circle
rendering is rejected at any size.

## The reference geometry (source of truth — NOT changed in this round)

The subscription preview renders through the same `WesalAvatar`; the
accepted geometry is `FramedCutoutLayout.compute` (unchanged constants):
- person height = 1.22 × aperture D (split: head clearance 0.03 + overflow 0.25)
- height-first, BOTTOM-ANCHORED (box bottom at apertureBottom + 0.25×D);
  when the width fill boosts the scale, the anchor switches to the head
  clearance (top pinned at apertureTop + 0.03×D, extra height overflows below)
- width fill: narrow figures boosted toward 1.02 × D (boost cap 1.45×);
  width cap 1.35 × D (bottom anchor kept when it binds)
- strip = crown-margin sliver 0.02 × container
- opaque photos: `opaqueSubjectFit` (subject model 0.70 height / 0.44 centre,
  zoom cap 2.6× Crop) reproducing the same 1.22 / 0.03 / 0.25 split.

## Audit — every framed render site goes through the ONE composable

`apertureDiameterFraction` exists only in the catalog/library/layout/
WesalComponents — no site has private geometry. All sites pass the user
doc's `photoRemovedBg`/`photoUserFramed` into `WesalAvatar`:

| Site | Call | Size | Verdict before r33 |
|---|---|---|---|
| Settings header (THE screenshot) | SettingsScreen.kt:788 | 76dp | DIVERGENT (paths P2/P4 below) |
| Subscription preview (reference) | SettingsScreen.kt:2084 | 58dp | reference paths; inherits unification |
| Post-crop confirm preview | AvatarCropHelper.kt:175 | 180dp | same composable; inherits |
| Profile edit avatar | ProfileScreen.kt:991 | 118dp | DIVERGENT (same paths) |
| Frame picker rows | ProfileScreen.kt:1812 | 44dp | no flags passed — detection-driven; inherits |
| Profile detail header | UserProfileDetailScreen.kt:804 | — | DIVERGENT (same paths) |
| Account share | AccountShareScreen.kt:107 | — | DIVERGENT (same paths) |
| Chat rows / requests | ChatsListScreen.kt:1442 / 1101 | list | DIVERGENT (same paths) |
| Chat detail header | ChatDetailScreen.kt:706 | — | DIVERGENT (same paths) |
| Contacts (new chat) | NewChatContactsScreen.kt:764 / 1608 | list | DIVERGENT (same paths) |
| Stories rail / viewer | StoriesScreen.kt:2209 / 2639 | — | DIVERGENT (same paths) |
| Group members | GroupsScreen.kt:1313 | list | DIVERGENT (same paths) |
| Channel moderators | ChannelDetailScreen.kt:838 | list | DIVERGENT (same paths) |
| Invite landing | InviteLandingScreen.kt:225 | — | DIVERGENT (same paths) |
| Camera hub rows | CameraHubScreen.kt:453 | list | DIVERGENT (same paths) |
| Admin lists / preview | AdminVerificationScreen.kt:2015/2611/3564/3694/4871 | list | DIVERGENT (same paths) |

Because the divergence lived INSIDE `WesalAvatar`'s path selection, the fix
is central — every site above is unified by construction.

## Root causes (code-proven)

P1. Bounds path (verified cutout) — the reference. OK.
P2. **Sentinel collapse (main defect)**: `computeBitmapAlphaBounds`
(WesalImageModel.kt) returned `AlphaBounds.NOT_A_CUTOUT` for EVERY
measurement failing the strict `isCutoutBounds` gate, discarding the
measured box. A cutout whose matte touches all four canvas edges (box
> 0.97 on both axes — a normal head-and-shoulders matte) therefore never
earned a transform; with `photoRemovedBg` set, `framedCutout` stayed true
and the photo sat PERMANENTLY on the legacy `PopOutPhotoLayer` — a
Crop/TopCenter fit of the whole padded canvas into an aperture-width box:
figure at canvas-relative size, floating mid-aperture. Exactly the
screenshot. (Whether the owner's specific asset trips this gate, the
flag-stuck variant P3, or the user-framed variant P4 cannot be proven from
here — his photo/flags live in Firestore — but all three produce the
screenshot and all three are closed.)
P3. **Flag never overruled**: an opaque photo with the cutout flag set was
stuck on the same legacy path forever — the record's opaque verdict never
closed it (the corner probe that could correct the flag is gated off when
the flag is passed in).
P4. **User-framed opaque exclusion**: `framedOpaqueZoom` excluded
`isUserFramed` photos, so editor outputs (figure ~0.55 of the canvas)
rendered plain-Crop into the disc at canvas size.
P5. **No bottom pop-out window existed at all**: the renderer had window 1
(aperture circle, UNDER the frame) and window 2 (crown sliver, OVER the
frame) only. The transform's 0.25×D bottom overflow was clipped away
behind the frame artwork — the figure read as "clipped by the ring", the
look the clarification rejects.

## Changes

1. `core/util/AlphaBounds.kt` — new `fitBounds()`: the measured box usable
   for the IN-APERTURE fit (any real transparency ≥ 0.02), distinct from
   the strict `isCutoutBounds` verdict.
2. `core/util/FramedAvatarPathLogic.kt` (NEW, pure) — the path decisions:
   `isCutoutForRender` (evidence order: measured transparency → cutout;
   existing record without it → opaque, overruling the stored flag; no
   record → flag drives the transient), `stripAllowed` and
   `bottomPopOutAllowed` (strict verdict only), `opaqueFitApplies`
   (framed + not cutout — no isUserFramed input anymore).
3. `presentation/components/WesalImageModel.kt` — `computeBitmapAlphaBounds`
   preserves the MEASURED box whenever the photo has real transparency
   (NOT_A_CUTOUT now only for no-alpha / fully opaque / fully transparent);
   log verdicts distinguish CUTOUT vs MEASURED. Edge bleed stays
   strict-verdict-gated.
4. `core/util/FramedCutoutLayout.kt` — new `bottomPopOutBandPx()` (pure):
   band = aperture centre line → rendered bitmap's bottom (clamped to the
   container); null when the figure doesn't overflow the aperture bottom.
5. `presentation/components/WesalComponents.kt` (WesalAvatar):
   - `framedCutout` via `FramedAvatarPathLogic.isCutoutForRender`;
     `cutoutTransform` consumes `measuredFitBounds` (the preserved box);
   - strip gate stated explicitly via `stripAllowed`;
   - **window 3 (bottom pop-out)**: the SAME bounds rendering drawn OVER
     the frame, clipped to the band MINUS the aperture circle (one traced
     outline: centre line → circle's left point → lower semicircle → right
     edge → band bottom), gated by `bottomPopOutAllowed` + a real band.
     Z-order at every site: glow/disc → window 1 (under frame) → frame →
     sparkles → window 2 crown sliver → window 3 bottom pop-out → badges.
     Top stays crown-over-head; bottom is figure-over-frame.
   - `framedOpaqueZoom` via `opaqueFitApplies` — the r9/r13 user-framed
     exclusion removed (subject fit respects the saved composition's
     subject position; it enforces fill/anchor inside the frame; unframed
     rendering untouched; the post-crop confirm preview shares the
     composable, so save-time approval matches every surface).
   - DEBUG path log updated to the new taxonomy (BOUNDS / TRANSIENT /
     OPAQUE + verifiedStrip flag).
   - The preview itself, frame assets, the catalog and glow behaviour:
     untouched.

## Verification

- Grep: all four path decisions in WesalAvatar invoke FramedAvatarPathLogic
  / fitBounds (WesalComponents.kt:483, :507–513, :978, :1216 + window 3);
  zero leftover old-rule expressions (`verifiedBounds != null ||
  detectedCutout`, `!isUserFramed && !framedCutout`,
  `bounds = verifiedBounds`, ungated `stripTransform = cutoutTransform`).
- Tests: 16 new in `R33LogicTest` — fit/verdict split; evidence-order
  matrix; strip + pop-out gates; pop-out band (reference transform,
  width-boosted overflow, null/clamp); reference split reproduced on the
  owner's admin_07 aperture for the gate-rejected shape (top = +0.03×D,
  bottom = +0.25×D, height 1.22×D, width ≥ 0.92×D); narrow-bust width fill
  lands at 1.02×D (top of the accepted 0.92–1.02 band); no-face-cover
  invariant across 7 shapes/aspect ratios (head never above the clearance
  point; strip window ∩ person = ∅; bottom always reaches the overflow
  point). Full suite green in CI (both runs).
- CI: 46235642731 SUCCESS (b71f4d4), 46235984696 SUCCESS (a541445) —
  direct `gh run view --json` verdicts.

## Honest limits

- The pop-out windows (strip + bottom) require the STRICT verified
  verdict. A gate-rejected matte (box > 0.97 both axes) now fills the
  aperture at the reference split but does not paint over artwork — a
  deliberate safety split (a false positive would leak photo pixels over
  the crest/plaque). The owner's avatar (figure on open glow, box well
  inside the canvas) is the verified class in the normal case.
- For a matte whose measured box is inflated by a soft semi-transparent
  halo (alpha ≥ 32 beyond the solid body), the fit is only as tight as
  the box; thresholds were left untouched (the strict gate and the editor
  trim depend on them).
- Animated GIF/WebP avatars: Coil skips transformations for animated
  drawables, so no bounds record ever exists — they keep the flag-driven
  legacy rendering, as before this round.
- On-device confirmation is still the owner's: install the r33 build and
  check the Settings header + profile + a chat row against the reference
  composite (figure on glow, fills the ring, torso popping out at the
  bottom, crown clear of the hair).
