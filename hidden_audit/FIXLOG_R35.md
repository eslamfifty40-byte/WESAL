# FIXLOG R35 — forensic fixes for the three r34 device reports (branch `r35-fixes`, NOT merged, NOT released)

Owner's on-device verdict on r34 (2026-11-29 18:49 EET), in his words:
(1) «الصور لما بغيرها مش بتتغير» — changing the profile photo does not change it;
(2) «الاطارات اللي بعتهالك منزلتش» — the 34 new frames do not appear for him;
(3) «في اطارات متكرره كتير» — many duplicate frames in the frame lists.
Delivery rule for this round: branch + green CI + this fixlog only — the
coordinator reviews before any merge/release. The owner's on-device test
is the only verdict; nothing below is claimed as "working", only as
root-caused from code + built + CI-verified.

## NOT DONE / حدود صريحة (read first)

1. **Nothing is device-verified.** All three fixes are code-proven and
   CI-green; only the owner's phone can confirm them.
2. **Whether Firebase Storage uploads actually fail on the owner's
   project cannot be proven from code.** The standing project fact
   (owner-confirmed across earlier rounds) is that Storage is NOT
   provisioned on the managed project `idyllic-axon-mw1rw` and cannot be
   enabled — which is why every other media class in the app carries an
   inline fallback. Both avatar write paths are broken-by-construction
   for an unprovisioned bucket (evidence in §1), and the fix removes the
   Storage dependency for avatars either way: Storage still wins when it
   works. If Storage secretly works on his project, no other mechanism
   for symptom (1) exists in the traced path (crop → save → write →
   server read-back → live listener → vault — every hop was read).
3. **Deployed-vs-repo Firestore rules parity is unverifiable from
   here** (console deploy is the owner's blocked step). The repo rules'
   self-pick carve-out has no admin arm (§2); the wear fix is routed so
   it succeeds under the repo rules AND under a stricter deployed
   variant, because it uses the admin grant write itself.
4. **`updateOfficialIdentityPhoto` (admin panel) still cannot succeed
   while Storage is unprovisioned** — by a deliberate round-4 decision it
   rejects inline `data:` payloads as the official photo and fails with
   an honest message. Its outcome is UNCHANGED by this round (it failed
   before via the upload exception, it fails now via its own data:
   check). Flagged for the owner to decide; not silently altered.
5. **The r34 known gaps are untouched** (out of scope): the Supabase
   profile-mirror still does not carry `glowBlend`; the two source
   defects (`admin_51` garbled text, `diamond_17` splatter traces) ship
   as-is; the nine hand-measured apertures stand.
6. **For an OPAQUE photo, the exact design12 float (figure at 0.87× on
   glow) is impossible without background removal** — an opaque
   rectangle cannot float on the glow disc. The §1b fix renders the
   user's صورة-1 square as-is into the aperture (his crop IS the
   composition, per his ruling). The exact design12 composition
   remains available — unchanged — through the cropper's background
   removal, whose output takes the measured bounds fit.

## 1. Photo change does not stick — «الصور لما بغيرها مش بتتغير»

### Root cause (proven from code)
The avatar/cover save depends ENTIRELY on Firebase Storage, which is
not provisioned on this project:

- `data/repository/ImageEncode.kt` — `uploadProfileMediaToStorageOrSmallFallback`
  (pre-fix lines 233–276): the §5.4 round-4 change REMOVED the base64
  fallback ("a `data:` string is never returned"); on Storage failure
  the function THROWS the upload exception. There is no other return
  path.
- Path A (profile header → crop → confirm): `ProfileViewModel.saveImages`
  → `UserRepositoryImpl.updateProfileImages` (line 1660+) calls the
  helper UNWRAPPED (lines 1699/1725), so the throw propagates →
  `Result.failure`. The save simply never happens.
- Path B (edit-profile form → «حفظ»): `UserRepositoryImpl.updateProfile`
  (pre-fix lines 1570–1582 and 1610–1622) wraps the same call in
  `runCatching { … }.getOrDefault("")` and only writes `photoUrl` when
  the result is non-blank — on failure the field is silently skipped
  and the function returns `Result.success`, so the UI announces
  «تم حفظ الملف الشخصي بنجاح» while the OLD photo stays. This is the
  exact reported symptom: change the photo, get told it saved, photo
  unchanged.

Read side exonerated: `observeCurrentUser` (UserRepositoryImpl:470) is a
live Firestore snapshot listener on the own doc, and both writers upsert
the on-device saved-account vault after a verified write
(`updateProfileImages` even re-reads from `Source.SERVER` and compares
`photoUrl` before succeeding, line 1727). Had any write landed, the new
photo would render without a restart. The Supabase mirror is
publish-only from the client (`fetchMergedUser` is a read used solely
as an infra-error fallback) — no resurrection path exists in code.

### Fix
- `ImageEncode.kt`: the helper again returns the compact inline data
  URL from `uriToBase64Smart` when the Storage upload fails (Storage is
  still tried FIRST and wins whenever it works). The encode is
  size-capped (~320 KB JPEG / ~260 KB PNG pre-base64), so the user doc
  stays well under Firestore's 1 MiB limit — the same representation
  existing `photoUrl` values and the rest of the app's media already
  use. It throws only when the picked image cannot be encoded at all.
- `UserRepositoryImpl.updateProfile`: when a photo/cover WAS picked but
  produced no stored value, the save now returns `Result.failure` with
  a plain Arabic message («تعذر حفظ الصورة الشخصية الجديدة — لم تتغير
  صورتك، حاول بصورة أخرى») instead of silently succeeding with the old
  photo kept. `updateProfileImages` keeps its existing honest checks
  (blank upload → `check(...)` failure; server read-back compare).
- Privacy split preserved: `hideAvatar` still writes `photoUrl = ""`
  publicly and the real value to `private/info.hiddenPhotoUrl`; the
  phone-gate/vault behaviour is untouched.
- Side effects (deliberate, same helper): group/channel icons,
  registration avatar and support-ticket attachments — all previously
  hard-failing on Storage — now save inline too. The one flow that
  rejects data: payloads by design (official identity photo, §NOT-DONE
  4) keeps its honest failure.

### Part (b): a newly added photo must render in the صورة-1 shape
Owner's clarification (2026-11-29 19:00 EET): «قلت لك الصورة لما اجي
اضيفها تبقى بنفس الشكل اللي في الكتاب انت ما ضفتهاش» — when he ADDS a
photo it must come out in the approved reference shape (the صورة-1
crop: square, top just above the hair, bottom just below the crossed
arms/watch, then the design12 per-frame composition) — and it does not.

#### Root cause (proven from code + arithmetic)
The cropper side is faithful: `crop/CropActivity.kt` exports exactly
the square the user framed (640×640), and its own contract for
`EXTRA_USER_FRAMED` promises the renderer will honor that composition
"as-is instead of re-fitting it". The framed renderer breaks it for
OPAQUE photos (a plain crop with no background removal — the owner's
add flow):

- Since round 33, `FramedAvatarPathLogic.opaqueFitApplies` took NO
  `isUserFramed` input (the "unification" — pinned by the old
  R33LogicTest), so EVERY framed opaque photo is rendered through
  `FramedCutoutLayout.opaqueSubjectFit` (WesalComponents.kt:1122).
- That fit does not measure the photo. It assumes a FIXED subject
  model — figure = `OPAQUE_SUBJECT_HEIGHT_FRACTION` 0.70 of the
  canvas, centre at 0.44 — measured in round 11 on editor-glow outputs
  (centred subject on a baked glow backdrop).
- A صورة-1 cropper square violates that model by construction: its
  figure spans ~the whole canvas (hair at the top edge, crossed arms
  at the bottom edge). The fit scales the canvas by
  0.87 / 0.70 = 1.2429× past the plain Crop fill, so the actual figure
  renders at ≈1.24× the aperture height instead of the design12
  0.87×: head pushed through the ring's top, waist/arms clipped at
  the bottom — arithmetically NOT the crop he picked and NOT the
  reference shape (pinned by a unit test below). The framed confirm
  preview renders through the same composable, so he could not even
  frame against a truthful preview.
- A second wiring gap compounded it: the cropper only reported
  `EXTRA_USER_FRAMED` when the user had manually nudged zoom/pan, so
  even a correctly gated renderer would have missed a confirm-as-is
  crop — while the flag's two jobs (alpha-trim decision vs render
  contract) were conflated in one signal.
- The CUTOUT path is NOT implicated: for a background-removed photo
  the bounds fit (`FramedCutoutLayout.compute`) measures the real
  figure box and applies design12 to the measurement — faithful to
  the spec, unchanged.

#### Fix
- `FramedAvatarPathLogic.opaqueFitApplies(hasFrame, cutoutForRender,
  isUserFramed)`: a user-framed opaque photo is EXCLUDED from the
  subject fit and renders as-is (plain Crop fill of the aperture box,
  TopCenter) — in the confirm preview and on every surface, since all
  of them pass the same `isUserFramed` into `WesalAvatar`. This
  restores the cropper's documented contract and the r9 rule for the
  class it was written for. The subject fit still governs opaque
  photos WITHOUT a saved user crop (legacy / registration / editor
  photos — the class the 0.70 model was measured on, whose small-
  figure divergence r33 was fixing). The r33 test that pinned the
  unification is updated to the amended semantics with the reason
  recorded; this is a deliberate, owner-ordered reversal of that one
  r33 decision, not a silent regression.
- `CropActivity`: the reported `EXTRA_USER_FRAMED` for the avatar
  modes (circle/square) now means "this export IS the composition the
  user confirmed in the cropper" — true for every avatar export,
  nudged or not. The narrower manual signal still drives the
  alpha-trim skip exactly as before (a non-manual cutout export is
  still trimmed person-tight at the source; a manual one is not).
  Cover/wallpaper modes keep the round-9 meaning, and the stamped
  `photoUserFramed` continues to travel through the save, the user
  doc, the mirrors and the contacts cache as before.
- Together with part (a): the save now LANDS (inline fallback), and
  what lands renders in the shape he cropped.

## 2. The 34 new frames do not appear — «الاطارات اللي بعتهالك منزلتش»

### Root cause (proven from code)
Registration was never the problem: `WesalFrameCatalog` carries
admin_40..54 in `adminFrames` (54 specs) and diamond_01..19 in
`diamondFrames`, and the admin grant/management tabs
(`WesalFrameLibrary.pickerItems("ADMIN"/"ANIMATED")`) already listed
them. The owner's own wear surface did not:

- `profile/ProfileScreen.kt` «إطاري» picker (pre-fix lines 1812–1822)
  built its list ONLY from `user.grantedFrameIds` + the currently worn
  frame — for EVERY account, admins included. Grants are per-account
  admin writes (`setAccountFrame` → `FieldValue.arrayUnion`,
  UserRepositoryImpl:3864); the r34 frames were never granted to anyone,
  so they were invisible in the owner's own picker — the one place he
  looks for "his" frames.
- A second gate waited behind it: the client wear check exempts admin
  accounts (`setOwnFrame`, UserRepositoryImpl:4062–4082 — numericId in
  `Constants.ADMIN_NUMERIC_IDS` passes), but the repo
  `WesalAndroid/firestore.rules` self-pick carve-out (lines 427–476)
  allows an owner frame change ONLY to blank / a granted frame / the
  currently worn frame / `all_customers` / the gift shapes / the global
  default — there is NO admin arm (only the separate `isSuperAdmin()`
  bypass). A first wear of an ungranted new frame could therefore be
  denied server-side even with the picker fixed.

### Fix (client-side only — no server seeding needed, per requirement 5)
- New pure builder `core/util/FramePickerLogic.myFramePickerIds`:
  regular users get exactly grants + current (standing grant model
  untouched); admin accounts (`OfficialChatLockLogic.isAdminNumericId`
  — numericId 10001/10002) additionally get EVERY built-in catalog id,
  deduped, grants first. ProfileScreen's «إطاري» picker uses it, and
  its subtitle tells an admin that all built-in frames are available
  to him.
- `ProfileViewModel.applyMyFrame`: an admin's FIRST wear of an
  ungranted frame is routed through the admin grant write
  (`setAccountFrame` on his own uid, permanent) — one write that sets
  the frame AND records the grant via arrayUnion, i.e. the exact write
  the admin panel performs, permitted under both gates. Re-applies and
  removals take the normal `setOwnFrame` path; regular users are
  completely unaffected.
- Grant surface: the admin dialog tabs already included the new
  built-ins (catalog-driven, not library-doc-driven — verified, no
  change needed beyond the §3 dedupe).

## 3. Duplicate frames — «في اطارات متكرره كتير»

### Root cause (proven from code)
The catalog itself is clean — 144 specs, every id unique (verified by
script over `WesalFrameCatalog.kt` and now pinned by a unit test). The
duplication is constructed at list-building time:

- `WesalFrameLibrary.pickerItems("ADMIN")` = `adminFrames` +
  (`animatedFrames` + `diamondFrames`).filter { tier >= 4 }, while
  `pickerItems("ANIMATED")` = `animatedFrames` + `diamondFrames` — a
  DELIBERATE cross-category overlap of 30 ids (11 tier-4 animated + 19
  diamond), so the same frame is manageable from either admin tab.
- `admin/AdminVerificationScreen.kt:3223` (the «تعيين الإطار والأيقونة
  الجماعية للعملاء» global-defaults picker) CONCATENATED
  `pickerItems("CUSTOMER") + pickerItems("ADMIN") + pickerItems("ANIMATED")`
  into ONE `LazyVerticalGrid` keyed by `it.id` — those 30 frames
  rendered TWICE in a single list (and duplicate lazy-grid keys are a
  crash risk on top of the visual duplication).
- Related, by design (NOT changed): the «الإدارة» and «إطارات متحركة»
  tabs of the admin frame dialog each list the tier-4/diamond set, so
  flipping tabs shows the same frames again — cross-tab repetition,
  not a within-list duplicate. Also by design: `all_customers` (the
  default customer frame) and `cust_01` share the same artwork under
  two ids (zero-write migration alias) — a look-alike pair, not a
  repeated id.

### Fix (data-construction layer, not UI cosmetics)
- `WesalFrameLibrary.pickerItems` now returns
  `FramePickerLogic.dedupePickerItems(...)` on BOTH return paths
  (icons and frames): no single category list can ever carry an id
  twice, whatever future overlaps or library docs appear.
- Both concatenation sites dedupe the combination through the same
  function: `AdminVerificationScreen` global-defaults picker (3223)
  and `SettingsScreen` subscription-request picker (2022).
- `R35LogicTest` pins the invariant: unique ids per category list,
  unique ids in the concatenated combination covering the whole
  catalog + the royal crest exactly once, and the catalog's own ids
  unique.

## Files changed
- `core/util/FramePickerLogic.kt` — NEW: pure dedupe + «إطاري» list builder.
- `core/util/WesalFrameLibrary.kt` — pickerItems dedupes both return paths.
- `admin/AdminVerificationScreen.kt` — global-defaults picker dedupes its concatenation.
- `settings/SettingsScreen.kt` — subscription picker dedupes its concatenation.
- `profile/ProfileScreen.kt` — «إطاري» picker via FramePickerLogic (admins see all built-ins) + admin subtitle; `applyMyFrame` routes an admin's first wear of an ungranted frame through `setAccountFrame`.
- `data/repository/ImageEncode.kt` — inline data-URL fallback restored in `uploadProfileMediaToStorageOrSmallFallback` (Storage first).
- `data/repository/UserRepositoryImpl.kt` — `updateProfile` fails honestly when a picked photo/cover could not be prepared.
- `core/util/FramedAvatarPathLogic.kt` — `opaqueFitApplies` takes `isUserFramed` again: user-framed opaque photos render as-is (§1b; deliberate reversal of the r33 unification for that class, reason in the class doc).
- `presentation/components/WesalComponents.kt` — passes `isUserFramed` into the opaque-fit gate; stale r33 comments amended.
- `crop/CropActivity.kt` — avatar-mode exports report `EXTRA_USER_FRAMED` as "the user's confirmed composition"; the manual signal still drives the alpha-trim skip.
- `app/src/test/.../R35LogicTest.kt` — NEW: 11 tests (dedupe, picker construction regular/admin, catalog + pickerItems invariants, r34 frames present, opaque-fit gate + the 1.2429× distortion arithmetic).
- `app/src/test/.../R33LogicTest.kt` — the one test pinning the r33 opaque unification updated to the r35-amended semantics (reason recorded in the test).

Untouched: r33/r34 geometry + glow plumbing, the grant model for
regular users, Firebase project/package/accounts/IDs, the main tree's
preserved dirty state (this work is on worktree `~/workspace/WESAL-r35`,
branch `r35-fixes`, base main 99907a0).

## CI evidence
- Run **46286741012** (number 296, HEAD 3ee92e7 — the three original
  fixes): **SUCCESS** (direct `gh run view`).
- Run **46287482336** (number 297, HEAD 007a81e — final code HEAD,
  including the §1b follow-up): **SUCCESS** (direct `gh run view`).
- The only commit after 007a81e is this fixlog's evidence fill-in
  (documentation only, no code change).
