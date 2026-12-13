# FIXLOG R27 — «تحويل» admin-panel-only + per-class «حفظ» + no-stomp persistence + admin screenshot exemption (2026-11-29)

Owner verdict on r26 (2026-11-29 01:47 + 01:50): (1) the «تحويل»
screen works, but the Settings row must GO — the screen is
admin-private, reachable ONLY from inside the admin panel;
(2) his per-class picks do NOT stick — choose → exit → re-enter →
back to «تلقائي»; he requires a «حفظ» (Save) button under EACH
class control that commits the pick permanently; (3) ONLY admin
accounts (10001/10002) may take screenshots/recordings anywhere in
the app; regular users stay blocked; (4) before sending, prove the
switch actually switches («قبل ما تبعت تتأكد إنه اشتغل واتنقل»).

## PHASE 1 — the revert, proven from the shipped r26 code

### RC-A (the visible revert — the owner's exact symptom)
`PlaneSwitchViewModel.init` (settings/PlaneSwitchScreen.kt:106-112,
r26) ran, in ONE coroutine:

```kotlin
runCatching { userRepository.bootstrapAndReassertMessagePlane() }
runCatching { userRepository.bootstrapAndReassertClassPlanes() }
refreshAll()
```

When an explicit pick is outstanding (desired != cached fleet
value), `bootstrapAndReassertMessagePlane`
(UserRepositoryImpl.kt:2627ff) ends by AWAITING
`updateMessagePlaneConfig(desired)` → `getCurrentAdminPermissions()`
(:2267) → `computeCurrentAdminPermissions` → `isSuperAdmin()`
(:2210-2233), which performs TWO unbounded `Source.SERVER`
Firestore gets plus the doc `set().await()` — no timeout anywhere.
Under the quota-dead conditions the switch exists for, that await
hangs far beyond the owner's glance, so `refreshAll()` never
executes while he watches. Meanwhile the three StateFlows still
hold their INITIAL values — `MessagePlanePreference()` whose
`selectedWire` DEFAULTS TO `"auto"` (domain/model/WesalModels.kt:222).
Re-entering the screen therefore shows «تلقائي»: the screen's
initial state came from a hard-coded default, not from the saved
local preference, and the refresh that would have corrected it was
queued behind a hanging network re-assert. (The class bootstrap has
the same shape: an awaited `updateClassPlaneConfig` per class
before the same refresh.)

### RC-B (a true persistence stomp — the settle race)
The setters' background settle ran UNCONDITIONALLY on fleet-write
success (UserRepositoryImpl.kt:2617-2623 messages; the class twin
in `setClassPlanePreference`):

```kotlin
updateMessagePlaneConfig(normalized).onSuccess {
    prefs.setCachedMessagePlaneValue(normalized)
    prefs.clearDesiredMessagePlaneValue()
}
```

If the admin applies a NEWER pick after that write launched (the
write hangs for tens of seconds under dead quota — RC-2 of r26),
the stale settle still fires when the old write lands: it caches
the OLDER value and CLEARS THE NEWER PICK's desired. With desired
gone, `PlaneSwitchLogic.resolvedPreference` and the fleet-doc
listener both treat the older value as truth — the newer pick is
silently lost. The same unconditional settle shape existed in both
bootstrap functions' final write and in the doc listener's
landed-pick branch (WesalApplication.kt) — every settle point is
guarded in r27 (below).

### What was NOT the cause (checked, sound — not "fixed")
- DataStore keys/accessors (UserPreferencesDataStore.kt:579-702):
  desired/cached keys consistent; cold-start hydration prefers
  desired over cached (WesalApplication.kt:115-152).
- The doc listener's desired-guard itself: an outstanding pick is
  never hydrated over (WesalApplication.kt:194-233,
  applyClassPlaneFromDoc :291-327) — only its SETTLE (clear) was
  unguarded against a pick landing mid-flight (RC-B).
- The bootstrap seed: it writes «تلقائي» ONLY when desired==null
  AND cached==null (an explicit pick blocks it) — now additionally
  pinned as the pure rule `PlaneSwitchLogic.docSeedApplies`.

## PHASE 2 — the fix

### 1. Placement (owner order 1)
- settings/SettingsScreen.kt: the admin «تحويل» SettingsRow is
  DELETED (with the `onOpenPlaneSwitch` parameter, the composable's
  `isPlaneAdmin` collect, and SettingsViewModel's now-purposeless
  `_isPlaneAdmin` gate flow + init).
- presentation/HomeScreen.kt: the `onOpenPlaneSwitch` parameter and
  its pass-through to SettingsScreen are deleted.
- presentation/WesalNavHost.kt: the HOME composable no longer
  passes any plane-switch navigation. The ADMIN_VERIFICATION
  composable's wiring is untouched.
- Grep proof (below): exactly ONE `navigate(Routes.PLANE_SWITCH)`
  remains in the tree — inside the admin-panel destination.

### 2. No-stomp persistence (the root fix)
New pure rules in core/util/PlaneSwitchLogic.kt:
- `docSeedApplies(desiredWire, normalize)` — a fleet-doc/bootstrap
  value may seed the local preference ONLY when no local pick
  exists (`normalize(desired) == null`; blank/garbage is no pick).
- `settleApplies(currentDesiredWire, writtenWire, normalize)` — a
  settle (cache the written value + clear desired) may run ONLY
  while the outstanding desired is STILL exactly the written value.

Applied at EVERY settle point, each re-reading the desired at
settle time:
- UserRepositoryImpl: the message setter's background settle; the
  class setter's background settle; both bootstrap functions'
  final-write settles; both bootstrap functions' live-doc YIELD
  settles (adopt the fleet value only while the desired is still
  that same bootstrap seed — `desiredIsBootstrap && settleApplies`).
- WesalApplication: the doc listener's landed-pick clear
  (messages) and `applyClassPlaneFromDoc`'s landed-pick clear
  (per class).
The local pick is now authoritative end-to-end: setters persist it
locally first (unchanged r23-r26), the fleet doc is written FROM
it, and no doc/bootstrap/settle path can write over it. The
bootstrap `desired == cached → clearDesired` early-out is
deliberately unguarded: it clears only a pick IDENTICAL to the
fleet value, whose resolution is the same value either way.

### 3. The «حفظ» save model (owner order 2)
- Pure model in PlaneSwitchLogic: `PlaneCardState(savedWire,
  stagedWire, fleetSynced)` + `cardStateFrom` / `stagePick` /
  `hasUnsavedPick` / `commitSaved` / `revertStaged`.
- PlaneSwitchViewModel rewritten: per-card card-state flows;
  `stageMessagePlane` / `stageClassPlane` move ONLY the staging;
  `saveMessagePlane` / `saveClassPlane` call the EXISTING
  repository setters with the staged wire — success commits
  (saved := returned preference, «تم الحفظ» shows in the card),
  refusal reverts the staging to the saved value and shows the
  honest Arabic explanation IN THE CARD (r26 behavior kept).
  Leaving without saving changes nothing.
- The RC-A display defect is removed structurally: init refreshes
  FIRST in its own launch (pure local DataStore reads — the cards
  open on the SAVED picks), bootstrap/re-assert runs in a SEPARATE
  launch and re-reads after; a mid-edit card with an unsaved pick
  is never clobbered by a refresh.
- Kept from r26: setters return after local apply (fleet write in
  background), explicit picks attempted first regardless of health
  (PlaneConfig.explicit), in-card refusal messages.

### 4. Admin-only screenshot exemption (owner order 3)
- ONE pure decision, core/util/ScreenshotProtectionPolicy.kt:
  `applySecureFlag(isAdmin, protectionToggleOn) = !isAdmin &&
  protectionToggleOn`. Admin ⇒ FLAG_SECURE never applied, in every
  window, regardless of the toggle. Non-admin ⇒ the surface's
  previous decision passes through unchanged (chat policy
  `shouldSecureChat`, hidden-list open, story non-owner, call
  windows' always-on, MainActivity toggle).
- Identity: `UserRepository.observeIsAdminOnDevice()` (new) — the
  PlaneAdminGate verdict over the SAME ordered on-device sources
  as the plane gate (DataStore account vault → own-profile
  snapshot), re-resolved live whenever the auth account or the
  vault changes (account switch to an admin lifts protection;
  switching away re-applies it). No Firestore server read is ever
  awaited; false (fail-secure, protection ON) until an admin
  identity is positively established locally.
- Every FLAG_SECURE site gated (grep table below): MainActivity
  (toggle effect; the onCreate pre-frame add stays as the
  fail-secure default and the gated effect corrects it the moment
  the verdict resolves), ChatDetailScreen (incl. its SideEffect
  re-assert, which keys on the same gated value), ChannelDetail
  Screen, ChatsListScreen hidden list, StoriesScreen story viewer,
  CallActivity, IncomingCallActivity (both: initial add +
  lifecycleScope collector applying the decision live).
- Exposure: `isAdminOnDevice` StateFlow added to MainViewModel,
  ChatDetailViewModel, ChannelsViewModel, ChatsListViewModel,
  StoriesViewModel; the two call activities inject UserRepository
  directly.
- Honest note: for an admin, the r22 screen-share protection
  consequence flips with the exemption — while an ADMIN shares his
  screen, his own call window is no longer blacked out of the
  capture (his explicit order: admins exempt everywhere).

## PHASE 3 — verification

### Unit tests (app/src/test/java/com/wesal/messenger/R27LogicTest.kt, 11 tests)
- docSeedApplies: any existing pick (all three wires, BOTH
  routers' normalizers) blocks seeding; null/blank/garbage leaves
  it open.
- settleApplies: settles only while desired == written; a newer
  pick blocks the older write's settle; null desired and garbage
  written values never settle.
- The owner's sequence end-to-end at the logic level: supabase
  pick → firestore pick → supabase's late settle refused →
  resolvedPreference still returns firestore; firestore's own
  settle then applies.
- Card model: opens staged == saved; staging moves only staged;
  staging back clears the unsaved flag; garbage stages nothing
  (assertSame); save commits staged → saved and a reopened card
  equals the committed state; refusal keeps saved and reverts
  staging.
- applySecureFlag truth table (admin × toggle) + composition with
  shouldSecureChat (non-admin hidden chat stays secured with the
  toggle OFF; admin exempt on the same chat).

### Grep wiring evidence (run on the final tree)
(i) Placement — the ONLY navigation to the switch screen is the
    admin panel's:
    - `grep -rn "navigate(Routes.PLANE_SWITCH)"` → ONE hit:
      WesalNavHost.kt:399, inside `composable(Routes.ADMIN_VERIFICATION)`.
    - `grep -rn "onOpenPlaneSwitch"` → only AdminVerificationScreen
      (param :1252, pass :1755, section param :3873, «فتح التحويل»
      onClick :4022) + WesalNavHost.kt:399. SettingsScreen and
      HomeScreen: ZERO hits.
(ii) Save buttons call the real setters:
    - PlaneSwitchScreen.kt: `onSave = { viewModel.saveMessagePlane(isEnglish) }`
      / `saveClassPlane(...)`; the VM calls
      `userRepository.setMessagePlanePreference(staged)` /
      `userRepository.setClassPlanePreference(trafficClass, staged)`
      — the same repository setters r23-r26 wired.
    - The Save Button is `enabled = PlaneSwitchLogic.hasUnsavedPick(cardState) && !saving`.
(iii) The screen's initial state reads the SAVED local preference:
    - PlaneSwitchViewModel.init: `viewModelScope.launch { refreshAll() }`
      is a separate launch from the bootstrap launch; refreshAll
      reads `userRepository.messagePlanePreference()` /
      `classPlanePreference(...)` → `PlaneSwitchLogic.resolvedPreference`
      over the DataStore desired/cached values.
(iv) Every FLAG_SECURE application goes through applySecureFlag:
    - MainActivity.kt:119 (toggle effect), ChatDetailScreen.kt:209
      (`secureThisChat`, also driving the SideEffect re-assert),
      ChannelDetailScreen.kt:128 (`secureChannel`),
      ChatsListScreen.kt:98 (`secureHiddenList`),
      StoriesScreen.kt:861 (`secureStory`), CallActivity.kt:275,
      IncomingCallActivity.kt:71 (both collectors with
      protectionToggleOn = true over the initial fail-secure add).
    - The only other FLAG_SECURE adds are the three fail-secure
      pre-verdict adds (MainActivity onCreate, both call
      activities' onCreate), each immediately governed by its
      gated effect/collector; ChatDetailScreen's onDispose clears
      and CallActivity's onDestroy clear are removals, not applies.

### Scope B — a SAVED pick changes the plane actually used («اشتغل واتنقل»)
The chain, at the live call sites (all pre-existing consumption
points, re-grepped on the final tree):
- SAVE: PlaneSwitchScreen «حفظ» → UserRepositoryImpl
  .setMessagePlanePreference / .setClassPlanePreference →
  applyMessagePlaneLocally / applyClassPlaneLocally persist the
  wire in DataStore AND hydrate the routers in the same call
  (UserRepositoryImpl.kt:2609 MessagePlaneRouter.hydrateConfig;
  :2837 ClassPlaneRouter.hydrateConfig).
- MESSAGES: ChatRepositoryImpl.kt:309-310 and :2343-2344 resolve
  `MessagePlaneRouter.effectivePrimary(MessagePlaneRouter
  .currentConfig(), health)` — the config the save hydrated; an
  explicit wire pick parses via configFromPlaneValue to
  PlaneConfig.explicit, which effectivePrimary attempts FIRST
  regardless of health (r26, regression-pinned in R26LogicTest).
- PRESENCE+PROFILES: DirectoryMirrorSync.kt:56-57
  `classArmed()` = ClassPlaneRouter.presenceMirrorArmed(
  currentConfig(PRESENCE_PROFILES)); :144-145 the merge reads
  ClassPlaneRouter.presencePlanePrimary(currentConfig(...)) — the
  SUPABASE pin makes the plane's rows speak first (r25/r26).
- CALLS: RoutedCallRepository.kt:70-74 builds the create order
  from ClassPlaneRouter.currentConfig(CALL_SIGNALING) via
  callCreateOrder; :160-164 the outage poller engages via
  callPollEngaged over the same config.
So a saved pick is not a display preference: it re-hydrates the
exact router configs the send path, the merged presence/profile
reads, and the routed call repository consult on every operation.

### Regression discipline
Untouched: dedupe-accounts guard, official welcome-chat lock,
camera pinned pair + targeted switch, screen-share pipeline + PiP,
60s ring + CallTimeoutLogic, controller ringback/audio, r20/r23
send-path properties, r25 merged-read fallbacks, WhatsApp chooser,
contacts order. The r26 test suite stands unmodified.

## PHASE 4 — release v1.0.0-r27

- Branch CI (r27-plane-save): run 46203938441 SUCCESS (direct
  `gh run view --json status,conclusion`). Fast-forward merge to
  main (b911723..7ae6272). Main CI: run 46204651529 SUCCESS,
  run_number 265 → **versionCode 365**.
- Release v1.0.0-r27 (Latest): assets `WESAL.apk` AND
  `WESAL-Messenger.apk`, each **62,190,851 bytes**; sha256
  **8a4efb178c2437c921bdb25160efadb8a38313f6086f49ff5514aa898ae76562**.
- Signer cert (parsed from the v2 signing block):
  d59680f8722aae9bc3c744a5f5b4a95761e008c00205f7eaba794bd8d927dc0d
  — MATCHES r11–r26.
- tinyurl: from this VM it serves the known JS preview
  interstitial; its standing destination (GitHub latest-download
  target) was downloaded and verified sha256-identical to the
  release APK above.
- /tmp APK copies deleted.
- Tests: R27LogicTest (11 tests) + the full existing suite
  (incl. R26LogicTest, unmodified) green in both CI runs.
- Device-side proof remains the owner's: the «تحويل» screen only
  inside the admin panel, per-card «حفظ» committing picks that
  survive exit/re-entry, a real per-class switch, and admin
  screenshots working while regular users stay blocked.
- Console follow-up (owner-side, unchanged from r26): set
  system_config/app_update latestVersionCode/minSupported → 365.
