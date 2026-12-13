# FIXLOG R30 — chats-list avatars (and every peer-resolution surface) die on quota-dead nights

Owner's r29 report (2026-11-29 ~04:02 Cairo, screenshot
`~/workspace/user/files/179398_0_hpzx.jpg`): on the chats list, three
«محادثة WESAL» 1:1 rows render the plain initial-letter circle («م» —
the initial of the generic fallback title, i.e. the peer's NAME was
missing too, not just the photo) instead of the peer's photo/framed
avatar, while the official WESAL Messenger row renders its crest and
one older row renders its logo avatar. Identical on the Firebase and
Supabase picks. Firestore quota-dead until ~10:00 Cairo; his planes
are pinned to Supabase. (In the same shot his previously stuck «الو»
message shows ✓ — the r28 fix holds; nothing here touches it.)

## 1. Trace (r29 code, main @ 63903ac)

The row (`ChatsListScreen.kt:1426`) renders `WesalAvatar(imageUrl =
chat.avatarUrl, isUserFramed = chat.peerPhotoUserFramed, frameId =
chat.peerFrameId…)` — the composable and `wesalImageModel` (https
URLs pass to Coil; `data:image` strings decode to bytes) are sound.
Every peer display field of a 1:1 `ChatPreview` (title, avatarUrl,
frame, badge, neon, nameplate, presence) comes from ONE call in
`mapChatPreview`: `ChatRepositoryImpl.fetchUserCached(peerUid)`.
When it returns null the preview keeps blank title/avatar — the UI's
generic «محادثة WESAL» + initial «م» is exactly that state.

`fetchUserCached` (pre-fix) had NO working fallback tonight:

1. **It only ever issued live server gets** — `ref.get().await()`,
   and on failure a blind retry of the identical call. Under
   RESOURCE_EXHAUSTED both fail; `runCatching` swallowed the errors
   (never reported to `BackendHealthStore`). It NEVER read the user
   doc from the Firestore cache (`Source.CACHE`) — the r20 send
   paths (`getDocCachedFirst`) and r29's `observeUserState` fallback
   both do; this path, the one behind every chat row, did not. The
   peer docs sit in the device's persistent Firestore cache
   (rendered daily) but were never asked for.
2. **Its only fallback was vetoed by a false heal.** The mirror leg
   (`directoryFallbackUser` → `DirectoryMirrorSync.fetchMergedUser`)
   engages only when the health store already knows Firestore is
   unroutable. But BOTH snapshot listeners (chats
   `ChatRepositoryImpl:610`, messages `:1170`) recorded EVERY
   emission as a successful Firestore probe — including the initial
   CACHE snapshot (`snapshot.metadata.isFromCache == true`) that
   precedes the quota error. In the chats callback the heal runs
   synchronously BEFORE the `launch(IO)` that resolves peers, so by
   fetch time Firestore read HEALTHY and the mirror was never tried.
   The gate is Firestore health, not the class posture — hence the
   identical failure on the Firebase and Supabase picks.
3. **Aggravator:** previews built with peer = null were upserted
   into Room verbatim, overwriting the stored rows' good title /
   avatarUrl with blanks — the list's own first-paint copy degraded
   with every emission (the r29 never-stomp principle, missing here).

Siblings on the same resolution family:
- **Group members, channel rosters, chat-detail peer extras** ride
  `UserRepositoryImpl.getUserOnce` → `getDocCachedOrServer`, a plain
  live get collapsing every failure to null; on failure it went
  straight to the mirror (posture-gated only) and never tried the
  cache doc. **Contacts hydration** (`findUsersByPhoneHashes`) reads
  docs/queries through the same two helpers — same missing leg.
- **Chat-detail header** rides `observeUser`: its doc listener can
  render from cache emissions, but its mirror loop engages only
  while the health store knows Firestore is down — the same false
  heal could hold it shut for a peer not in the listener's cache.
  Healed by the probe-evidence fix below; no code change needed
  there beyond it.
- **Mirror payload check:** `ProfileMirrorRow`, the client parser
  and `MirrorMergeLogic.userFromMirror` all carry the full render
  payload (photoUrl, frameId, photoUserFramed, icon, neon,
  nameplate) — a mirror-sourced user CAN render a framed photo.
  One real payload defect: the deployed `profile-mirror` function
  truncates text fields at 2,000 chars, so a legacy profile whose
  photoUrl is an inline `data:image…` string (pre-round-4 upload
  era, up to ~430K chars) would be stored as a corrupt half-payload.
  Current avatars are Storage https URLs (short — unaffected); the
  `profile_mirrors` columns are `text` (no DB cap), so the cap is
  purely the function's. The row shape is function-determined for
  storage; the client's publish payload is client-determined.

## 2. Root cause (per posture — the same in both)

Peer resolution behind the chats list (and, one leg shorter, behind
getUserOnce/contacts) had no reachable fallback on a quota-dead
night: the live server get fails with RESOURCE_EXHAUSTED, the
Firestore cache doc is never consulted, and the Supabase mirror leg
is gated on a health flag that the listeners' own cache snapshots
falsely heal moments before the fetch runs. Firebase pick or
Supabase pick makes no difference — the veto sits below the router.
Blank name + blank avatar in the preview (then stomped into Room)
is the deterministic result.

## 3. The r30 fix (branch `r30-avatars`)

- **`BackendHealthStore.snapshotProvesServerReachability`** (pure):
  only a non-cache snapshot may be recorded as a successful
  Firestore probe. Both listeners (chats + messages) now guard
  their `recordProbeResult(FIRESTORE, true)` with it. Real network
  evidence (Supabase callers, sends, server snapshots) is untouched,
  and a genuine post-reset server snapshot still heals the mark.
- **`ChatRepositoryImpl.fetchUserCached`**: one live attempt; on
  failure the error is reported to the health store, and for
  INFRASTRUCTURE failures the copies are walked in the r29 order —
  Firestore cache doc (`Source.CACHE`, same strict-parse +
  `buildFallbackUser` treatment as the live read) → directory
  mirror. VERDICT failures return the stale in-memory entry or
  null, never a fallback copy. `directoryFallbackUser` gains
  `liveReadFailedInfra`: the caller's fresh proof of an infra
  failure lets the mirror speak even if the health mark still lags;
  its historical routable-gate behaviour is unchanged otherwise
  (including the successful not-exists branch).
- **`UserRepositoryImpl.getDocCachedOrServer` /
  `getQueryCachedOrServer`**: same contract — live read; on infra
  failure, report + cache-source read; on verdict failure, null.
  This one change gives `getUserOnce` (group members, channels,
  chat-detail peer) and the contacts hydration their missing
  cache leg in front of the existing mirror fallback.
- **`ChatCacheMergeLogic.preserveStoredDisplay`** (pure): the Room
  upsert in `chatsFlow` back-fills title/avatarUrl from the stored
  row whenever the fresh preview's are blank — a fresh row may
  advance every conversation field but can never blank out a
  display copy the device already holds.
- **Mirror publish hygiene** (`MirrorPublishLogic`, pure): media
  values longer than the deployed function's 2,000-char cap are
  published as "" (honest "no mirror photo") instead of being
  stored truncated/corrupt. Storage URLs pass verbatim; the full
  legacy payload still renders via the Firestore doc legs.
- **Prepared, NOT deployed** (`supabase/functions/profile-mirror/
  index.ts`): photo/cover/icon fields get a 500,000-char media cap
  (`MAX_MEDIA_TEXT`) instead of the 2,000-char text cap. The change
  is in the repo; it takes effect only at the next profile-mirror
  redeploy (the standing transient-token route). Nothing about the
  live function changed tonight, and no behaviour depends on it —
  the client guard above is correct against the deployed cap.
- **Tests:** `R30LogicTest` (11 tests) — probe-evidence gate
  (incl. the quota-dead state healing only on real evidence),
  never-stomp merge (stored survives blank fresh, fresh wins when
  present, no cross-chat leak, both-blank stays blank), mirror
  media guard (URL verbatim, at-cap passes, over-cap and legacy
  data URIs withheld). The fallback ORDER and verdict line reuse
  r29's `ProfileLoadFallbackLogic`, already pinned by R29LogicTest.
- Regression discipline held: r28 pin-aware gate (call sites
  unchanged — only the health store gained a pure predicate),
  r29 fallback semantics (reused, not altered), r27 staged-save /
  no-stomp, dedupe, welcome-chat lock, camera pin, share/PiP,
  60 s ring, screenshot policy, admin tile #25, framed-avatar
  geometry — none touched.

## 4. Release

- CI: branch run **46214445401 SUCCESS**; fast-forward merge to
  main (ac3174a); main run **46215221494 SUCCESS** (verified via
  direct `gh run view --json` both times). Run number 276 →
  **versionCode 376**.
- APK: **62,204,383 bytes**, sha256
  **a7abcab0c42242241cbdffcd6fce37126fdb5afb64875323e12fb4fa680e6ada**,
  signing cert SHA-256
  **d59680f8722aae9bc3c744a5f5b4a95761e008c00205f7eaba794bd8d927dc0d**
  — MATCH (parsed from the v2 signing block of the CI artifact).
- Release **v1.0.0-r30** with BOTH `WESAL.apk` and
  `WESAL-Messenger.apk`; `releases/latest` = v1.0.0-r30 and the
  tinyurl target (`releases/latest/download/WESAL.apk`) was
  downloaded and verified sha-identical; /tmp copies deleted.
  (Publish note: a service restart interrupted the first
  `gh release create` mid-upload, leaving an empty draft; the
  assets were uploaded onto that draft and it was then published —
  the final state above is the verified one.) Console `app_update`
  target should now be **376** when the blocked console work
  happens.
- Server-side remainder, stated plainly: the profile-mirror media
  cap raise (2,000 → 500,000 chars for photo/cover/icon) is
  PREPARED in the repo but NOT deployed — the live function still
  truncates at 2,000, and the shipped client guard is written
  against that deployed cap. Deploying it rides the next
  transient-token function deploy; no r30 behaviour depends on it.
- Honest remainder: device-side proof is still the owner's test —
  opening the chats list tonight (Firestore still quota-dead)
  should render peer names + photos/frames from the on-device
  cache copy, in either pin posture.
