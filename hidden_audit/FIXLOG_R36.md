# FIXLOG R36 — wiring-level audit of the r35 fixes (branch `r36-audit-fixes`, NOT merged, NOT released)

Owner report after installing r35 (v1.0.0-r35, versionCode 399): «لسه في مشاكل»
("problems remain", no specifics). All 521 r35 unit tests pass, so this round
audited the WIRING between the tested pure logic and the real screens/state —
every flow traced end-to-end in the shipped code. Per-target verdicts below,
each with the decisive file/line evidence, whether "defect fixed" or
"path verified clean".

## NOT DONE / حدود صريحة (read first)

1. **Nothing is device-verified.** This is a code-level audit + fixes + CI.
   The owner's on-device test remains the only verdict.
2. **Deployed-vs-repo `firestore.rules` parity is unverifiable from here.**
   The target-3 trace holds against the repo rules
   (`WesalAndroid/firestore.rules`). Several arms in that file are marked
   NOT YET DEPLOYED (profile_visitors, the welcome-badge arm); the arms the
   frame flows rely on (super-admin arms, round-2 frame self-pick carve-out)
   are old, but if the deployed rules differ, first-wear behaviour differs
   with them. Deploying rules is an owner-console step, unchanged by r36.
3. **The Supabase profile mirror still has no `glow_blend` column**
   (r34 known gap, unchanged): the client publishes and reads the field
   (SupabaseDirectoryClient.kt:70, :123) but the deployed `profile-mirror`
   function/table drops it. On a quota-dead mirror-fallback session the
   owner's own `glowBlend` reads "" — the «إطاري» chooser shows the frame
   default and his avatars render the default glow until Firestore is back.
   Firestore (the field's home) carries it everywhere else. Server pass
   still needs the owner's transient dashboard-token session.
4. **Large animated GIF frame uploads still fail honestly.** The r36 inline
   fallback for `processAndStoreRawGif` only covers GIFs ≤ 700 KB; a larger
   GIF keeps throwing the real Storage exception (a multi-MB data URL would
   break the Firestore 1 MiB document limit). The admin UI already renders
   that failure visibly.
5. **D1/D2 add no new unit tests**: neither fix introduces pure logic (both
   are Android bitmap/network wiring), so there was nothing JVM-testable to
   add for them. The call-path fixes below DO add pure-logic tests
   (`R36CallTerminationTest`, 7 tests). The full existing suite (incl.
   R35LogicTest) is the regression net.
6. **Call media (C1/C2 root layer) cannot be fully proven from here.**
   The shipped builds DO carry TURN configuration — CI run 301's log
   prints «TURN is configured for this build» and the three
   `WESAL_TURN_*` repo secrets exist (set 2026-11-25/26). Whether those
   credentials are still VALID at the TURN provider is not verifiable
   from code or CI; they have never been rotated (owner-side step,
   standing item). If they are dead, ICE fails on exactly the
   carrier-NAT paths the owner tests on, and no client fix changes that.
7. **A dead callee process cannot ring** (standing design limit,
   unchanged): FCM push is undeployed on the managed Firebase project,
   so if the callee's app process and its START_STICKY listener service
   are both dead, no signaling home can wake her phone. C1's trace
   covers the live-process paths on both homes.
8. **Plane-homed calls write no Firestore chat call-log entry**
   (pre-existing, cosmetic): `SupabaseCallSignaling` never calls the
   Firestore upsert, so a Supabase-homed call leaves no «مكالمة …» entry
   in the DM history at all. Not changed in r36 (documented in that
   file's header since the Phase-B migration).
9. **C3's PiP refusal cannot be pinned from code.** The entry chain is
   complete (see C3 trace); the remaining suspects are device-side —
   the ColorOS per-app PiP permission being off, or the window's
   FLAG_SECURE (set at CallActivity onCreate:267, cleared only once the
   on-device admin identity resolves, :275-278) rendering the PiP
   surface blank on OEM builds. r36 adds refusal logging to
   `tryEnterPip` so a future device report carries evidence; the
   decisive check is on-device (app settings → Picture-in-Picture
   allowed for WESAL, and `logcat -s WesalCallActivity` during a call).

## DEFECTS FOUND + FIXED

### D1 (Target 1) — Official identity photo could NEVER be changed
- **Root cause:** `AdminVerificationScreen.kt` `updateOfficialIdentityPhoto`
  (the §9.6 editor for the official chat / team channel / 10001 account
  photo) uploaded via the profile-media helper and then explicitly REJECTED
  any inline payload: `if (uploaded.isBlank() || uploaded.startsWith("data:"))`
  → «تعذر رفع صورة الهوية الرسمية». Storage is unprovisioned on this
  project, so pre-r35 the helper threw (→ blank → rejected) and post-r35 it
  returns a data URL (→ rejected). The flow was dead under BOTH behaviours.
  The repository side was never the blocker: `updateOfficialChatIdentity`
  (UserRepositoryImpl.kt:5188) accepts any non-blank string and writes it to
  the channel doc, every official chat doc, and the 10001 user doc (:5262).
- **Fix:** the `startsWith("data:")` rejection is removed (blank still
  fails); the stale round-4 doc comment is rewritten with the r36 rationale.
  The official avatars render through the same WesalAvatar pipeline as
  personal avatars, which decodes data: URLs natively (WesalImageModel.kt).
  This closes the gap r35's fixlog flagged as still-open.
- Files: `admin/AdminVerificationScreen.kt` (1 condition + comment).

### D2 (Targets 1/4 class) — Custom frame upload / frame-image replace always failed
- **Root cause:** `WesalFrameLibrary.processAndStore` and
  `processAndStoreRawGif` were Storage-only since round 4 removed their
  base64 fallback "on the assumption Storage would be provisioned". On this
  project every admin "upload new frame" (`uploadNewFrame`, :498) and
  "replace frame image" (`replaceFrameImage`, :540) threw the Storage
  exception — no custom frame could ever be added or re-imaged from the
  panel (the UI did surface the failure honestly as «فشل الحفظ»).
- **Fix (same pattern as r35's avatar fix):** Storage is still tried FIRST;
  on failure the processed artwork is stored inline —
  `encodeFrameInline()` encodes the transparent bitmap as WebP (lossless on
  API 30+, lossy q92 fallback), stepping dimensions ×0.75 until the payload
  fits `INLINE_FRAME_MAX_BYTES = 700_000` (~0.94 MB base64, inside the
  Firestore 1 MiB doc limit); GIFs ≤ 700 KB are stored as a data URL too.
  Rendering support proven, not assumed: `resolve()` returns the doc's
  imageUrl and WesalAvatar loads frame artwork via
  `wesalImageModel(frame.imageUrl)` (WesalComponents.kt:806-808), which
  decodes data: URLs.
- Files: `core/util/WesalFrameLibrary.kt` (imports, constant, both
  process functions + `encodeFrameInline`).

### D3 (C2) — End action did NOT tear the session down («المكالمة ما بتقفلش»)
- **Root cause:** `CallSessionController.endCall()` (CallSessionController.kt,
  pre-r36 :678-695) awaited the ENDED stamp BEFORE tearing down:
  `scope.launch { runCatching { callRepository.updateCallStatus(ENDED) }; terminate(LOCAL_HANGUP) }`.
  On the Firestore arm `updateCallStatus` suspends on a document
  `.update().await()` whose ACK can hang unboundedly in an adverse network
  state (the r13 lesson this codebase already learned for `initiateCall`,
  which got a `withTimeoutOrNull`; `endCall` never did). While the stamp
  hung, `terminate()` never ran: the session, the in-call UI and the call
  notification all stayed alive — the call visibly refused to close. The
  same await-before-terminate pattern sat in three more terminal paths:
  the media-failure watchdog, the no-answer (MISSED) path, and
  `startIncomingAnswer`'s offer-timeout path.
- **Fix:** at all four sites the order is now terminate-FIRST (synchronous
  in `endCall`, so session/UI/notification die with the tap itself),
  stamp detached in a plain `scope.launch` (NOT a session job, so
  `terminate()` cancelling session jobs cannot kill it). Stamp delivery
  semantics are unchanged (best-effort, `runCatching`) — it just no longer
  gates local teardown. This is guarantee (a) of the owner's C2 spec.
  Exit-path inventory (all traced): in-call end button
  (CallActivity:937 → `endCall`), PiP end action + notification END
  (CallActionReceiver ACTION_END_CALL → `endCall`), notification REJECT
  and IncomingCallActivity reject (:161) stamp REJECTED directly (no
  local session exists on those paths — nothing to tear down),
  CallActivity.onDestroy (:978-985) touches nothing but the proximity
  lock (by design), Back = detach only (owner's standing rule).
- Files: `calls/CallSessionController.kt` (4 sites).

### D4 (C2) — Media-failure watchdog could be starved forever by ICE flapping
- **Root cause:** `startMediaFailureWatchdog` (pre-r36 :636-668) used
  `collectLatest` over (ice, connection, answeredAt) with
  `delay(MEDIA_FAILURE_GRACE_MS)` inside the block — EVERY state
  transition restarted the 25 s countdown from zero. During an ICE
  restart cycle (FAILED → CHECKING → DISCONNECTED → FAILED …, the
  manager's restart machinery at WebRtcCallManager:381-400) transitions
  arrive faster than 25 s apart, so the countdown never completed: an
  answered session sat in «انقطع الاتصال — جاري إعادة المحاولة...»
  unboundedly (the callee's phone in the owner's 19:59 photo). Arming
  was NOT the defect: `mediaFailureWatchdogArmed(hasConnected ||
  answered)` is satisfied on the callee side (her `_answeredAtMs` is set
  when the doc goes ACTIVE, in `listenToCallAndCandidates`).
- **Fix:** persistent deadline. New pure helpers in `CallTimeoutLogic` —
  `mediaBadSince(previous, isBadNow, nowMs)` pins the episode start at
  the first bad observation and clears it on a good one;
  `mediaFailureDue(badSinceMs, nowMs)` fires at start + grace. The
  watchdog keeps its `collectLatest` shape, but a restart can now only
  shorten the remaining wait (`remaining = grace − (now − badSince)`),
  never extend the deadline; a genuine recovery still cancels outright.
  This bounds the retry state (guarantee (b)). Guarantee (c) — a remote
  ENDED landing mid-retry terminates the peer session — was already
  wired and is re-verified in the C2 trace below (`observeCall` →
  ENDED → `terminate(PEER_ENDED)` in `listenToCallAndCandidates`).
- Tests: `R36CallTerminationTest` (7 tests, incl. a flap replay: bad
  from t=0 with a transition every 5 s must be due exactly at t=grace).
- Files: `core/util/CallTimeoutLogic.kt`, `calls/CallSessionController.kt`,
  `app/src/test/.../R36CallTerminationTest.kt`.

### D5 (C2) — Shared chat call-log entry could only be finalized by the caller
- **Root cause:** `CallRepositoryImpl.upsertChatCallLog` (:521-594)
  creates the `call_<callId>` DM message at `initiateCall` with the
  CONNECTING summary («… • جاري الاتصال...»), but its update branch
  required `msgSnap.getString("senderId") == myUid` — and the message's
  senderId is ALWAYS the callerId (set at creation), so only the
  CALLER's client could ever finalize the entry. `updateCallStatus`
  calls the upsert for ACTIVE/ENDED/REJECTED/MISSED on whichever side
  stamps; when the CALLEE's client stamped the terminal status (her
  watchdog ENDED, her REJECTED), the shared entry stayed at
  «جاري الاتصال...» forever — the owner's stuck 07:04 chat entry. (The
  chat-list preview below the branches already updated from either
  side, which is why the list looked right and the in-chat bubble did
  not.)
- **Fix:** the update branch now requires the message to be the caller's
  call-log (`senderId == callerId`, the integrity guard) AND the writer
  to be a participant (`myUid == callerId || myUid == calleeId`).
  Creation stays caller-only. One-line condition change + comment.
- Files: `data/repository/CallRepositoryImpl.kt` (1 condition + comment).

## TARGET-BY-TARGET TRACES

### Target 1 — Photo change: VERIFIED CLEAN except D1/D2 above
Entry points enumerated (every UI path that sets the avatar):
- ProfileScreen header avatar tap (ProfileScreen.kt:1048) and edit-form
  avatar row (:1181) → source sheet (:2166) → gallery/camera →
  `launchCropFor` (:774) → CropActivity → result handler (:761) →
  preview-confirm dialog → `viewModel.saveImages` (:1807) →
  `updateProfileImages` (UserRepositoryImpl.kt:1678).
- Edit-profile form Save (:1488) → `saveFullProfile` → `updateProfile`
  (UserRepositoryImpl.kt:1482).
- Admin official identity (D1). CameraHubScreen: NO avatar-set path exists
  (its only avatar reference is a chat-row display, CameraHubScreen.kt:447).
- Registration-time photo (AuthRepositoryImpl.kt:1946) uses the same helper.
Both repository writers reach the r35 inline fallback
(`uploadProfileMediaToStorageOrSmallFallback`, ImageEncode.kt:242):
updateProfile at UserRepositoryImpl:1580/:1616 (avatar + cover),
updateProfileImages at :1699/:1725. updateProfile fails honestly when the
upload is blank (:1591-1595); updateProfileImages checks non-blank (:1707)
and does a SERVER read-back equality check on photoUrl/coverUrl (:1746).
The only other direct `uploadRawBytesToStorage` callers are the helper
itself and the subscription-ID flow (UserRepositoryImpl:3307), which has
its own inline fallback — plus WesalFrameLibrary (D2).
Read-back: ProfileScreen / SettingsScreen / AdminVerificationScreen all
take the user from `observeCurrentUser()` (ProfileScreen.kt:140,
SettingsScreen.kt:115), a live Firestore snapshot listener
(`observeOwnUserWithPrivateInfo`, UserRepositoryImpl:478) whose merge is
`pub.photoUrl.ifBlank { privatePhotoUrl }` (:494) — the just-written public
value wins — and whose every emission refreshes the on-device snapshot
(:512-518). Both writers also upsert the saved-account vault directly
(updateProfile :1653-1668, updateProfileImages :1760-1777). The header's
local crop-preview state (`selectedAvatarUri`, :720) is cleared on ANY save
outcome by the LaunchedEffect at :726-732, so the screen never keeps
showing an unsaved photo (round-9 fix, verified present).
Large-photo path: `uriToBase64Smart` decodes with inSampleSize bounded to
≤ 2× maxSide (ImageEncode.kt:31-41), applies EXIF rotation (:42-57), and
caps output (PNG ≤ 260 KB, WebP ≤ 280 KB, JPEG branch bounded at 512 px /
q84 for avatars) — a full-size OPPO camera photo cannot OOM or blow the
document limit; an undecodable image returns "" → the honest error path.
Cropper verdict threading: CropActivity reports
`reportedUserFramed = userFramed || MODE_CIRCLE_AVATAR || MODE_SQUARE`
(CropActivity.kt:940-943) → AvatarCropHelper.isUserFramed →
pendingCropUserFramed → saveImages(userFramed) → updateProfileImages stamps
`photoUserFramed` (:1721) — the r35 (1b) as-is contract reaches the doc.
Render-side caches are keyed by the photo string itself
(`wesalImageCacheKey` = length + hashCode of the data URL,
WesalImageModel.kt:362-368; bounds/cutout caches keyed by it,
WesalComponents.kt:286-301), so a changed photo can never be served the
previous photo's bitmap or bounds.

### Target 2 — «إطاري» admin visibility: VERIFIED CLEAN
ProfileScreen passes the REAL session values (ProfileScreen.kt:1844-1850):
`isAdminAccount = OfficialChatLockLogic.isAdminNumericId(myUser?.numericId)`
with `myUser` = `viewModel.currentUser` (observeCurrentUser, above) and
`allBuiltinIds = WesalFrameCatalog.allFrames.map { it.id }`.
Types line up end-to-end: `WesalUser.numericId` is a String
(WesalModels.kt:203); the doc parser accepts string OR long storage
(UserRepositoryImpl:173); `Constants.ADMIN_NUMERIC_IDS` =
["10001","10002"] strings (Constants.kt:61-63);
`isAdminNumericId` trims + compares strings (OfficialChatLockLogic.kt:39-40)
— no Int/Long/String or publicId confusion anywhere in the chain.
Session shapes: (a) live listener — numericId from the user doc;
(b) quota-dead, nothing emitted yet — the fallback loop
(UserRepositoryImpl:545-571) emits the CACHE doc first (full fidelity,
numericId included), else the mirror user, and MirrorMergeLogic.merge
builds numericId from the mirror row (MirrorMergeLogic.kt:62;
SupabaseDirectoryClient.kt:114); (c) listener already emitted, then errors
— the last emitted user (with numericId) is kept, never stomped (:487,
:578). One transient: before the first emission `user == null` and the
dialog would show grants-only; the listener emits on open, so this is a
first-frame state, not a session shape.

### Target 3 — Admin first-wear routing: VERIFIED CLEAN (repo rules; see NOT-done 2)
Routing: `ProfileViewModel.applyMyFrame` (ProfileScreen.kt:261-283) —
`firstAdminWear = isAdminNumericId(me.numericId) && clean.isNotBlank() &&
clean != me.frameId && clean !in me.grantedFrameIds` → `setAccountFrame(own
uid, clean, 0L, "دائم")`; everything else → `setOwnFrame`.
Client gate 1 (setAccountFrame, UserRepositoryImpl:3847): requires
`isFullSuperAdmin || canManageFramesAndNeon` from
`getCurrentAdminPermissions` → `isSuperAdmin()` (:2376) is identity-based
(uid ∈ CONFIRMED_SUPER_ADMIN_UIDS or verified super-admin email); its two
SERVER doc reads only VETO on a mismatched numericId and are null-safe on
failure (:2383-2400). fullSuperAdmin carries canManageFramesAndNeon=true
(WesalModels.kt:356-370). The write shape is {frameId, frameExpiresAt,
grantedFrameIds: arrayUnion} (:3864-3882) — no category field anywhere.
Client gate 2 (setOwnFrame, :4075): admin callers are exempt from the grant
check via the same permissions call (:4083-4085), with a numericId fallback
for non-permissioned callers (:4089).
Server gate (repo firestore.rules, users update): THREE arms pass for the
owner accounts — (i) `isOwner(userId) && isSuperAdmin()` (rules:378 +
:13-19: uid ∈ ['fxKvKnbnksPqZy07rQjTzxIKzzP2','D6Z812za9ZNUW0kAt7SaFD3a9UN2']
or super-admin email), (ii) the bare `isSuperAdmin()` arm (:509), both of
which bypass the protected-keys list and the frame self-pick carve-out
entirely; the carve-out itself (:427-430) checks only grantedFrameIds
membership / current frame / blank — NO category condition exists in
either gate, so admin_40..54 (ADMIN) and diamond_01..19 (tier-4 ANIMATED)
are treated exactly like any older frame. The moderator arm's exclusion of
protected targets (:34-36) is irrelevant to the owners (arms i/ii hit
first).

### Target 4 — Duplicates: VERIFIED CLEAN (no surface left)
Every rendered frame list in the app was re-scanned:
- `WesalFrameLibrary.pickerItems` — builtins merged with their override doc
  by id lookup (never appended twice, :428-442); the custom-docs sweep
  excludes builtin ids and ADMIN_FRAME_ID (:445-452); BOTH return paths
  end in `FramePickerLogic.dedupePickerItems` (:375, :475).
- Admin global-defaults picker (AdminVerificationScreen.kt:3223-3230):
  CUSTOMER + ADMIN + ANIMATED concatenation deduped at :3227; grid keyed
  by id (:3257).
- Admin grant tabs (AdminVerificationScreen.kt:4946): single-category
  pickerItems — internally deduped (above).
- Settings subscription picker (SettingsScreen.kt:2022-2028): CUSTOMER +
  ANIMATED concatenation deduped.
- Profile «إطاري»: ids from `FramePickerLogic.myFramePickerIds` (deduped
  by construction, FramePickerLogic.kt:46-63).
- The only other catalog consumers are single-item lookups (resolve(),
  title lookups at MainActivity:341, ProfileScreen:1118) — not lists.
pickerItems callers exist ONLY in AdminVerificationScreen, SettingsScreen
and WesalFrameLibrary itself (grep-verified) — there is no other rendered
frame list (no story/camera frame picker exists).

### Target 5 — Glow chooser reachability: VERIFIED CLEAN (except NOT-done 3)
Render: the chooser sits INSIDE the «إطاري» dialog directly after the
intro text and BEFORE the frame rows (ProfileScreen.kt:1867-1922) — it is
not gated on wearing a frame or on any grant state; any user who opens
«إطاري» (admin included) sees it. Selected state reads
`FrameGlowBlend.fromKey(myUser?.glowBlend)` (:1882); the parser reads the
field (UserRepositoryImpl:319) and the model carries it
(WesalModels.kt:482).
Write: tap → `applyMyGlowBlend` (ProfileScreen.kt:231) →
`setOwnGlowBlend` (UserRepositoryImpl:4106) canonicalizes via
FrameGlowBlend.fromKey and writes {glowBlend}; firestore.rules does not
list glowBlend among the owner-protected keys, so the owner write passes.
Render reach: WesalAvatar takes `glowBlend` (WesalComponents.kt:279) and
swaps the disc backdrop for the blend's nebula when a frame is worn
(:1174-1175, :1240). His OWN avatar passes his blend at: profile header
(ProfileScreen.kt:1059), «إطاري» previews (:1944, :1970), crop preview
(:1795), Settings header (SettingsScreen.kt:793) and subscription preview
(:2095), stories (StoriesScreen.kt:2207, :2638). Peer blends in the chats
list come from the chat doc's peerGlowBlend (ChatsListScreen.kt:1442) —
pre-r34 chats carry "" (frame default) until the next message refreshes
the chat doc; cosmetic and self-healing.

## CALL-PATH TRACES (scope extension, owner device report 19:58–19:59)

Scenario: owner (10002, OPPO) calls Esraa Shoaib (99999, online on a
second device). Architecture as shipped: the injected CallRepository is
`RoutedCallRepository` — Firestore arm `CallRepositoryImpl`, Supabase
plane arm `SupabaseCallSignaling`/`SupabaseCallClient` → Edge Functions
call-create / call-update / call-candidates / call-poll. Routing is pure
(`ClassPlaneRouter` postures from the FLEET doc
`system_config/message_plane`, default AUTO; `BackendHealthStore`
per-device). `CallHomeRegistry` remembers each call's home (DataStore).

### C1 — The ring never reaches the callee: signaling VERIFIED COHERENT; media layer bounded (NOT-done 6/7)
- Caller side: AUTO create tries Firestore first while routable,
  plane-first while Firestore is known-dead on THIS device; a create
  failing with an infra error (`CallPlaneLogic.isInfraFailure`:
  RESOURCE_EXHAUSTED / UNAVAILABLE) falls through to the other home. A
  create that merely TIMES OUT never falls through — documented design;
  the controller's setup deadline owns that case.
- Callee discovery runs on BOTH homes: the Firestore listener plus the
  plane poller. The poller engages when posture ≠ FIRESTORE AND (a
  plane call is known on this device OR posture == SUPABASE OR
  Firestore is unroutable in this device's health view); cadence 10 s
  during outage, 90 s→300 s backoff otherwise. Both pollers
  (RoutedCallRepository.observeIncomingCalls and
  WesalListenerService.startPlaneCallPoller) register the plane home
  BEFORE acking the ring. WesalListenerService is a START_STICKY
  foreground service and also acks rings itself (:296-303).
  Incoming UI: MainViewModel.incomingCall (:95) → MainActivity:127-147
  launches IncomingCallActivity, which acks (:101). Health reporting is
  widespread (ChatRepositoryImpl + UserRepositoryImpl report Firestore
  errors into BackendHealthStore), so a live callee app flips its
  health view quickly on a quota-dead night.
- What code CANNOT prove (stated plainly, not papered over): (i) her
  device's process/service liveness at call time — with FCM undeployed
  a fully dead process cannot ring (NOT-done 7); (ii) media/ICE — the
  callee's phone DID show an in-call session in «retrying» state,
  which means signaling reached her at some point (a session existed)
  while media never connected: the signature of ICE/TURN failure, and
  TURN credential validity at the provider is the unverifiable,
  never-rotated owner-side item (NOT-done 6). No client-side
  aggravator was found in the ICE path: `buildIceServers`
  (WebRtcCallManager:152-194) assembles STUN + the BuildConfig TURN
  entries, `createOffer` (:535) calls back on setLocalDescription
  success without waiting for ICE gathering (candidates trickle), and
  CI proves the TURN values are present in the build (run 301 log).
  Verdict: NO signaling defect found; C1's residual causes are the two
  bounded unknowns above. The C2 fixes still improve C1's user-visible
  outcome: a call whose media never connects now dies on a bounded
  deadline on BOTH sides instead of hanging as a ghost.

### C2 — Ghost call: THREE DEFECTS FOUND + FIXED (D3, D4, D5 above)
- (a) Local end always tears down immediately — D3 (terminate-first at
  all four terminal paths; every exit inventoried in D3).
- (b) Retry/reconnect is bounded — D4 (persistent watchdog deadline;
  the manager's own ICE-restart machinery is single-shot per episode,
  WebRtcCallManager:227-262, re-armed only on CONNECTED/COMPLETED, so
  the controller watchdog was the only unbounded layer — now bounded).
- (c) Remote end terminates the peer even mid-retry — VERIFIED already
  wired: `listenToCallAndCandidates`' doc observer maps ENDED →
  `terminate(PEER_ENDED)` regardless of ICE state; D3 additionally
  guarantees the stamp is actually attempted promptly by the ending
  side, and D4 guarantees the peer dies on its own deadline even when
  the stamp can never land (e.g. Firestore-homed call on a quota-dead
  night). Chat-log finalization — D5.

### C3 — Screen share kills the call / PiP never appears: share path VERIFIED CLEAN; PiP bounded (NOT-done 9)
- Share start: button (CallActivity:903-912) →
  `callController.prepareScreenShare()` re-posts CallForegroundService
  WITH the mediaProjection type (manifest service type
  "camera|microphone|mediaProjection" :163 +
  FOREGROUND_SERVICE_MEDIA_PROJECTION permission :35 — both present) →
  consent prompt (`shareConsentInFlight` guards the leave-hint so the
  prompt itself cannot trigger PiP) → result handler (:96-122) →
  `webRtcManager.startScreenShare` (:949-1069): builds a dedicated
  screen pipeline and swaps the track on the EXISTING video RtpSender
  via `setTrack`; the camera is parked only after the swap succeeds;
  any failure returns false with the call untouched. `stopScreenShare`
  (:1032) reverses it; MediaProjection.onStop → stopScreenShare.
  CallForegroundService (read fully) never touches the session.
  CallActivity.onDestroy (:978-985) touches nothing but flags/locks.
  NO code path from share-start to endCall/terminate was found.
- One residual media suspect, stated honestly: `setTrack` can require
  renegotiation, and the manager's `onRenegotiationNeeded` forwards
  only when `iceRestartAwaitingRenegotiation` is set — if the swap
  needed a renegotiation that was never signaled, the peer's video
  freezes/blackens (and with D4 unfixed could have presented as a
  "disconnect" once the watchdog eventually fired). Not provable from
  code whether libwebrtc demands renegotiation for this swap (same
  kind/codec track replacement normally does not); NOT changed in r36
  — flagged here as the first place to look if the device verdict
  still shows share killing the video, now with the bounded watchdog
  guaranteeing the call itself can no longer hang or die silently.
- PiP (general path, per the owner's «زي الاول» sharpening): entry
  chain complete — manifest `supportsPictureInPicture="true"` (:132) +
  configChanges (:128), launchMode singleTop; BackHandler →
  tryEnterPip (:391-397); onUserLeaveHint → tryEnterPip (:219-222);
  `setPictureInPictureParams` refreshed in a LaunchedEffect (:404-408);
  aspect via pure `CallPipLogic.clampedAspect` (guards non-positive
  input, returns DEFAULT_ASPECT — no NaN path);
  `onPictureInPictureModeChanged` (:224-232) feeds the Compose state.
  The design flaw that made this undiagnosable: tryEnterPip fell back
  SILENTLY on every refusal. r36 adds Log.w on both refusal exits
  (gate values / platform refusal) — behaviour unchanged, evidence now
  exists. Remaining suspects are device-side (NOT-done 9).

## CI EVIDENCE
- Run **46292195601** (number 301, head c77ad03 — D1+D2): **SUCCESS**
  («TURN is configured for this build» confirmed in its log).
- Final-head CI: see the coordinator handoff — the branch's last commit
  (D3–D5 + tests + this fixlog) carries its own run, verified by direct
  `gh run view` before handoff.

## FINAL CHECKLIST (owner's hard rule — every target re-verified against the final diff)
| Target | Verdict | Decisive evidence |
|---|---|---|
| 1 Photo change | Defects D1+D2 fixed; all other paths verified clean | Full entry-point + read-back trace above; D1/D2 root causes with file/line |
| 2 «إطاري» admin visibility | Verified clean | ProfileScreen:1844-1850 passes the live numericId; String types consistent end-to-end; snapshot/mirror session shapes covered |
| 3 Admin first-wear routing | Verified clean (repo rules; deployed-parity = NOT-done 2) | Write shape has no category field; rules carve-out has no category condition; both super-admin arms bypass |
| 4 Duplicates | Verified clean | pickerItems + both concatenation sites deduped in r35; r36 re-scan found no other rendered frame list |
| 5 Glow chooser | Verified clean (mirror gap = NOT-done 3) | Chooser ungated in the dialog; write path + all own-avatar call sites traced |
| C1 Ring never reaches callee | No signaling defect found; residual = NOT-done 6/7 | Dual-home discovery trace above; TURN presence proven from CI; credential validity + callee liveness unprovable from code |
| C2 Ghost call | 3 defects fixed (D3/D4/D5) + guarantee (c) verified pre-wired | D3/D4/D5 root causes with file/line; R36CallTerminationTest flap replay |
| C3 Share kills call / no PiP | Share path verified clean; PiP chain complete; refusal now logged; residual = NOT-done 9 + the renegotiation note in the C3 trace | File/line trace above |

