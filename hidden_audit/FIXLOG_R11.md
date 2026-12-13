# FIXLOG — Round 11 (2026-11-27)

Driven by LIVE-PROVEN evidence from the owner's backend data (Supabase
`verified_phones` registry + Zavu delivery logs + Firestore docs read via
console on 2026-11-27), not by code suspicion. PROVEN and SUSPICION are
kept separate throughout. No release is published from this round's work —
the parent publishes v1.0.0-r11 ONCE after a live device test session.

## PROVEN facts this round is built on

- **A (contacts = data, not code):** account 10001's users doc had
  `phoneNumber=""` / `phoneHash=""` despite a verified_phones registry
  row; after a console repair stamped the doc from the registry values,
  the owner's contacts immediately showed «على WESAL (1)» = 10001
  (screenshot-verified). 10002's doc was correctly stamped all along.
  Esraa (99999) has `isPhoneVerified=true` but NO registry row and empty
  phone fields — a legacy fabricated verification; the registry is the
  only authority.
- **B (calls):** live call docs are created correctly
  (callerId/calleeId/participants) and reached "ended" after ~4.5s
  unanswered; `callerName=""` (EMPTY) in the newest docs despite the
  round-9 stamping fix. Owner: no ringtone on the callee phone, no
  ringback on the caller side, ever.
- **C (OTP):** WhatsApp codes deliver and are READ once the 24h window
  is open (Zavu logs); both owner numbers are registry-verified; the
  «ابدأ» handoff works.

## Item 1 — Registry-keyed self-heal (permanent fix for A)

- `AuthRepositoryImpl.healMissingPhoneHash` (round 4/5: phoneHash-only,
  gated on blank hash + stored number + not-hidden) is REPLACED by
  `healVerifiedPhoneMirror(uid)` (also on the `AuthRepository`
  interface): whenever the Supabase registry holds a row for the uid,
  the users doc is patched DIFF-ONLY (`PhoneVerificationMirror
  .mirrorUpdates`, new pure logic + JVM tests) to carry exactly the
  registry's phoneNumber + phoneHash + phoneDigits (digits of the
  E.164) + isPhoneVerified=true; the private/info backup is kept in
  sync when the number changes and the phone_uniqueness lock is
  mirrored under the existing no-steal rule. No full-doc rewrite.
- Triggers: every sign-in (existing-doc branch, now UNCONDITIONAL —
  the old triple condition could each fail in exactly the broken
  state: 10001's doc number was blank and its number was hidden) and
  the MainViewModel registry recheck (app start + own-doc emissions,
  i.e. profile loads). Throttled to one attempt per uid per 120s,
  fire-and-forget off the UI path, idempotent, DEBUG-logged.
- The sign-in update NO LONGER stamps phoneHash from local fields at
  all: the old arm trusted the doc's stored `isPhoneVerified` flag as
  provenance, which would have minted a hash for the fabricated
  Esraa state from an unverified local number. When NO registry row
  exists, nothing is ever stamped from local fields.
- Hide-phone nuance (addendum 2a): for hidePhoneNumber accounts the
  heal stamps phoneHash + flag but NOT phoneNumber/phoneDigits (the
  public doc keeps the number blanked; the private backup carries it)
  — discovery works, display privacy is untouched.
- Bare-flag audit (item 1's consistency check): the gate keys on the
  COMPLETE mirror (`PhoneOtpLogic.isCompleteVerificationMirror`) ✓;
  ProfileScreen + VerifyPhoneViewModel use the same test ✓;
  AdminVerificationScreen reads the flag for display only; discovery's
  legacy Firestore fallback accepts on (stored phoneHash ==
  query-proven hash) AND the doc's verified flag — the parse is
  faithful (raw == parsed for other users, verified in
  `toWesalUser`), and the phone_uniqueness arm's flag-only acceptance
  is backstopped by the writers deleting stale locks on number
  change/removal (`updatePhoneValidated`, `removeOptionalPhone`).
  No change needed there; documented here as audited.

## Item 2 — Caller name cannot ship blank (B)

- The round-9 fallback chain itself was correct; it read a bare
  Firestore snapshot (`document().get()`, Source.DEFAULT). SUSPICION
  (not provable from code alone): at call time — straight after an
  account switch or cold start — that snapshot can be a not-yet-
  populated cache skeleton whose displayName/publicId are both
  absent, and the chain had no second source; the two live blank docs
  are consistent with this (the 15:41 doc, written by an older build
  path, carried the "WESAL" fallback).
- Fix: `initiateCall` now stamps from the caller's parsed user doc —
  cache-first `getUserOnce` (the read every profile surface uses,
  private backup merged) — with the raw snapshot kept only as a
  per-field fallback, through the pure `resolveCallerStampName`
  (displayName → @publicId → "WESAL User", JVM-tested incl. the
  both-blank case). Avatar/verified stamp from the same sources.
- Callee-side resolution for legacy blank docs was already layered
  (service resolves via `resolveUserName` before notifying;
  IncomingCallActivity falls back to "WESAL User"; the heads-up
  notification title uses the resolved name) — verified in code, no
  change needed.

## Item 3 — Ring path (B) + addendum 1 (honest states, proximity) + addendum 4a (video parity)

- (a) ~5s auto-end: NONE EXISTS in the caller flow. The only timeouts
  are the 45s no-answer timeout (→ MISSED + «لم يتم الرد», honest) and
  the round-10 25s ICE-terminal watchdog, which fires only when ICE
  is FAILED/DISCONNECTED (a media-dead call). The ~4.5s "ended" live
  docs are consistent with the owner's own test hangups/rejects.
  Ringing therefore persists up to the 45s no-answer bound. No change.
- (b) Service lifecycle VERIFIED: `WesalListenerService` is started
  from `WesalApplication`'s auth-state listener (sign-in/session) and
  from `BootReceiver` (BOOT_COMPLETED, signed-in only), START_STICKY,
  and its calls listener uses the participants array-contains query
  (the r6 fix, verified IN the service).
- (c) Notification surface VERIFIED: full-screen intent is the primary
  surface (silent CHANNEL_CALLS + USE_FULL_SCREEN_INTENT check), with
  the audible ToneChannels channel as the no-FSI fallback.
- (d) IncomingCallActivity already plays the ringtone itself with the
  round-10 fallback chain (saved tone → default ringtone → default
  notification → first cursor ringtone, Log.e if all fail) ✓.
- **THE ack gap (fixed):** only IncomingCallActivity stamped the
  callee ringing ack. When the FSI could not fire (Android 14+
  background limits) and the SERVICE's notification was the only
  presentation, the doc stayed CONNECTING forever — the caller's
  honest state never advanced and (with the old label-keyed ringback)
  the caller heard silence. `WesalListenerService` now stamps
  `acknowledgeIncomingRing` on first sight of every actionable call
  (before the foreground/settings checks — the ack means "the callee
  side received the call"); the repository transaction is idempotent
  and callee-only, so double-acking with the activity is a no-op.
- (e) Ringback REWORKED (addendum 2b supersedes the label gating):
  the old effect keyed on `callStatusLabel == ringing`, so a caller
  whose callee never acked heard NOTHING — matching the owner's
  report exactly. The ringback now starts when the outgoing call is
  placed and plays through BOTH «جاري الاتصال» and «يرن» until the
  call connects or the screen exits (ToneGenerator on
  STREAM_VOICE_CALL so it lands in the earpiece/call route), and
  never restarts after the call has connected once. Only the LABEL
  waits for the ack (existing logic: «جاري الاتصال» → «يرن» only on
  status RINGING/calleeRingingAck; 45s → «لم يتم الرد»/MISSED with
  the reason recorded on the doc).
- Proximity (addendum 1b): `CallActivity` acquires a
  PROXIMITY_SCREEN_OFF_WAKE_LOCK for its whole lifetime (screen off
  at the ear, on when away; the lock itself keeps the screen on
  while "far", so it replaces FLAG_KEEP_SCREEN_ON where supported,
  with keep-screen-on as the no-proximity fallback), released in
  onDestroy. It is acquired when the call UI is up — the outgoing
  dialing screen or the answered call. IncomingCallActivity does NOT
  take it: while a call is still ringing the phone must stay visible
  in hand; the lock engages the moment the answered call hands over
  to CallActivity.
- Video parity (addendum 4a): VERIFIED shared — the service,
  MainActivity and FCM paths all pass `isVideo` through the same
  IncomingCallActivity/CallActivity flow (same ringtone, ack, FSI,
  ringback, proximity); no video-specific bypass exists. No change.

## Item 4 — WhatsApp chooser

- New shared helper `WesalShareUtils.openWhatsAppLink`: both
  installed → a chooser (primary intent + EXTRA_INITIAL_INTENTS)
  offering WhatsApp and WhatsApp Business; exactly one → direct
  open; none → generic ACTION_VIEW (browser fallback).
- All in-app WhatsApp opens route through it: the «تأكيد الرقم»
  handoff (`rememberWhatsAppOtpHandoff` — the armed-flag/ON_RESUME
  auto-send is package-agnostic and unchanged), targeted bulk/single
  invites (`shareViaWhatsApp` wa.me path), and the non-targeted
  ACTION_SEND share (same chooser rule). A repo-wide grep confirms no
  other wa.me/package-forcing call sites remain. This replaces the
  round-10 forced first-installed package, which could send «ابدأ»
  from the wrong number (the owner's gate number lives in the
  Business app).

## Item 5 — Contacts live update

- New repository flow `UserRepository.observeUsersByPhoneHashes`:
  chunked (30) snapshot listeners over the users phoneHash queries,
  merged into one hash→user map; acceptance mirrors the one-shot
  Firestore arm (stored hash query-proven + isPhoneVerified flag;
  hidden/banned/deleted/self filtered).
- `ContactsViewModel.startLiveContactUpdates()` (fresh phone-book
  read for the full candidate-hash set, union with the last sync's
  matches so live emissions never shrink below the registry-primary
  result, shared `deriveMatches` with the sync) runs from the
  screen's ON_RESUME and stops on ON_PAUSE/dispose — listeners are
  bounded to the screen's started lifetime. The r10 sync-status line
  is untouched and stays truthful (live updates do not fake a sync
  timestamp).

## Addendum 3 — Contacts screen opens empty (PROVEN trigger gap)

- PROVEN mechanism, three compounding causes, all in code:
  1. The ViewModel is destination-scoped (`hiltViewModel()` in the
     screen) → a fresh empty `ContactsUiState` on EVERY entry, and
     nothing was persisted between visits — the lists existed only
     after a full sync completed (provider read + hashing ~900
     contacts + ~30 chunked lookups: the slowest thing on the
     screen).
  2. The ViewModel `init` collector reset `_uiState.value =
     ContactsUiState()` on EVERY auth emission; `observeAuthState`
     re-emits the same uid on stream restarts, so the reset could
     land AFTER a sync's results and wipe them, with nothing
     re-triggering the sync → empty until manual refresh.
  3. The only automatic sync trigger was the screen's
     `LaunchedEffect(permission granted)`; `PhoneContactsHelper`
     swallows read failures into an empty book while the sync still
     stamped `lastSyncAtMs`.
- Fixes: (b) auto-sync on entry is now triple-wired — ViewModel init
  (permission-checked), the existing permission LaunchedEffect, and
  a new ON_RESUME hook — behind an in-flight guard; the auth reset
  fires ONLY on an actual uid change. (c) The last sync result is
  persisted per-account (`ContactsCache` — JSON codec + filesDir
  store, JVM-tested) and rendered immediately on entry, with the
  status line showing the CACHE's timestamp until the fresh sync
  lands; a failed lookup no longer wipes already-rendered lists.

## Addendum 2a — Hide-phone semantics (owner overruling)

- `updatePrivacySettings` no longer blanks `phoneHash` when hiding;
  `updatePhoneValidated` stamps the hash for a verified number
  regardless of hide. (The r10 change had already removed the
  discovery-side filter in `considerUserDoc`; the WRITERS were still
  destroying the hash — that asymmetry is the rest of the proven
  10001 mechanism: `updatePrivacySettings` with hidePhoneNumber=true
  wrote phoneNumber=""/phoneHash="" while leaving isPhoneVerified
  untouched, exactly 10001's observed doc state.) The number itself
  stays unrendered everywhere (r9) and there is no find-by-number
  search surface (search is numeric-ID exact / publicId / name only,
  verified).

## Item 6 — Cover more prominent

- Profile + UserProfileDetail: cover band 16:9 → 4:3 AND full-bleed
  width via the new `pageBleed(20.dp)` layout modifier (breaks out
  of the page padding, reports the original width to the parent).
  Settings header strip: 120dp → 190dp (card already full-width).
- Round-9 rule preserved everywhere: COMPLETE photo,
  ContentScale.Fit, no crop, no blurred ghost, no scrim. The detail
  screen's leftover-space backdrop is now the SOLID
  surfaceElevated (its palette gradient is removed to match the
  stated rule).

## Item 7 — Framed avatar = reference (opaque photos)

- MEASURED delta: owner's r10 screenshot — figure ≈0.84× aperture
  height, head clearance ≈0.11× aperture. Reference composite —
  figure 1.22× aperture, clearance 0.03, bottom overflow 0.25. The
  r10 1.22× CANVAS zoom was applying (0.70 × 1.22 ≈ 0.85 predicted
  vs 0.84 measured — the model closes): zooming the canvas scales
  the figure only by the figure's own canvas fraction (~0.70 for
  his editor-style glow-backdrop output).
- Fix: `FramedCutoutLayout.opaqueSubjectFit` (pure, JVM-tested) —
  subject model (height fraction 0.70, centre-Y fraction 0.44 of
  the canvas, measured from his editor output style); solves the
  uniform scale that renders the SUBJECT at 1.22× aperture and the
  vertical bias placing the subject centre at 0.64× aperture from
  the top. For the model case it reproduces the reference split
  EXACTLY (top +0.03, bottom +0.25 overflow). Scale is clamped to
  [Crop fill, Crop fill × 2.6]; decode oversampling raised to 2×.
  Wired into WesalAvatar's opaque branch via a shared
  ContentScale/Alignment fit holder. photoUserFramed WYSIWYG and
  true cutouts (bounds transform) are untouched.

## Item 9 — Moderation actually works

- **PROVEN rules hole (privilege escalation):** the channels update
  arms restricted only WHICH fields changed, not WHOSE entries —
  arm 2 let any signed-in user rewrite a public channel's whole
  `subscriberIds`; arm 3 let any subscriber rewrite `moderatorIds`
  (appoint THEMSELF moderator → manager arm → full control).
  Fixed in `WesalAndroid/firestore.rules`: both arms are now
  self-only (subscriber diffs may name only the caller; moderatorIds
  may only lose the caller themself), mirroring the new pure
  `ModerationLogic.isSelfOnlyMembershipChange`. All legitimate
  client flows were re-checked against the tightened arms
  (subscribe/unsubscribe incl. moderator-leave, manager approvals,
  super-admin official-channel writes). **DEPLOY NOTE: rules are
  deployed via console by the parent — this channels block must ride
  the next console deploy; until then the hole is open server-side
  (the client never offered these writes).**
- **PROVEN client gap:** `ChannelRepositoryImpl.approveJoinRequest`
  / `rejectJoinRequest` had NO caller role check (the join_requests
  rule backstopped them — transactions failed closed with opaque
  errors). Both now enforce channel-manager (owner/moderator) via
  ModerationLogic with honest Arabic messages; `setModerator` uses
  the same helper (owner-only, as before).
- **PROVEN client gap:** group `removeMember`/`setAdminRole` let any
  group admin remove or demote the group CREATOR. Both now go
  through ModerationLogic: the creator can never be removed/demoted
  by a moderator action (self-leave stays allowed for everyone).
- Group admin powers otherwise verified consistent between the
  client requires and the staged rules (adminIds arm). Admin-panel
  moderation surfaces ride the moderators/super-admin rules verified
  in earlier rounds. Caveat (pre-existing, unchanged): the deployed
  rules are the console merged variant; `groupMemberAdditionsAllowed`
  remains NOT live by the standing deploy-order decision.
- Pure role decisions are centralised in `ModerationLogic` with JVM
  tests (group remove/role, channel manager/assign, self-service).

## Item 10 — Frames/icons integrity (static audit)

- Method: extracted every `R.drawable.wesal_frame_*` reference from
  the Kotlin sources (110 distinct) and compared with
  `res/drawable-nodpi/wesal_frame*` files (113); decoded every file
  with PIL (verify + reopen + size sanity).
- Result: ZERO dangling references (every referenced drawable
  exists), ZERO corrupt/undecodable assets. Three files are not
  referenced from code — `wesal_frame_admin.webp`,
  `wesal_frame_all_customers`, `wesal_frame_royal_lion_admin` —
  legacy orphans: they exist and decode; nothing points at them, so
  nothing renders broken because of them. Left in place (stability;
  not a defect).
- Equip path VERIFIED statically: `WesalFrameLibrary.resolve()`
  resolves every catalog id (111 FrameSpec entries in
  WesalFrameCatalog) to its builtin resId or an admin override URL,
  including the ADMIN_FRAME_ID royal crest special case, and
  WesalAvatar renders the ResolvedFrame — an admin-granted frame
  equips and renders through the same path as any builtin.

## Item 8 — Stability

- No package/identity changes, no feature removals. Admin accounts
  list verified: `getAdminUsersList(limit = 250)` — shows all users
  up to 250, unchanged.

## Tests

- New `R11LogicTest`: mirror diff (incl. the exact 10001 blank-doc
  case and the fabricated-flag rejection), caller-stamp chain,
  ModerationLogic role matrix, contacts-cache round-trip +
  corruption.
- `FramedCutoutLayoutTest`: three new opaque-subject-fit tests
  (reference split reproduction, crop-fill floor + bias clamp,
  degenerate source).
- Existing suites untouched.

## Remaining SUSPICION / owner-side (unchanged by this round)

- Call MEDIA (ICE/TURN) was not touched: if ringing now works but
  audio still fails, the prime suspect remains TURN credential
  validity — rotation is owner-side (screenshot-exposed credentials
  + GitHub secrets). The r10 watchdog already surfaces media failure
  with a human reason and logs `turnConfigured`.
- Why the registry-primary contacts path didn't surface 10001
  on-device before the data repair remains unproven from code; the
  `PhoneHashLookup` DEBUG log + the new self-heal make the live
  device session the place to confirm.
