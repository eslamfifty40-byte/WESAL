# FIXLOG R26 — plane switches: proven defects + fix (2026-11-29)

Owner verdict on r25 (2026-11-28 ~23:59): switches don't mark, don't
switch; only Firebase seems to work. Server arms are LIVE (activated
23:52, probes 401 ×8). All defects below are CLIENT-side, proven from
the shipped r25 code (main @ 88e94ef) before any edit.

## PHASE 1 — the traced chain

Surfaces → setters → DataStore → router, per class:

- Settings cards (settings/SettingsScreen.kt:1343-1483) and admin
  cards (admin/AdminVerificationScreen.kt messages card ~4239-4318,
  AdminClassPlaneCard:4015) → SettingsViewModel.setMessagePlane /
  setClassPlane (SettingsScreen.kt:168/223) and AdminViewModel
  saveMessagePlane / saveMessagePlaneAuto / saveClassPlane
  (AdminVerificationScreen.kt:713/742/768) → UserRepository
  .setMessagePlanePreference / .setClassPlanePreference
  (data/repository/UserRepositoryImpl.kt:2598/2820) →
  PlaneAdminGate over ownNumericIdLocal (UserRepositoryImpl.kt:2552)
  → applyMessagePlaneLocally / applyClassPlaneLocally (persist
  desired in UserPreferencesDataStore + hydrate router) → fleet write
  best-effort → UI state from the returned MessagePlanePreference.
- Router consultation: messages — ChatRepositoryImpl.kt:309,
  2343-2347 (effectivePrimary over MessagePlaneRouter.currentConfig);
  presence/profiles — DirectoryMirrorSync.classArmed()
  (DirectoryMirrorSync.kt:51-53) over
  ClassPlaneRouter.presenceMirrorArmed; calls —
  RoutedCallRepository.kt:70-74 (callCreateOrder) + poller :160-212.
- Fleet-doc listener (WesalApplication.kt:153-233, applyClassPlaneFromDoc
  :291-327) is desired-guarded: an outstanding local pick is never
  stomped by a stale doc value.

## PROVEN root causes

### RC-1 — admin panel: the «Supabase» button is DEAD in the default posture
AdminVerificationScreen.kt (messages card): the Supabase button is
`enabled = "message_plane_save" !in busyOps && messagePlane !=
MessagePlaneRouter.Store.SUPABASE`, where `messagePlane` is the
router config's PRIMARY (AdminVerificationScreen.kt:271-272 derives
it from `configFromPlaneValue(selectedWire).primary`). Under
«تلقائي» the primary IS Supabase (core/util/MessagePlaneRouter.kt:135:
WIRE_AUTO → PlaneConfig(primary = SUPABASE, auto = true)). So in the
default posture the button renders disabled: tapping «Supabase»
produces no mark, no switch, no message — literally a dead tap,
while the card's «الوضع الحالي» line simultaneously says «تلقائي».
The button keys on the EFFECTIVE PRIMARY instead of the SELECTED
WIRE VALUE.

### RC-2 — the mark waits on a hanging fleet write (both surfaces)
setMessagePlanePreference / setClassPlanePreference apply the pick
locally FIRST (UserRepositoryImpl.kt:2616/2834) — but they RETURN
the new MessagePlanePreference only after awaiting the fleet write
(updateMessagePlaneConfig / updateClassPlaneConfig, :2620/2837).
That write first awaits getCurrentAdminPermissions()
(UserRepositoryImpl.kt:2267) → computeCurrentAdminPermissions →
isSuperAdmin() (:2210-2233), which performs TWO unbounded
Source.SERVER Firestore gets (.await(), no timeout), then the doc
set().await(). Under the quota-dead conditions the switch exists
for, the setter can hang for tens of seconds before either
ViewModel updates its StateFlow — the radio/mark does not move
while the owner watches. In the admin panel, runOp
(AdminVerificationScreen.kt:393-400) additionally holds the op's
busy flag for the whole hang, disabling every button in the card.

### RC-3 — a gate refusal is invisible in practice (reads as a dead tap)
The setters' gate `require(PlaneAdminGate.isPlaneAdmin(numericId))`
throws BEFORE the local apply (UserRepositoryImpl.kt:2610-2613,
2830-2833): a refused tap persists nothing and marks nothing. The
only feedback is the status banner — in Settings it renders solely
as the FIRST item of the LazyColumn (SettingsScreen.kt:849-857)
while the plane cards sit near the END of the list, so a
scrolled-down admin never sees it; the admin panel likewise renders
its status message at the top of the screen
(AdminVerificationScreen.kt:1533), away from the cards.

### RC-4 — per class, an explicit «Supabase» does not beat the machinery
- Presence+profiles: ClassPlaneRouter.presenceMirrorArmed
  (core/util/ClassPlaneRouter.kt:118-119) is `posture != FIRESTORE`
  — AUTO and SUPABASE postures are behaviorally IDENTICAL for this
  class. The owner's «Supabase» pick for presence/profiles can never
  produce any switch; only «Firestore» (the kill switch) differs.
- Messages: MessagePlaneRouter.effectivePrimary
  (core/util/MessagePlaneRouter.kt:64-74) lets HEALTH overrule an
  explicit pin: with primary = SUPABASE (explicit) but the plane
  marked DOWN by one earlier transport failure (sticky until the
  probe ladder, BackendHealthStore.kt:118-127), routing stays on
  Firestore — the explicit choice is not honored until a probe
  happens to succeed.
- Calls: OK by construction — callCreateOrder
  (ClassPlaneRouter.kt:137-158) puts the plane FIRST under the
  SUPABASE posture regardless of health, and callPollEngaged
  (:171-182) engages under SUPABASE. No change needed.

## DISPROVEN suspects (checked, sound — do not "fix")
- (a) UI selected-state bound to the fleet doc / a Firestore
  listener: NO. Both surfaces bind to the repository preference,
  which is desired-first over DataStore (UserRepositoryImpl.kt:2585,
  2778); the doc listener is desired-guarded (above).
- (b) The gate refusing because the vault/snapshot lack the
  numericId on a healthy device: NOT provable from code — the vault
  is written with numericId by every sign-in path
  (AuthRepositoryImpl.kt:1546/1680/2024, UserRepositoryImpl.kt:1493/
  1594), upsertSavedAccount preserves it when blank
  (UserPreferencesDataStore.kt:495), and the snapshot carries it
  (OwnProfileSnapshot.kt:61; saved at UserRepositoryImpl.kt:501/692).
  The refusal PATH is nevertheless silent-in-practice (RC-3) and is
  fixed to surface honestly in place.
- (d) Admin cards wired to a no-op or fleet-write only: NO — they
  call the same repository setters as Settings. The messages card
  carries RC-1 instead.
- DataStore desired/cached accessors: keys consistent
  (UserPreferencesDataStore.kt:579-702). Application cold-start
  hydration prefers desired over cached (WesalApplication.kt:115-152).

## PHASE 2 — fix (owner placement refinement, 2026-11-29 00:00)

Placement (binding refinement): Settings carries ONE admin-only
«تحويل» row; the admin panel carries ONE entry card; both open the
new dedicated PlaneSwitchScreen (route `plane_switch`,
presentation/WesalNavHost.kt) holding the three class controls.
The sprawled cards are removed from the Settings list
(settings/SettingsScreen.kt) and from AdminSettingsSection
(admin/AdminVerificationScreen.kt, incl. AdminClassPlaneCard and
the VM's plane state/save functions).

Per root cause:
- RC-1: eliminated by construction — the dedicated screen's rows
  key their marked state on the preference's selected WIRE value
  via PlaneSwitchLogic.isMarked, never on a router primary. The
  old admin messages card is deleted.
- RC-2: setMessagePlanePreference / setClassPlanePreference now
  return immediately after the local apply; the fleet write +
  settle moved to UserRepositoryImpl.backgroundScope
  (UserRepositoryImpl.kt, setters). The bootstrap/re-assert loop
  is unchanged as the delivery guarantee.
- RC-3: PlaneSwitchViewModel marks optimistically
  (PlaneSwitchLogic.optimisticPreference — same frame as the tap);
  on refusal it reverts the mark from the repository and renders
  an honest Arabic refusal INSIDE the card
  (settings/PlaneSwitchScreen.kt, refusalText). The screen also
  shows an explicit admins-only explanation when the on-device
  gate says no, instead of dead controls.
- RC-4: MessagePlaneRouter.effectivePrimary — an explicit pin
  (auto=false) is returned as the first attempt regardless of
  health; «تلقائي» keeps the health rules (per-send discovery
  still falls through on infra failure, so a pinned-but-dead
  store costs one attempt, never a message). Presence:
  ClassPlaneRouter.presencePlanePrimary (SUPABASE posture only)
  → MirrorMergeLogic.merge(planePrimary) applies a present plane
  presence row without the fresher-stamp comparison (freshness
  window still gates "online"), wired in
  DirectoryMirrorSync.fetchMergedUser. Calls needed no change
  (pins already honored — regression-pinned in R26LogicTest).
- Shared state rule: PlaneSwitchLogic.resolvedPreference (new,
  core/util/PlaneSwitchLogic.kt) is now the ONE resolution the
  repository's messagePlanePreference / classPlanePreference
  delegate to — desired (local) → cached fleet → «تلقائي».

## PHASE 3 — verification

Unit tests (app/src/test/java/com/wesal/messenger/R26LogicTest.kt,
10 tests): per-class wire round-trips for BOTH routers (control
wire → PlaneSwitchLogic.resolvedPreference over a disagreeing
cached fleet value → the same wire back out of the router's
config/wireName); stored-resolution fallback order (fleet → auto,
garbage-proof); optimistic marking (tap marks the tapped wire in
the same state write; garbage wire marks nothing); explicit pins
beat health (configFromPlaneValue("supabase") vs plane DOWN,
("firestore") vs QUOTA_DEAD); bare (non-pick) configs keep the
stage-2 health rules; AUTO keeps health rules; presence merge —
AUTO keeps the fresher Firestore stamp, the SUPABASE pin lets the
plane row speak first.

Grep-level call-site evidence (run on the merged tree):
- (i) The ONLY callers of the repository setters are
  PlaneSwitchViewModel (settings/PlaneSwitchScreen.kt:136,166) —
  the shared control both entries drive.
- (ii) Settings renders NO plane cards: the only plane element is
  the «تحويل» SettingsRow (settings/SettingsScreen.kt:1219,
  onClick = onOpenPlaneSwitch) inside the unchanged admin gate;
  ClassPlaneSwitchCard is deleted.
- (iii) Each class's consultation reads the same preference the
  screen writes: messages — ChatRepositoryImpl:309/2343 over
  MessagePlaneRouter.currentConfig (hydrated by the same setters
  via applyMessagePlaneLocally); presence — DirectoryMirrorSync
  .classArmed/presencePlanePrimary over ClassPlaneRouter
  .currentConfig(PRESENCE_PROFILES); calls — RoutedCallRepository
  :70 over currentConfig(CALL_SIGNALING).
- Admin panel: entry card (AdminVerificationScreen.kt:4022,
  onClick = onOpenPlaneSwitch) → WesalNavHost.kt:400 navigates to
  Routes.PLANE_SWITCH — the same destination as the Settings row
  (WesalNavHost.kt:278). AdminClassPlaneCard and the in-panel
  plane VM state/save functions are deleted.

CI: branch r26-plane-switch — 46195154330 FAILURE (3 stage-2
health tests; reconciled via PlaneConfig.explicit, see below),
46195648873 FAILURE (wire-parse equality test updated to the
pinned shape), 46196082790 SUCCESS. Main — 46196702711 SUCCESS
(run number 262).

Note on the reconciliation: the first fix made EVERY non-auto
config a pin, which broke stage-2 tests that build bare
PlaneConfig(primary) values. The shipped semantics are narrower
and exact: PlaneConfig.explicit is set ONLY by
configFromPlaneValue for the "firestore"/"supabase" wire picks —
the only path a live config ever takes — so an admin's pick is a
pin, while bare/default/auto configs keep the health rules and
the stage-2 tests stand (one parse-equality test updated to the
pinned shape, noted in its own comment).

## PHASE 4 — release v1.0.0-r26

- versionCode 362 (main run 262 + 100).
- APK 62,180,519 bytes; sha256
  fc93e846988f5be817e2ac18f84d56c68d43006fd6da59ec66d1f161639fc86a.
- Signer cert (parsed from the v2 signing block):
  d59680f8722aae9bc3c744a5f5b4a95761e008c00205f7eaba794bd8d927dc0d
  — MATCHES r11–r25.
- Assets: WESAL.apk AND WESAL-Messenger.apk, both 62,180,519
  bytes; release is Latest.
- tinyurl: resolves (JS preview interstitial from this VM, the
  known r23+ behavior) to the standing GitHub latest-download
  target; the target's bytes verified sha256-identical to the
  release APK.
- /tmp APK copies deleted.
- Device-side proof remains the owner's: the «تحويل» row in
  Settings, the entry in the admin panel, marking on tap, and a
  real switch per class on his handset.


