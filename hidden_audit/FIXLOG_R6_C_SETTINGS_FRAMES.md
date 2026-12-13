# FIXLOG R6-C — Settings card, admin frames dialog, frame-save speed, framed-avatar rendering

Scope: ITEMS 5, 6, 7, 8 (original brief) + ITEM 10 (added mid-task by parent).
Files touched (mine only): `settings/SettingsScreen.kt`,
`admin/AdminVerificationScreen.kt`, `core/util/WesalFrameLibrary.kt`,
`core/util/FramedCutoutLayout.kt`, `presentation/components/WesalComponents.kt`
(item 10 explicitly made it fully mine), `presentation/components/WesalImageModel.kt`,
`app/src/test/.../FramedCutoutLayoutTest.kt` (rewritten — see item 10 note).
No other agents' files were edited. Nothing staged/committed.
Verification: template-aware brace/paren/bracket balance = 0 on all 7 files;
call-site cross-checks via grep; the new layout math was simulated in Python
against every test expectation (exact match). No Android SDK — CI must confirm compile.

---

## ITEM 5 — Settings card duplicate name line

**Root cause (file:line evidence):** In the account card
(`SettingsScreen.kt`, card column starting ~:781) the publicId is rendered
exactly ONCE in source: the combined line at :831-848
(`ID: 10002  •  @eslamahmed`). There is no standalone publicId `Text` in the
card. The lines under it are the phone line (:850-862) and the BIO line
(was :863-875), which renders `user.bio` **verbatim**. The owner's screenshot
(168577_19_5wx9.jpg, re-read for item 10) shows the second standalone line
"eslamahmed" in the bio line's style (bodySmall / textSecondary) directly
under the ID line — i.e. his account's **bio field literally equals his
publicId** ("eslamahmed"), so the bio line is a pure duplicate of the @handle
already shown. Name check: the display name is rendered once
(`WesalNameWithBadge` :796); no other true duplicate exists in the card.

**Fix:** the bio line is suppressed only when the bio (trimmed, optional "@"
stripped) exactly equals the account's own publicId. Any real bio text still
shows unchanged. `SettingsScreen.kt` bio block (~:854).

## ITEM 6 — Settings card cover

**Root cause:** FIXLOG_R5_UIFIXES FIX 2 claimed the Settings cover "already
satisfied" the profile treatment. It did not. Comparing current code:
ProfileScreen (:638-660) draws exactly THREE layers — blurred 1.15× Crop
backdrop, scrim `palette.background` alpha **0.35**, full image
`ContentScale.Fit`. The Settings card (:702-754) drew the same backdrop and
Fit image, but with a **0.45** scrim PLUS a **fourth layer**: a vertical
surface gradient (0.18 → 0.45 → 0.72) over the Fit image, washing the cover
out toward the card surface colour — the visible difference the owner kept
complaining about. (Avatar-below-cover from FIX 2 was correct and is kept:
`padding(top = 14.dp)` gap, no offset.)

**Fix:** gradient layer removed; scrim set to 0.35 `palette.background` —
the card's cover stack is now byte-for-byte the ProfileScreen treatment.
Kept: the 120.dp band, rounded-top clip, QR/edit buttons inside the strip,
whole-card tap → profile. The name/ID text sits below the cover (not on it),
so the removed gradient's legibility purpose no longer applies.

## ITEM 7 — Admin frames dialog wrong tab + empty Official tab

**(a) Wrong tab — root cause:** `AdminFrameAndNeonDialog`
(AdminVerificationScreen.kt :3935) had **no initial-tab parameter at all**.
Every caller (user-row chip «إطار/أيقونة/نيون», inspect dialog, section-9
button, official-account card, self-customize) funnels into the single
`frameNeonTarget` state and the single dialog invocation (:1683), so the
tapped action could not express which tab to open on. Inside the dialog,
`modeTab` was a bare `remember { mutableStateOf(0) }` (:3945) — the ONLY
selection state not keyed by `user.uid` (all siblings use
`remember(user.uid)`) — so it was the stale-state suspect for landing on the
Icons tab. Second, real bug: `ScrollableTabRow(selectedTabIndex = modeTab)`
(:4271) passes a MODE value where TabRow expects a row POSITION, while the
row order is 0,1,6,5,2,3,4 — the selection indicator pointed at the wrong
tab (e.g. Icons mode highlighted the Animated tab).

**Fix:** explicit `initialTab: Int = 0` parameter on the dialog;
`modeTab` is now `remember(user.uid, initialTab) { mutableStateOf(initialTab) }`;
the host gained `frameNeonInitialTab` state, set to 0 (Customer frames — the
frames tab matching the «إطار…» actions) at all 7 call sites
(:1291, :1339, :1378, :1446, :1472, :1528, :1670) and passed at the
invocation. All current actions are combined frame/icon/neon actions, so 0
is the correct landing tab for every one of them; any future icon-specific
action passes 2 the same way. TabRow now receives
`tabOrder.indexOf(modeTab)` (row position), so indicator and content agree.

**(b) Official tab badge 0 — root cause:** `WesalFrameLibrary.pickerItems`
mapped `"OFFICIAL" -> emptyList()` for built-ins, and **no
`WesalFrameSpec` in `WesalFrameCatalog` carries category OFFICIAL**
(catalogue lists are customer/admin/animated only). The royal crest
(`wesal_admin_golden`) is resolved specially and was added as a picker item
only for `category == "ADMIN"`. So `pickerItems("OFFICIAL", false)` returned
only uploaded OFFICIAL-category docs — zero on this install → badge 0, empty tab.

**Fix (WesalFrameLibrary.kt, pickerItems):** the crest item block now runs
for `"ADMIN" || "OFFICIAL"` — the crest IS the official frame, and its
override doc is shared, so managing it from either tab is equivalent.
Uploaded OFFICIAL docs already flowed through the docs sweep
(`category == "OFFICIAL"`) and still do. `resolve()` untouched; catalogue
untouched, so all catalogue-integrity invariants
(`allFrames.size == builtinGlow.size`, tier counts, unique ids in
FrameAnimationPolicyTest) hold unchanged. Official tab now lists ≥ 1 item
(the royal crest) on any install.

## ITEM 8 — Frame save very slow

**Traced paths & write/read counts (BEFORE):**

1. **Admin grant (frame/icon/neon/nameplate/verification)** —
   `AdminVerificationViewModel.applyFrame/applyIcon/applyNeon/
   applyNameplateColor/applyVerification` (AdminVerificationScreen.kt).
   The grant itself (UserRepositoryImpl, read-only here) is lean:
   permission read (~1-2 reads) + target `get()` + ONE merge `set()` +
   ONE audit-log `set()` (awaited inside `writeAdminActionLog`).
   **The killer was in my file:** every grant's `onSuccess` called
   `refreshAll()`, which sequentially runs `computeAdminStats()` (walks the
   ENTIRE users collection in 500-doc pages), `getAdminUsersList(250)`
   (250 docs + an extra numericId query), `getWelcomeConfig()`,
   `getGlobalCustomerFrameEnabled()`, `ensureOfficialTeamChannel()`, and
   `loadAllChannels()` (150 channel docs) — **≈400-650+ document reads after
   every single frame grant**, all while `_busy` is true. That is the
   multi-second spin.
2. **Dialog library toggles** (`WesalFrameLibrary.setAnimated/setGlow/
   setHidden/setDeleted/rename`): already a single merge `set().await()`
   each — no loop, no reload, no upload. The dialog's `runOp` is
   fire-and-forget (menu closes immediately; small spinner only). Residual
   delay on this path is the Firestore server ack itself (see quota note).
   `uploadNewFrame`/`replaceFrameImage` additionally do a SERVER-source
   `verifyExists()` read after the write — left in place deliberately
   (round-4 guard against silent save failure; upload paths are inherently
   Storage-bound and are NOT the grant path).
3. **User picking own frame** (ProfileScreen `applyMyFrame` →
   `setOwnFrame`, both read-only for me): permission read + (for non-admins)
   one `get()` + ONE merge write. No reload. Its spinner lasts exactly the
   write's server ack — no code cause found in that path beyond backend
   latency/quota.

**Fix (AFTER):**
- New `AdminVerificationViewModel.patchUserLocally(uid, transform)`:
  patches the granted fields into the already-loaded `_users`,
  `_searchResults` and `_inspectedUser` lists in memory — mirroring exactly
  what each repository write stores (frame: frameId/frameExpiresAt/
  grantedFrameIds union; icon: iconId + resolved iconUrl; neon:
  neonEnabled/neonColor/glow coerced 0.15-1.0; nameplate: trimmed
  upper-cased key; verification: isVerified/type/glow/expires).
  All five grant ops now call it instead of `refreshAll()`.
  **Per-grant Firestore traffic after the fix: the grant's own reads +
  1 write + 1 audit-log write, and ZERO reload reads** (was +400-650).
  `_busy` clears as soon as the grant lands. `refreshAll()` is kept for
  structural ops where counts genuinely change (delete, warn,
  subscription review, global toggles).
- `WesalFrameLibrary`: optimistic local mirror `patchLocalDoc()` — after a
  `setAnimated`/`setGlow`/`writeFlag` write is acked, the existing local
  `docs` entry is patched in snapshot state, so pickers/dialogs reflect the
  toggle immediately instead of waiting for the snapshot-listener
  round-trip. First-time override docs are left to the listener
  (authoritative). No permission checks touched anywhere.

**Quota flag (distinguish from code causes):** MEMORY.md records this
project's Spark daily Firestore WRITE quota was found exhausted on
2026-11-27. When the daily quota is exhausted, Firestore writes queue/fail
with RESOURCE_EXHAUSTED and EVERY save (grant, toggle, own-frame) crawls or
times out regardless of code — the symptom is indistinguishable from the
refreshAll bug on device. The code cause above is real and fixed; if saves
are still slow after this build, check the quota first (it resets daily)
before suspecting the paths again.

## ITEM 10 — Framed-avatar rendering (royal frame): small/raised photo, void, ornaments over face, halo, no animation

Pipeline audited end-to-end: `WesalAvatar` (WesalComponents.kt),
`FramedCutoutLayout`, `AlphaBounds`/`AlphaBoundsTransformation`
(WesalImageModel.kt), `FrameGlowDisc`, z-order, `FrameAnimationPolicy` +
`WesalStillImageLoader` selection.

### Measured geometry (both owner images, pixel-measured)

Reference composite (1536×1536; aperture from the frame asset: centre Y
0.396, Ø 0.496 → aperture top 0.148, bottom 0.644 of canvas):
- Crown ornament occupies y ≈ 0.02-0.17 — entirely ABOVE the aperture's top
  edge zone; it never crosses the face.
- Hair top ≈ 0.13-0.15 of canvas ≈ aperture top (clearance ≈ 0.00-0.03 × D).
- Torso visible width at shoulders ≈ 0.92 × D; torso continues BELOW the
  aperture bottom (0.644) behind the shield/ADMIN plaque → person height
  ≥ 1.0 × D, bottom overflow ≥ 0. Person fills the ring; no void.

Owner's Settings screenshot (931×2048; frame container ≈ 285px wide at
x 312-597, y ≈ 660-945; aperture D ≈ 141px, top ≈ 702px, bottom ≈ 844px;
centre-column pixel scan):
- Photo top (hair) ≈ y 663 → **0.28 × D ABOVE the aperture top** (in the
  crown/ring zone).
- Photo bottom (shirt) ends ≈ y 780 → **void of ≈ 64px = 0.45 × D** of bare
  glow disc inside the ring below the body.
- Rendered person height ≈ 117px ≈ **0.83 × D** (small, as reported).

These numbers are exactly what the round-4 math predicts: width-first scale
+ strip = 0.30 × personHeight placed ABOVE the aperture top lifts the whole
figure and, for a head-and-shoulders cutout (person ≈ 1.1-1.3 × D tall at
width-fit), leaves the bottom of the ring empty.

### (a)+(b) Placement — FramedCutoutLayout rewritten (round-6 spec)

New fit (supersedes the round-3/4 pop-out — see test note below):
- **Height-first, bottom-anchored.** Rendered person height =
  D × (1 − 0.04 + 0.25) = **1.21 × D**; box BOTTOM anchored at
  apertureBottom + 0.25 × D (torso continues behind the frame's bottom
  artwork — shield/plaque — like the reference); box TOP therefore lands at
  apertureTop + **0.04 × D** — head near the top INSIDE the ring, clear of
  the crown zone, so no ornament can cover face/hair.
- **Width cap** 1.35 × D for wide/short cutouts (bottom anchor kept; top
  sits lower inside, still no void).
- The over-frame strip shrinks to the 2%-of-container crown-margin sliver:
  with the head inside, window 2 in WesalAvatar normally renders nothing
  (kept as a hair-feather safety). Z-order otherwise unchanged: glow disc →
  aperture window (photo) → frame artwork → shine/sparkles → strip sliver →
  corner icon.
- After-numbers on the owner's geometry: person top = apertureTop + 0.04 D,
  bottom = apertureBottom + 0.25 D, height 1.21 D, **void = 0**.

WesalAvatar comment blocks updated to the round-6 spec (the code change is
entirely in FramedCutoutLayout.compute; both BoundsPhotoLayer windows and
the legacy flag-only PopOutPhotoLayer are untouched).

### (c) Cutout edge halo — AlphaBoundsTransformation v3

Root cause: ML-matte edge pixels are semi-transparent but their RGB still
holds the ORIGINAL (dark) background colour; composited over the bright
glow disc and resampled by Coil they read as a dark fringe. The
transformation previously returned the bitmap unmodified.
Fix: for a VERIFIED cutout verdict only, the transformation now returns an
edge-decontaminated copy — `bleedCutoutEdgeColors()`: 6 passes replacing
each sub-opaque pixel's RGB with the alpha-weighted average of its MORE
opaque neighbours (alpha/silhouette/bounds untouched; colour also bleeds
into fully transparent neighbours so resampling can't pull black back in).
Opaque photos return unmodified. Transformation cacheKey bumped
v2 → v3 so halo'd cached bitmaps are invalidated. Bounded: bitmaps
> 1024px side skip the bleed (avatar requests are far smaller); runs on
Coil's background dispatcher and is cached per request key.

### (d) Animation not visible

Root cause: `FrameAnimationPolicy.motionTier` was fed the NOMINAL `size`
parameter, but a framed avatar renders at 1.38 × nominal. Settings card:
nominal 76dp → tier REDUCED (glow-only, artwork static, disc/halo alpha
breathing 0.80-1.0 — nearly invisible) on an avatar actually drawn at
~105dp. Chat rows: nominal ~52dp → many framed rows fell to NONE (no
transition at all). Profile (118dp nominal) was FULL and is unchanged.
Per-frame/master resolution itself was correct (royal crest resolves
animated=true by default; ANIMATED catalogue frames defaultAnimated=true;
still-loader routing follows effectiveAnimated correctly).
Fix (WesalAvatar): the tier is now computed from the REAL footprint
`containerSize` (footprint block moved above the tier computation).
Result when policy says animated: profile/settings/detail (≥ 96dp on
screen) = FULL (scale pulse + shine sweep + sparkles + disc breathing);
chat rows (~72dp on screen) = REDUCED (glow breathing only); genuinely
tiny avatars (< 52dp on screen) = NONE. When policy says static (per-frame
off or master off) everything stays still, as before.
**Trade-off flagged, per instructions:** the perf tiers are NOT removed —
lists still never pay for sweep/sparkles/fan, and sub-52dp avatars create
no infinite transition. What changed is only the measuring stick (real
drawn size instead of nominal), which deliberately gives chat-row framed
avatars the cheap REDUCED glow pulse they were designed to have at that
size. If the owner wants chat rows fully frozen again, revert is one line
(feed `size.value` instead of `containerSize.value`).

### Tests

`FramedCutoutLayoutTest` REWRITTEN (8 → 9 tests). ⚠️ FLAGGED: the old file
asserted the round-4 pop-out spec (ring-behind-neck, head above aperture) —
the exact behaviour item 10 orders removed — so its expectations were
replaced, not weakened: the new tests assert the stronger round-6
invariants on every case (bottom anchored at apertureBottom + 0.25 D;
top ≥ apertureTop + 0.04 D and == that point when height-driven; height
1.21 D; width cap binding case; strip == crown margin only; centred +
aspect preserved; non-square source). All expectations were verified by an
independent Python simulation of the new compute() — exact match on every
case. `FrameAnimationPolicyTest` and catalogue invariants: untouched and
still valid (policy functions and catalogue unchanged).

## Files changed (this agent only)

- `settings/SettingsScreen.kt` — item 5 bio-duplicate guard; item 6 cover
  stack aligned to ProfileScreen (gradient layer removed, scrim 0.35).
- `admin/AdminVerificationScreen.kt` — item 7a initialTab threading (7 call
  sites + host state + dialog param + keyed remember + TabRow position
  fix); item 8 `patchUserLocally` + 5 grant ops off `refreshAll()`.
- `core/util/WesalFrameLibrary.kt` — item 7b crest item in OFFICIAL
  picker; item 8 `patchLocalDoc` optimistic mirrors in
  setAnimated/setGlow/writeFlag.
- `core/util/FramedCutoutLayout.kt` — item 10 round-6 placement rewrite.
- `presentation/components/WesalComponents.kt` — item 10 (FLAGGED per
  brief: fully in scope for this item): motion tier from real footprint;
  spec comments updated. No rendering-logic change beyond the tier input.
- `presentation/components/WesalImageModel.kt` — item 10c edge-bleed
  decontamination in AlphaBoundsTransformation (cacheKey v3).
- `app/src/test/java/com/wesal/messenger/FramedCutoutLayoutTest.kt` —
  rewritten for the round-6 spec (see flag above).

## Unfixed / notes

- Item 8, own-frame path (ProfileScreen/setOwnFrame): no code cause found
  (1 write, no reload) and both files are outside my ownership — if it
  still spins on device, suspect quota (above) or backend latency.
- Item 8, `verifyExists()` server read on upload/replace paths: kept
  deliberately (round-4 anti-silent-failure guard); uploads are not the
  grant path.
- Item 10: the legacy flag-only PopOutPhotoLayer (pre-bounds first paint)
  still uses the old Crop/TopCenter strip rendering for the first frames
  until the bounds record lands (sub-second on cached loads); the verified
  path — what the owner sees in steady state — is fully round-6.
- Item 10d: intrinsically animated GIF/WebP frame files animate via the
  main Coil loader whenever effectiveAnimated is on (including small
  rows) — pre-existing round-5 behaviour, unchanged.
