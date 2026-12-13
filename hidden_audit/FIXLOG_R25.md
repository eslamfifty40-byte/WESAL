# FIXLOG R25 — Full dual-backend migration (failover stages 3A + 4) + per-class admin controls

**Release:** v1.0.0-r25 — https://github.com/eslamfifty40-byte/WESAL/releases/tag/v1.0.0-r25
**versionCode:** 357 (main CI run 46187931591, run_number 257)
**APK:** 62,189,447 bytes, sha256 `2c595192a1d204486b4e71ee67dbdd1b4a3f8c8a5b2db761d3a256e2f2bfe5b4`, assets `WESAL.apk` + `WESAL-Messenger.apk` (identical bytes)
**Signer cert (parsed from inside the v2 block):** `d59680f8722aae9bc3c744a5f5b4a95761e008c00205f7eaba794bd8d927dc0d` — MATCHES r11–r24
**tinyurl:** preview page references `releases/latest/download/WESAL.apk`; `releases/latest` = v1.0.0-r25; downloaded target bytes sha256-identical to the release asset (JS-interstitial caveat as r23/r24 — the owner's phone reaches the file via the preview's download button)
**CI:** branch `failover-stages34` 46185353972 SUCCESS (first attempt 46184930163 failed on one missing `awaitClose` import — fixed dd59a35); main 46186026785 SUCCESS (that build, run 255/vc 355, was superseded before release by the owner-addition build); branch `r25-admin-controls` 46187071267 SUCCESS; main 46187931591 SUCCESS (the released build)
**Commits:** 55aa516 (server, prepared), ce17ebc (phase A+C), 5d44745 (phase B), dd59a35 (import fix), 88e94ef (owner addition: per-class admin controls)

## Owner's binding condition — how it is met

«مبقاش متقيّد في حاجة واحدة»: every traffic class now has a primary home AND an automatic fallback home; Firebase stays the account registry of record everywhere; no single quota can lock the whole app again.

| Class | Primary home | Fallback home | State in r25 |
|---|---|---|---|
| Messages | Supabase plane | Firestore | ACTIVE (unchanged from r23/r24) |
| Presence + profiles | Firestore (writes, r14 gate) + Supabase mirror (dual) | each other, per-read freshness merge | Client ACTIVE-ready; plane arm DARK pending deploy |
| Call signaling | Firestore | Supabase plane (on infra failure / when Firestore known-dead) | Client ACTIVE-ready; plane arm DARK pending deploy |

## ACTIVE in this release (works the moment it is installed)

- All routing machinery for the two new classes, dark-safe: while the Supabase functions are undeployed, every new arm fails as `store_unavailable` → health store marks the plane DOWN → fast-fail on the probe ladder; healthy-day behaviour is byte-identical to r24 and healthy-day invocation spend is ~zero.
- Per-class admin controls (owner addition, see below) — fully functional against the local router + fleet doc today; the Firestore posture / AUTO posture have real effect immediately (kill switch works with zero server deployment).
- Messages plane: untouched, as shipped in r23/r24.

## DARK pending deployment — server side (prepared, NOT deployed)

**Deployment was blocked, proven not assumed:** no `SUPABASE_ACCESS_TOKEN` in the environment; `supabase projects list` → "Access token not provided"; the custom.supabase connector credential is gone since the owner disconnected it (2026-11-28 13:24). Per instructions, everything was prepared and the client ships dark-safe. NOTHING was faked.

Prepared in `WesalAndroid/supabase/` (commit 55aa516):
- `schema.sql` stages 3A+4 section: `profile_mirrors` +24 display/privacy columns; new `presence_state`, `call_signals`, `call_candidates`; guarded atomic `rpc_call_restart_offer`; RLS on, no policies, service-role-only (Pattern A).
- Seven Edge Functions, all `deno check`-clean: `profile-mirror`, `presence-set` (Firestore merge semantics: offline stamp preserves heartbeat; absent activity keys preserve the row's activity), `presence-get`, `call-create`, `call-update` (ackRing/answer/restartOffer/requestRestart/status, participant-checked), `call-candidates` (sender role re-derived server-side), `call-poll` (inbox + per-call modes).
- `config.toml` verify_jwt=false sections for all seven.
- `R25_DEPLOY_RUNBOOK.md` — the exact deploy procedure.

**Exact owner step (one action):** in a main-agent session, supply a full-access Supabase access token («wesal-full»: Database + Edge Functions read-write; Dashboard → Account → Access Tokens) transiently. The agent then runs the runbook (idempotent SQL + 7 function deploys + authenticated smoke suite with two test accounts + cleanup). Until then both new arms stay dark and the app behaves exactly as r24. After the deploy, the arms light up with NO app update (the client is already shipped), and the per-class kill switches (`presencePlane`/`callPlane` fields of `system_config/message_plane`) can disable either arm fleet-wide.

### Live probes (2026-11-28, from this VM, unauthenticated POST {})

| Function | Result |
|---|---|
| profile-mirror | 404 `{"code":"NOT_FOUND","message":"Requested function was not found"}` |
| presence-set | 404 NOT_FOUND |
| presence-get | 404 NOT_FOUND |
| call-create | 404 NOT_FOUND |
| call-update | 404 NOT_FOUND |
| call-candidates | 404 NOT_FOUND |
| call-poll | 404 NOT_FOUND |
| **msg-health (control, deployed stage 0)** | **401 `{"ok":false,"error":"unauthenticated","message":"Firebase ID token missing or invalid"}`** |

The control proves the probe method: a deployed function answers with its own 401 envelope. The seven 404s confirm the new functions are genuinely not deployed (the DARK state above). After the owner's deploy step, the same probes must flip to the 401 envelope — that is the acceptance check, before the runbook's authenticated smoke suite.

## Phase A — presence + profiles (client)

- Presence is **dual-write + merged reads**, not a write-move: Firestore writes stay exactly as today (r14 PresenceWriteGate — change-only + ≤5-min heartbeat; presence was never the quota driver), and the same gate-approved stamps additionally mirror to the plane. Reads take the fresher stamp (`MirrorMergeLogic`). The win is tonight's actual failure: presence/profiles stay READABLE while Firestore reads are dead.
- Profile mirrors are written from the own-profile snapshot refresh points (fingerprinted dedupe in `DirectoryMirrorSync.publishOwnProfile`), privacy-shaped at write time (hidden avatar → empty photoUrl; online/lastSeen hidden flags carried on the row).
- Read paths wired: `UserRepositoryImpl.getUserOnce` (mirror fallback + fresher-presence overlay while Firestore unroutable), `observeUser` (Firestore arm + mirror loop while Firestore is known-unroutable), `observeOwnUserWithPrivateInfo` (infra-error-only one-shot mirror emission — never on PERMISSION_DENIED, so a rules/ban verdict is never papered over), `ChatRepositoryImpl.fetchUserCached` (preview fallback while unroutable). Registry truth (IDs, bans, verification) never leaves Firestore; a mirror renders a profile, it never grants or denies anything.
- Both user-doc listeners now report errors to `BackendHealthStore`, so the health store learns quota death from the read side too.

## Phase B — call signaling (client)

- `RoutedCallRepository` is the injected `CallRepository`; `CallRepositoryImpl` is the untouched Firestore arm. A call lives on exactly ONE home (`CallHomeRegistry`, persisted per account in DataStore — survives process death mid-ring).
- Create walks `ClassPlaneRouter.callCreateOrder`: AUTO = Firestore first, plane on **definitive infrastructure failure only** (RESOURCE_EXHAUSTED/UNAVAILABLE exceptions). A timeout NEVER falls through (a timed-out write may still land; a ghost Firestore copy could double-ring the callee) — the controller's setup timeout owns that case exactly as tonight. Verdict errors (PERMISSION_DENIED etc.) surface as-is. While health already knows Firestore is dead, creates go plane-first (no wasted setup timeout).
- `SupabaseCallSignaling` mirrors the Firestore arm operation-for-operation (round-11 caller stamp chain, ack/answer/restart/request/status, batched ICE writes 800 ms/10, seq-cursor candidate polls at 1.5 s).
- Incoming discovery merges both homes: the Firestore listener (unchanged) + a plane inbox poll engaged only while Firestore is unroutable / a plane call is known / the class is pinned to Supabase — 10 s cadence during an outage (a plane call rings ~10–15 s after placement, inside the 60 s window), 90 s→5 min otherwise, zero invocations on a healthy disengaged day. The listener service's plane poller feeds the SAME `processRingingCalls` tail (ring-ack + FSI presentation + ended-cancellation) with its own seen/acked sets; homes are registered before any ack can route.
- All call contracts preserved untouched: honest states, 60 s `CallTimeoutLogic`, controller-owned ringback/background audio (r21), camera pin (r21), screen pipeline + PiP (r22), FSI notifications. `CallSessionController` and `CallRepositoryImpl` were NOT modified.
- Known cosmetic limit: a plane-homed call writes no Firestore chat call-log line («📞 مكالمة…») — that log's write path is Firestore-only. The call itself is unaffected.

## Phase C — per-class router + ADMIN CONTROLS FOR EVERY CLASS (owner addition 22:29)

The owner required the new planes' switches in the admin settings too — not automatic-only. The r23/r24 message control was generalized per class with no new machinery invented:

- **Repository** (`UserRepositoryImpl`): `classPlanePreference` / `setClassPlanePreference` / `bootstrapAndReassertClassPlanes` mirror `messagePlanePreference` / `setMessagePlanePreference` / `bootstrapAndReassertMessagePlane` one-for-one — same `MessagePlanePreference` view, same on-device `PlaneAdminGate` (vault → snapshot → cache → server; works with Firestore fully dead), local-first flip, best-effort fleet write, re-assert until landed. The fleet write targets the class's own field via the ONE `classPlaneDocField` mapping (PRESENCE_PROFILES → `presencePlane`, CALL_SIGNALING → `callPlane`) in the same `system_config/message_plane` doc.
- **DataStore**: per-class desired values + bootstrap flags mirroring `MESSAGE_PLANE_DESIRED` (`presence_plane_desired`, `call_plane_desired`, …).
- **WesalApplication**: cold-start hydration prefers desired over cached per class; the fleet-doc listener applies the message plane's desired-guard per class (landed pick settles, outstanding pick is never stomped by a stale doc); sign-in re-assert covers the classes.
- **Settings**: two new cards («خادم الحضور والملفات», «خادم إشارات المكالمات») behind the same r24 gate, sharing the message card's shape via `ClassPlaneSwitchCard`.
- **Admin panel**: `AdminClassPlaneCard` three-state cards for both classes; the messages card gains its «تلقائي» button + current-posture line — every class now has تلقائي / Firebase / Supabase on both surfaces, all driving the same shared repository control per class.
- **Wire discipline**: control writes pass the strict `ClassPlaneRouter.normalizeWireValue` (exactly "auto"/"firestore"/"supabase"); doc reads stay tolerant (`configFromWire`). `R25LogicTest.adminControlWireValuesRoundTripExactly` pins UI = DataStore = doc = router.

## Verification evidence (owner instruction 2 — «وشغال صح قبل ما تبعت»)

Beyond CI green (compile + full unit suite incl. 20 R25 tests), the wiring was grep-verified at the call sites (the r21 lesson — a passing helper proves nothing if nobody calls it):

**(a) Each class router is consulted by its live paths**
- Presence writes: `UserRepositoryImpl.kt:1854` `directorySync.publishPresence(...)` inside `updatePresenceHeartbeat` AFTER the PresenceWriteGate passes; `WesalApplication.kt:557` same for lifecycle stamps. Both land in `DirectoryMirrorSync`, whose every method gates on `classArmed()` = `ClassPlaneRouter.presenceMirrorArmed(currentConfig(PRESENCE_PROFILES))` (`DirectoryMirrorSync.kt:56,65,87,137`).
- Profile/presence reads: `UserRepositoryImpl.kt:711` getUserOnce → `fetchMergedUser`; `:625` observeUser mirror loop; `:528` own-profile infra fallback; `:753` presence overlay; `ChatRepositoryImpl.kt:967` preview fallback. Mirror publishing: `UserRepositoryImpl.kt:508,700` `publishOwnProfile`.
- Calls: `RepositoryModule.kt:53` binds `RoutedCallRepository` as THE `CallRepository`; `RoutedCallRepository.kt:74` create → `callCreateOrder`; `:164,208` merged incoming → `callPollEngaged` + `callInboxPollIntervalMs`; `WesalListenerService.kt:360-373` plane call poller → same router decisions. Home routing for observe/ack/answer/restart/candidates/status: `RoutedCallRepository` passim via `CallHomeRegistry.homeOf`.

**(b) Admin controls write exactly what the routers read (no name drift)**
- UI values: `SettingsScreen.kt:2783-2785` options are literally `"auto"/"firestore"/"supabase"` → `viewModel.setClassPlane` (`:1459,1478`) → `setClassPlanePreference`. `AdminVerificationScreen.kt:4049,4056,4063` class-card buttons `onSave("auto"/"firestore"/"supabase")` → `viewModel::saveClassPlane` (`:1898`); messages «تلقائي» → `saveMessagePlaneAuto` (`:742`) → `setMessagePlanePreference(WIRE_AUTO)`.
- Repository: `UserRepositoryImpl.kt:2824` strict-normalizes via `ClassPlaneRouter.normalizeWireValue`; `:2834` `applyClassPlaneLocally` persists the desired value (DataStore keys `presence_plane_desired`/`call_plane_desired`, `UserPreferencesDataStore.kt:214-217`) and hydrates `ClassPlaneRouter.configFromWire`; `:2808` the fleet write is `classPlaneDocField(trafficClass) to normalized` — the single field mapping at `:2702`.
- Fleet read-back: `WesalApplication.kt:171-172` listener reads `snap.getString("presencePlane")` / `getString("callPlane")` → `applyClassPlaneFromDoc` (`:291`) → `hydrateConfig(configFromWire(...))`. Same field names on write and read; same three values end-to-end (unit-pinned).

**(c) Server functions** — see the probe table above: 7× 404 (not deployed, honestly dark) + the deployed control's 401 envelope proving the method. No full E2E is claimed for the new functions; the runbook's authenticated smoke suite runs at deploy time.

**(d) What remains device-only proof (the owner's handset is the only verdict)**
- Everything in (a)/(b) proves the code paths are wired and the values line up; it does not prove behaviour on the handset. Still owner-only: the three Settings cards + panel cards render and flip (incl. with Firestore quota-dead); presence/profiles rendering from the mirror during an outage (after deploy); a plane-homed call ringing the callee during an outage (after deploy); plus the still-pending r22 verdicts (peer-side screen share, PiP) and r24 verdicts.

## Regression discipline

Untouched and verified by diff scope: r18 dedupe + welcome-chat lock, r20 send properties (lock scope, delivered-ack accumulate+flush on both arms), r21 camera pin + controller audio/ringback, r22 screen pipeline + PiP, r23 message switch, r24 PlaneAdminGate + MessageSyncErrorLogic, 60 s ring. `CallRepositoryImpl`, `CallSessionController`, `SupabaseMessageClient` and the message-plane send/read paths were not modified. Package name, Firebase project and google-services.json unchanged; nothing paid.

## Remaining owner steps

1. **Supabase deploy (the one step):** supply the «wesal-full» token transiently in a main-agent session → run `WesalAndroid/supabase/R25_DEPLOY_RUNBOOK.md`. Activates presence/profiles + call signaling planes; no app update needed afterwards.
2. **Console (unchanged, still blocked on the Google sign-in card sent 2026-11-28 10:29):** set `system_config/app_update` latestVersionCode → **357**; deploy the two pending narrow rules arms (welcome-package + official-chat) when in the console.
3. Device verdicts per the test list in the delivery report.

## ACTIVATION addendum (2026-11-28, owner-authorized deploy session)

The one owner step from the runbook was executed: a resource-scoped
token («wesal-deploy-3» — Database read+write + Edge Functions
read+write for this project only, created by the owner at the agent's
direction, used transiently and never stored) drove the Management
API directly.

**SQL — Stages 3A + 4 APPLIED** via `POST /v1/projects/<ref>/database/query`
(HTTP 201). Verified immediately after: `presence_state`,
`call_signals`, `call_candidates` all exist (3/3), and
`profile_mirrors` now carries `display_name` (1/1).

**Functions — 7 of 7 DEPLOYED ACTIVE** via the multipart deploy route
(metadata `{entrypoint_path: "index.ts", verify_jwt: false}` + file
parts `index.ts`, `../_shared/phone.ts`, `../_shared/msg.ts`):

| Function | Deploy | Version | verify_jwt |
|---|---|---|---|
| profile-mirror | HTTP 201 ACTIVE | 1 | false |
| presence-set | HTTP 201 ACTIVE | 1 | false |
| presence-get | HTTP 201 ACTIVE | 1 | false |
| call-create | HTTP 201 ACTIVE | 1 | false |
| call-update | HTTP 201 ACTIVE | 1 | false |
| call-candidates | HTTP 201 ACTIVE | 1 | false |
| call-poll | HTTP 201 ACTIVE | 1 | false |

**Smoke probes — unauthenticated POST, before → after:**

| Function | Before | After |
|---|---|---|
| profile-mirror | 404 NOT_FOUND | 401 `{ok:false, error:"unauthenticated"}` |
| presence-set | 404 NOT_FOUND | 401 `{ok:false, error:"unauthenticated"}` |
| presence-get | 404 NOT_FOUND | 401 `{ok:false, error:"unauthenticated"}` |
| call-create | 404 NOT_FOUND | 401 `{ok:false, error:"unauthenticated"}` |
| call-update | 404 NOT_FOUND | 401 `{ok:false, error:"unauthenticated"}` |
| call-candidates | 404 NOT_FOUND | 401 `{ok:false, error:"unauthenticated"}` |
| call-poll | 404 NOT_FOUND | 401 `{ok:false, error:"unauthenticated"}` |
| msg-health (control) | 401 unauthenticated | 401 unauthenticated (unchanged) |

Both plane arms are now LIVE server-side; the r25 client engages
them per class on its own health probes — no app update was needed.
Not yet run: the runbook §3 authenticated two-account smoke suite
(presence/profile/call round-trips with real Firebase ID tokens) —
that remains a device-side/first-use verification, alongside the
owner's handset verdicts. The deploy token can now be revoked from
Dashboard → Account → Access Tokens; the stored connector credential
is unchanged (still the narrow read-only one).
