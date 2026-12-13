# FIXLOG R24 — the plane switch must exist in exactly the conditions it was built for

Owner field report on r23 (2026-11-28 20:36–20:37, r23 installed, Firestore
daily quota fully dead): (1) NO plane-switch card in Settings; (2) messages
show the same daily-limit error; (3) images don't load; (4) accounts/profiles
don't load; (5) "many errors in the app". Diagnosed from the shipped r23 code;
two defects proven and fixed, the rest classified honestly below.

## Proven root cause 1 — the admin gate was Firestore-shaped (symptom 1 + the missing AUTO seed)

- The Settings card's visibility was `(user?.numericId ?: "") in
  Constants.ADMIN_NUMERIC_IDS` (SettingsScreen.kt), where `user` comes from
  `UserRepository.observeCurrentUser()` → `observeOwnUserWithPrivateInfo`
  (UserRepositoryImpl). That flow's own-doc snapshot listener does
  `if (error != null) { trySend(null); return }` — under a quota-dead
  Firestore the listen errors with RESOURCE_EXHAUSTED, the flow emits null,
  and the card is hidden from a genuine admin in exactly tonight's
  conditions.
- The repository gate (`ownNumericIdLocal`) had the same shape: Firestore
  `Source.CACHE` get + server fallback, nothing else. On a cold cache it
  returns null → `setMessagePlanePreference` rejects AND
  `bootstrapAndReassertMessagePlane` never seeds «تلقائي» — so the router
  also stayed at its Firestore-primary default all evening (startup
  hydration in WesalApplication finds no desired/cached value when the
  fleet doc has never existed).
- The account's numeric ID was already known ON-DEVICE with zero Firestore
  involvement, and both gates ignored it: the DataStore account vault
  (`SavedWesalAccount.numericId`, upserted at sign-in / profile save —
  AuthRepositoryImpl, UserRepositoryImpl, WesalApplication) and the Stage-1
  own-profile snapshot — which did not store the numeric ID at all.

Fix:
- New pure `PlaneAdminGate` (core/util): resolves the numeric ID from
  ordered candidates (first non-blank wins) and decides admin membership
  against `Constants.ADMIN_NUMERIC_IDS`. One decision point for every
  plane-gate consumer.
- `CachedOwnProfile` gains `numericId` (default "" — snapshots persisted by
  older builds still decode; proven by test) and `OwnProfileSnapshot.fromUser`
  populates it.
- `ownNumericIdLocal` now consults, in order: account vault → profile
  snapshot → Firestore cache → server read (last resort, unchanged).
- New `UserRepository.isPlaneAdminOnDevice()`; SettingsViewModel exposes
  `isPlaneAdmin` from it and the card renders when it OR the live profile
  says admin. The admin-panel card already routes through
  `setMessagePlanePreference` — fixed by the same repository change.
- The fleet-write gate (`updateMessagePlaneConfig`'s full-super-admin
  requirement) is UNCHANGED, as are the local-first pick semantics.
- Effect on the owner's device: at the next app start / Settings open, the
  gate answers 10002 from his account vault, the bootstrap seeds «تلقائي»
  locally, the router goes Supabase-primary, and 1:1 sends take the plane
  first — all with Firestore still fully dead. The fleet doc write stays
  outstanding and re-asserts until Firestore accepts it (expected at the
  ~10:00 Cairo quota renewal).

## Proven root cause 2 — the red daily-limit banner over readable chats (symptoms 2 + 5, in part)

- `observeMessages`' Firestore listener error branch set the shared
  message-sync state to ERROR with `ErrorCopy.friendly(error)` = the
  daily-limit copy, and ChatDetailScreen renders it as a RED banner with an
  «إعادة المحاولة» button — even though the same flow had already emitted
  the chat's Room-cached messages underneath, and even while the Supabase
  plane could carry traffic. Retry re-subscribes and fails identically
  (the owner's 19:53 report: «بدوس إعادة المحاولة بترجع نفس الرسالة تاني» —
  this banner's button).
- This is the r18 defect class: a store-wide loud error where content
  exists. The chats LIST does not have it (its ERROR screen renders only
  when the list is empty; Room previews emit first) — left untouched.

Fix:
- New pure `MessageSyncErrorLogic.shouldSurfaceError(hasVisibleContent)`.
- `observeMessages` tracks whether the chat has ever had visible content
  in the subscription (Room cache / live page / plane rows). A listener
  failure with content present degrades quietly to READY/fromCache (the
  muted "showing saved messages" presentation); with nothing to show, the
  ERROR state + retry remains, as honesty requires. Content arriving later
  (e.g. a plane delivery) also retires an already-shown banner.

## Send path audit (symptom 2) — no further defect proven

- E2EE hypothesis DISPROVEN as a send blocker: the shipped 1:1 text send
  has no encryption step at all — `sendTextMessage` builds
  `ciphertext=""`, `isEncrypted=false`, `wrappedKeys=emptyMap`
  (ChatRepositoryImpl). No key manager exists in the codebase; peer public
  keys are used only on the READ side (legacy-row decryption,
  planeTextResolver) and in chat-preview mapping. `fetchUserCached` never
  throws (null/stale on failure). There is no local key store because
  sending needs none — nothing to recover, nothing faked.
- With the gate fixed (cause 1), the send path's existing machinery does
  the rest: effectivePrimary routes to Supabase under AUTO, and §5.2 rule 3
  (discover-and-retry after an infra commit failure) plus the
  QUEUED-never-failed rule were verified intact in the shipped code.
  Group chats remain Firestore-only (Stage 3, by design) and official
  chats Firestore-only (rule 1) — unchanged.
- Send-failure toasts never carried the quota copy (SendFailureCopy maps
  to QUEUED/FAILED Arabic only); the daily-limit text the owner saw was
  the banner of cause 2.

## Symptoms 3 + 4 — inherent to Firebase-homed data while the read quota is dead (no code change)

- Profiles (own Settings header, peer profiles) are driven by Firestore
  user-doc listeners that null/error under dead read quota; no display
  fallback exists (the on-device snapshot stores decision fields, not
  display fields). Avatars/photos resolve from those same docs, so images
  fall back to placeholders; media already in Room (mediaUrl /
  mediaLocalPath) still renders. This is data-plane reality, not a
  presentation defect: everything returns at the quota renewal (~10:00
  Cairo), no data lost. (The standing Firebase Storage provisioning
  caveat from earlier audits applies to fresh media uploads independently
  of tonight.)
- The GATE half of "profiles don't load" — the one with a working local
  answer — is fixed in cause 1.

## Regression discipline

Untouched: r18 dedupe + welcome-chat lock, r21 camera pin + controller
audio/ringback, r22 screen pipeline + PiP, 60s ring, r20/r23 send
properties (lock scope, delivered-ack accumulate+flush on both arms).
Merge scope: 9 files, all under WesalAndroid/; package name,
google-services.json, manifest, Gradle unchanged; nothing paid.

## Tests

R24LogicTest (10 tests): gate candidate resolution order/trim/null,
admin membership for 10001/10002 and rejection of regular IDs,
most-local-source precedence, snapshot carries numericId, pre-r24
snapshot JSON still decodes, snapshot JSON round-trip, sync-error
surface rule. First branch run failed on a test-file compile error
(reified Json.encodeToString overload) — fixed with an explicit
MapSerializer; no production code was affected.

## Publish

- Branch r24-plane-gate: CI 46177303083 (test compile failure, fixed) →
  46177731547 SUCCESS (head 3205a53).
- Fast-forward merge to main (25131e0 → 3205a53); main CI 46178531381
  SUCCESS; run_number 251 → versionCode 351.
- Release v1.0.0-r24: https://github.com/eslamfifty40-byte/WESAL/releases/tag/v1.0.0-r24
  — assets WESAL.apk AND WESAL-Messenger.apk, each 62,087,627 bytes,
  sha256 4a0fbc0c612200be75b7eaea5af6bbede7a6f5fab1891fc000f5f30663b7ec43.
- Signing cert (791-byte DER from the v2 block): d59680f8… — MATCH.
- TinyURL: serves the JS preview interstitial from this VM (as in r23);
  its destination is the standing target
  https://github.com/eslamfifty40-byte/WESAL/releases/latest/download/WESAL.apk,
  and a fresh download of that URL returned exactly the r24 bytes
  (size + sha256 identical). Downloaded copies deleted.

## Honest remainder

- Call signaling stays on Firestore — calls still fail while the quota is
  dead, until the ~10:00 Cairo renewal. The switch moves MESSAGES only.
- The message_plane fleet doc still does not exist server-side; the
  owner's r24 seeds «تلقائي» on his device at first launch and the write
  lands when Firestore accepts writes again.
