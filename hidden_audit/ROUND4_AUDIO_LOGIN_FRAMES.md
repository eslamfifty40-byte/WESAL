# ROUND 4 INVESTIGATION — Status audio dead / Add-account spinner / New-user frames not saved

Repo: `~/workspace/WESAL` at HEAD **751ebfe** (read-only investigation, no edits).
Owner report after round 3: (a) "مشغل حالة خالص الصوت مش شغال" — the status/story player produces
no sound at all; (b) the add-account/login button spins for a long time (screenshot: email filled,
password empty, main CTA dark with a faint spinner); (c) "الاطارات للناس اللي مسجلة جديد ما
بتتحفز" — frames for newly registered users are not saved.

Method: full source trace of the three paths at HEAD, plus `git diff d25f3d2..751ebfe`
(base → round 1 `86b4e5b` → round 2 `6a02bef` → round 3 `3d6cfb0`/`2f37e2d`/`751ebfe`) on every
file involved, and a three-generation comparison of `WesalAndroid/firestore.rules`
(`d25f3d2` = pre-round-1, `86b4e5b` = round 1, `751ebfe` = round 3; the round-3 file is the one
whose *deployment* is being verified separately with the owner — this report states, for each
generation, what the client write does **if that generation is the one live on the server**).

---

## 1. Stories / status audio playback (+ chat voice messages)

### 1.1 What the players are, and how they initialise

- **Audio statuses** are played by `VoicePlayerManager` (a raw `android.media.MediaPlayer`),
  driven from the story viewer. The play button in the fullscreen viewer calls
  `StoriesViewModel.toggleAudioPlayback(storyId, story.mediaUrl)`
  (`stories/StoriesScreen.kt:871`, viewer AUDIO branch `stories/StoriesScreen.kt:813-895`).
- **Video statuses** are played by `VideoPlayerBox` — ExoPlayer
  (`media/MediaViewerScreens.kt:122-144`): built with `playWhenReady = true` (line 132),
  **no `setVolume`, no `setAudioAttributes`, no audio-focus handling anywhere in the file**.
  Defaults apply (volume 1.0, default media attributes), so nothing in this composable mutes video.
- **VoicePlayerManager** (`voice/VoicePlayerManager.kt:29-68`): `togglePlay()` creates a
  `MediaPlayer`, `setDataSource(localFile)`, **synchronous `prepare()`** (line 46),
  `setVolume(preservedVolume, preservedVolume)` (line 47) where the preserved volume defaults
  to **1.0f** (`voice/VoicePlayerManager.kt:18`). There is **no `setAudioAttributes()` and no
  audio-focus request** — the player inherits the device's current audio mode/routing.
  Critically, the whole block is wrapped in `runCatching { … }` (line 43) with **no error
  callback and no state change on failure**: if `prepare()` throws (corrupt/partial/wrong-format
  file), the tap simply does nothing — no sound, no message, `playbackState` unchanged.

### 1.2 Where a status's `mediaUrl` comes from — and the broken fallback

Publish path (`data/repository/StoryRepositoryImpl.kt:283-352`): the recorded file
(MPEG-4/AAC `.m4a`, 16 kHz/32 kbps — `voice/VoiceRecorderManager.kt:52-60`) is uploaded by
`uploadFileToFirebaseStorage("stories_audio/$uid/$storyId.m4a", uri)` and the returned string is
stored verbatim as the story doc's `mediaUrl` (line 334). The publish call site passes
`Uri.fromFile(file)` (`stories/StoriesScreen.kt:1573-1575`).

`uploadFileToFirebaseStorage` (`data/repository/ImageEncode.kt:232-278`) has two exits:

1. **Storage upload succeeds** → an `https://` download URL. Playback handles this
   (see 1.3) and it works.
2. **Storage upload fails for any reason** (bucket not enabled, storage rules not deployed /
   denying, network) → silent inline fallback: if the file is ≤ 450 000 bytes it returns
   `"data:$mime;base64,…"` (lines 267-275). The `$mime` is
   `contentResolver.getType(uri)` (lines 236-238). **For a `file://` Uri — which is exactly
   what the story publish flow passes — `getType()` returns null**, so the fallback coerces to
   `"application/octet-stream"` (line 237-238) and the stored `mediaUrl` becomes
   **`data:application/octet-stream;base64,…`**.

Playback path (`stories/StoriesScreen.kt:400-434`) accepts exactly three shapes:
`data:audio…` (line 410), `wesal-plain://…` (line 416), `http…` (line 421).
**`data:application/octet-stream;…` matches none of them.** No branch writes any bytes, the
output `File` stays empty, the function returns null, and the only consequence is
`_uploadState.errorMessage = "تعذر تشغيل الحالة الصوتية"` (line 431) — which is rendered
**only as an item in the stories list behind the fullscreen viewer**
(`stories/StoriesScreen.kt:1090-1118`); the fullscreen viewer itself has no error surface.
Net user experience: tap "تشغيل الحالة الصوتية" → literally nothing happens, forever, for every
such story. A voice story at 32 kbps is ~4 KB/s, so **every audio story up to ~110 seconds**
takes this fallback whenever Storage is unreachable — i.e. in the owner's current deployment
state this is plausibly *every* audio story, matching "الصوت مش شغال خالص".

Two secondary defects in the same function:
- The `http` branch streams straight into the cache file; a mid-download failure leaves a
  **partial file** that still passes the `exists() && length() > 0` test (line 425), is handed
  to `MediaPlayer.prepare()`, throws, is swallowed (1.1), **and is then memoised in
  `cachedAudioFiles`** (line 428), so every later tap reuses the corrupt file.
- The cache filename is deterministic (`story_audio_$storyId.m4a`, line 409) with no validity
  check beyond non-zero length.

### 1.3 Chat voice messages — same player, healthier pipe, same silent failure

Chat voice playback: `ChatDetailViewModel.toggleVoicePlayback`
(`chat/ChatDetailViewModel.kt:779-783`) → `resolveMediaFile` (lines 763-777) →
`ChatRepositoryImpl.decryptMediaToCache` (`data/repository/ChatRepositoryImpl.kt:1243-1324`).
This decoder accepts `http`, `wesal-plain://`, **any `data:` URL** (lines 1281-1285 — no
`audio/` prefix requirement), and `wesal-inline://` encrypted payloads, so the
`data:application/octet-stream` fallback that kills stories **does** decode for chat voice
notes. Send side stores `uploadFileToFirebaseStorage`'s result as `mediaUrl` with
`isEncrypted=false`, `wrappedKeys=emptyMap` (`data/repository/ChatRepositoryImpl.kt:1156-1185`).
Residual risks for chat voice are the shared ones: the swallowed `prepare()` failure (1.1) and
the deterministic cache file in `decrypted_media/` being trusted on length alone (line 1268).
If voice notes are also silent for the owner, the prime suspect is the shared player (1.1/1.4),
not the chat decode pipe.

### 1.4 Audio mode / focus caveat (conditional)

Neither media player ever requests audio focus or sets audio attributes. The call stack sets
`AudioManager.MODE_IN_COMMUNICATION` when a call's audio route is applied
(`calls/WebRtcCallManager.kt:692-695`) and restores `MODE_NORMAL` in its teardown
(`calls/WebRtcCallManager.kt:847`). If a (currently failing) call attempt ever exits without
that teardown running, the device stays in communication mode and attribute-less `MediaPlayer`
playback is routed at call volume through the earpiece on many devices — perceptually "no
sound". This is a conditional aggravator, not a proven root cause; the proven root cause is 1.2.

### 1.5 Did rounds 1–3 break any of this? No — verify

`git diff --quiet d25f3d2 751ebfe` confirms **byte-identical** across all three rounds for:
`stories/StoriesScreen.kt`, `voice/VoicePlayerManager.kt`, `voice/VoiceRecorderManager.kt`,
`media/MediaViewerScreens.kt`, `data/repository/StoryRepositoryImpl.kt`,
`data/repository/ImageEncode.kt`. `decryptMediaToCache` extracted from base and HEAD is
byte-identical too. The round 1–3 changes to `WesalApplication.kt` / notifications touch
**notification channels only** (e.g. the `AudioAttributes` at `WesalApplication.kt:304-306` are
a `NotificationChannel`'s sound attributes, `USAGE_NOTIFICATION_RINGTONE`); channels govern
notification sounds, never in-app `MediaPlayer`/ExoPlayer output, and the round diffs contain
**no `AudioManager` mode/focus changes outside `calls/`**. Conclusion: story-audio breakage is
a **pre-existing client defect** (the 1.2 fallback/prefix mismatch + silent `runCatching`),
exposed — not caused — by the current deployment state of Storage. It was never going to be
fixed by any round 1–3 change, and the owner's "انت ما عدلتش حاجة" is, for this specific
surface, literally true of the code.

---

## 2. Login / add-account spinner

### 2.1 What the button actually waits on

The CTA spinner is `state.isLoading` from the single activity-scoped `AuthViewModel`
(`authentication/PhoneLoginScreen.kt:587-620`): spinner shown iff `state.isLoading` (line 601),
button disabled while `isLoading || googleLaunching` (line 589). **Design flaw that makes the
wait invisible:** the spinner's colour is near-black `0xFF041014` (line 603) drawn on the
*disabled* container colour `LoginElevated` (dark) — exactly the screenshot's "dark empty
button with a faint ring". There is no progress text on any auth wait.

Every `isLoading = true` path in `AuthViewModel` is wrapped in
`authCall()` = `withTimeoutOrNull(AUTH_TIMEOUT_MS = 20_000)` (`authentication/AuthViewModel.kt:74-84`),
so **the spinner cannot spin forever in the current code — its hard ceiling is ~20 s per
attempt**. The problem is that 20 s is *routinely consumed in full*, because the repository's
internal bounds **stack** on a stalled Firestore stream (each read waits out its own ceiling
before failing open):

Email sign-in (`data/repository/AuthRepositoryImpl.kt:224-260`), in order:
1. `isIdentifierBanned()` — **before the password is even checked**: up to **2 ×
   `awaitBounded()` (12 s each)** (`AuthRepositoryImpl.kt:115-141`, helper at 1603-1606).
2. `auth.signInWithEmailAndPassword().await()` — unbounded itself, cancellable by the VM ceiling.
3. `assertUserNotBannedOrSignOut()` — another `awaitBounded()` 12 s read (lines 143-180).
4. (switch only) `clearActiveSessionForSwitch()` — `awaitQueued()` 6 s + a Room clear
   (lines 1533-155
...[truncated 11084 chars]5).
5. `ensureUserSkeletonExists()` — skeleton `get().awaitBounded()` 12 s (line 556), writes via
   `awaitQueued()` (default 6 s, definition at lines 1593-1595 — timeouts swallowed, result
   discarded), numeric-id allocation wrapped at 8 s (line 606).

Sum of the pre-skeleton ceilings alone (12 + 12, in the worst case 12 + 12 + 12) already meets
or exceeds the VM's 20 s ceiling. On a healthy connection all of this is sub-second; on a
wedged Firestore gRPC stream (the exact failure mode round 2's comments describe) **every
attempt burns the full 20 s and ends in the generic timeout error** — while Firebase Auth
itself succeeded in the first second. The user is then actually signed in underneath a UI that
reported failure.

### 2.2 The add-account (switcher) flow specifically

- The add-account destination shares the **same activity-scoped `AuthViewModel`**
  (`presentation/WesalNavHost.kt:190-214`) and wipes it on entry via
  `LaunchedEffect(Unit) { authViewModel.resetForNewLogin() }` (lines 195-197).
- **The spinner CAN outlive the auth result here in effect, though not in mechanism:** when the
  20 s ceiling fires mid-skeleton (auth already succeeded), the VM reports a timeout failure
  and clears `isLoading`, but the NavHost's uid-change handler **deliberately does not navigate
  away from `add_account` routes** (`WesalNavHost.kt:119-135`, exclusion at line 126) — that
  rescue navigation exists for every other route. So the user stays on the add-account form,
  told the sign-in "timed out", while the app is in fact signed in as the new account; only
  backing out or restarting reveals it. Each retry re-burns up to 20 s.
- The screenshot's **empty password field** is the signature of the **Google** add-account
  path, not email: `signInWithGoogleIdToken` sets the same shared `isLoading`
  (`authentication/AuthViewModel.kt:206-211`) so the *email* CTA spins while the Google chain
  (credential → ban reads → ban assert → `clearActiveSessionForSwitch` → skeleton,
  `AuthRepositoryImpl.kt:182-221`) burns its stacked ceilings; the password field is never
  touched. (Email submit with an empty password cannot start the spinner at all — validation
  rejects `< 6` chars before `isLoading` is set, `AuthViewModel.kt:288-291`.)

### 2.3 Do the round-3 referral reads contribute? No (materially)

- Skeleton create branch: `pendingInviteId` read is `withTimeoutOrNull(2_000)` over the
  **local** DataStore flow (`AuthRepositoryImpl.kt:626-632`), and `stampReferralAttribution`
  is fire-and-forget in `appScope`, internally bounded (8 s resolve + 6 s re-read,
  lines 514-541). It cannot hold the sign-in spinner.
- `completeUserProfile`: the round-3 `manualInviteId` read is likewise 2 s-bounded and local
  (`AuthRepositoryImpl.kt:952-957`), stamp fire-and-forget. Worst case +2 s *inside* the
  profile-completion attempt, under the same 20 s VM ceiling.
- The one genuinely **unbounded** repository await left on an auth-adjacent path is the
  profile-setup **photo upload**: `withContext(Dispatchers.IO) {
  uploadProfileMediaToStorageOrSmallFallback(…) }` with no timeout
  (`AuthRepositoryImpl.kt:903-913`), and it runs **before** the profile `updates` write
  (line 941) — a stalled Storage upload therefore eats the whole 20 s ceiling and the entire
  completion (frame stamp included, §3) fails for that attempt.
- Adjacent, not add-account: when the "contact support" flag is pending, both VM sign-in
  flows await `chatRepository.openSupportChatByNumericId()` **outside** `authCall`
  (`AuthViewModel.kt:253-267` and `342-356`), and that function uses raw unbounded
  `Source.SERVER` `.await()`s (`data/repository/ChatRepositoryImpl.kt:722-737`). In that
  specific flow the spinner truly has no ceiling. It cannot trigger from the add-account
  screen (the support button/flag is not reachable there), but it is the same bug class.

**Verdict (b):** not an infinite spinner in the add-account flow — a 20 s ceiling that the
stacked 6–12 s repository bounds reliably saturate on a bad stream, an invisible
near-black-on-dark spinner, a timeout error that misreports a *successful* authentication,
and a NavHost exclusion that leaves the user stranded on the form afterwards. From the
owner's chair that is indistinguishable from "بيعلّق زي ما هو".

---

## 3. New-user frame stamping (client trace)

### 3.1 The two stamp points, end to end

**Stamp 1 — skeleton create** (`AuthRepositoryImpl.ensureUserSkeletonExists`, create branch,
lines 556-605): `readGlobalCustomerDefaults()` reads `system_config/global_appearance`,
bounded 5 s, **fail-open**: on timeout/missing doc it returns `enabled=true,
frameId = WesalFrameCatalog.DEFAULT_ALL_CUSTOMERS_FRAME_ID = "all_customers"`
(`AuthRepositoryImpl.kt:361-388`; constant at `core/util/WesalFrameCatalog.kt:305`, artwork
re-pointed to the basic `cust_01` ring in round 2). `initialFrame = if (enabled) frameId
else ""` (line 565) is placed in the create map as `"frameId" to initialFrame` (line 581),
inside **one single `userRef.set(newUserMap, SetOptions.merge()).awaitQueued()`** (line 605)
together with ~24 other fields (identity, phone, privacy map, publicKey, …).

**Stamp 2 — profile completion** (`AuthRepositoryImpl.completeUserProfile`, lines 820-1005):
reads the existing doc (`docRef.get().awaitBounded()`, line 851); **only if**
`currentFrameId.isBlank() || currentIconId.isBlank()` (lines 875-877) and a fresh
`readGlobalCustomerDefaults()` says enabled, it adds `updates["frameId"] =
globalDefaults.frameId` + `updates["frameExpiresAt"] = 0` (lines 881-883) into **one single
`docRef.set(updates, SetOptions.merge()).awaitQueued(8_000)`** (line 941) together with
~13 other fields (displayName, bio, privacySettings, birthDate, phoneNumber, phoneHash,
locationGranted, profileCompleted, publicId, photoUrl, iconId/iconUrl, …).

**No third chance:** the existing-doc branch of `ensureUserSkeletonExists` (later sign-ins)
never touches `frameId` (updateMap at lines 680-709), so a frame lost at registration is only
ever repaired by re-running profile completion or by an admin/mod grant.

### 3.2 Every client-side condition under which the stamp is skipped or its write can fail

1. **Admin toggle off:** if `global_appearance.globalCustomerFrameEnabled == false`, Stamp 1
   deliberately writes `frameId = ""` and Stamp 2 adds nothing (lines 565, 878-889). By design,
   but indistinguishable from the bug for the owner if the toggle/doc state is unexpected.
2. **Fate-sharing in one atomic set (the big one):** in both stamps, `frameId` succeeds or
   fails **with the entire field map**. Any single field the live rules reject — or any
   rules-evaluation error on the write — denies the whole `set()`: at create, the *user doc
   itself* never lands server-side; at completion, `profileCompleted`, name, phone **and**
   frame all roll back together.
3. **`awaitQueued()` makes denial invisible:** it discards the result and swallows the
   timeout (lines 1593-1595). If the server ack (or the PERMISSION_DENIED) arrives after the
   6 s / 8 s window, the client proceeds as if saved; Firestore later rolls the local doc
   back when the denial lands. The user *sees* a framed profile locally that the server
   never kept — "ما بتتحفز" exactly.
4. **Phantom-doc skip at completion:** if Stamp 1's create is queued locally but
   server-rejected, `docRef.get()` at completion still returns the **local pending doc**
   (default source serves cache incl. pending writes) *with* `frameId` already set → Stamp 2's
   blank-check (line 875) concludes "already framed" and does not re-stamp; when the create's
   denial lands, both writes unwind.
5. **Completion can die before the write:** `reserveUniquePhone` timeout (12 s → throw,
   lines 841-848), `validateBirthDate`, the `awaitBounded` doc read (line 851), and the
   unbounded photo upload (§2.3) all run **before** line 941 — any failure means no `updates`
   write at all for that attempt (visible error; user must retry the whole form).
6. **Config-read fallback divergence:** if the 5 s config read times out at Stamp 2 while it
   succeeded at Stamp 1 (or vice versa), the fallback stamps `"all_customers"` instead of the
   admin's configured frame — a frame *is* saved, but not the configured one.
7. **What does NOT skip it:** the round-3 referral reads/stamps (fire-and-forget, §2.3) and
   the numeric-id allocation (separate merge write, 8 s-bounded, line 606) never block or
   poison either stamp on the client.

### 3.3 What the live rules generation does to each stamp

**Create rule — all three generations allow the skeleton create** (owner-only; guards only
against self-granting `isVerified=true`, `verifiedByUid`, `deletedPermanent=true`,
`isBanned=true` — none of which the create map sets):
- pre-round-1: `firestore.rules@d25f3d2:162-166`
- round 1: `firestore.rules@86b4e5b:189-193` (identical)
- round 3: `firestore.rules@751ebfe:246-257` (adds only the anti-spoof guard: create may not
  claim `numericId` 10001/10002 — the create map contains no `numericId` at all, so Stamp 1
  is unaffected). `frameId` is unrestricted at create in all three ⇒ **Stamp 1 lands under
  every generation, provided the write reaches the server** (cf. §3.2.3).

**Completion update — the generations diverge sharply**, because the update rule is
diff-based and all-or-nothing (§3.2.2):
- **(i) Pre-round-1 rules (`d25f3d2:167-199`):** `frameId` **and** `frameExpiresAt` are in the
  owner-update protected list (lines 181-183). If Stamp 2 fires (frame was blank), the update
  touches protected keys ⇒ **the entire completion update is DENIED** — profile completion
  itself fails server-side (silently, per §3.2.3), not just the frame. If Stamp 1 already set
  the frame, the completion update doesn't touch it and passes.
- **(ii) Round-1 rules (`86b4e5b:194-226`):** the users create/update rules are **byte-identical
  to pre-round-1** (round 1's ban gate `isCurrentlyBanned()` was deliberately *not* applied to
  the users collection — see the comment at `86b4e5b` rules lines 58-71). Same outcome as (i).
- **(iii) Round-3 rules (`751ebfe:258-360`):** `frameId`/`frameExpiresAt` were removed from
  the protected list and replaced by a self-pick carve-out (lines 302-326). Stamp 2's value
  is allowed if **any** arm matches: frame unchanged/cleared (302-303), previously granted
  (304), previously worn (305), the built-in default **`'all_customers'`** (line 310), or the
  **global-default arm** (lines 311-325): `system_config/global_appearance` exists **and**
  its `globalCustomerFrameEnabled == true` (note `.get(…, false)` — a doc missing the field
  reads as OFF here, unlike the client's fail-open `?: true`) **and** the stamped value equals
  that doc's `defaultCustomerFrameId` or `defaultFrameId`. The admin panel writes exactly
  `globalCustomerFrameEnabled` + `defaultFrameId` (`UserRepositoryImpl.kt:2415-2416`), and
  the client reader checks the same fields in the same order — so under round-3 rules Stamp 2
  lands **iff the config doc exists with the toggle explicitly true and the client's read of
  it succeeded**; if the client's config read timed out and it fell back to `"all_customers"`,
  line 310 still saves the write. The remaining denial case under (iii): config doc exists,
  toggle true, admin configured a non-default frame, **and** the client's 5 s read raced/
  failed in a way that produced a different value than the doc's — narrow but real.
  (The round-3 referral carve-out at lines 327-340 and the numericId anti-spoof arm at
  341-360 do not intersect the frame fields.)

### 3.4 Bottom line for (c)

Client-side, the stamp logic is present and correct at both stamp points; there is **no
client path that silently omits `frameId` while saving the rest** — omission happens only via
the admin toggle (§3.2.1) or the blank-check (§3.2.4). "Frames not saved for new users" is
therefore produced by the **write-fate layer**, in descending likelihood for the owner's
current state:
1. **Live rules are generation (i)/(ii)** (round-3 rules not yet deployed — being verified
   separately): any new user whose skeleton frame was blank (toggle off at create, or a
   pre-round-2 doc) gets their **whole completion update denied** the moment Stamp 2 adds
   `frameId`; and per §3.2.3 the client reports success anyway. Users whose create stamped
   the frame keep it — matching a partial, confusing failure pattern.
2. **`awaitQueued` + server rejection of the create itself** (§3.2.3/§3.2.4): doc + frame
   exist only locally and unwind later, under any rules generation that denies the create
   for an unrelated field.
3. Under round-3 rules **deployed**, Stamp 1 + Stamp 2 both land except the narrow
   config-race in §3.3(iii) and the toggle-off case.

---

## Summary of root causes

| # | Complaint | Root cause (evidence) | Regression from rounds 1–3? |
|---|-----------|------------------------|------------------------------|
| a | Status audio silent | Publish fallback stores `data:application/octet-stream;base64` (`ImageEncode.kt:236-275` + `Uri.fromFile` at `StoriesScreen.kt:1575`); story playback accepts only `data:audio`/`wesal-plain://`/`http` (`StoriesScreen.kt:400-434`) → tap does nothing; error rendered only behind the viewer (`StoriesScreen.kt:1090`). Player swallows all `prepare()` failures (`VoicePlayerManager.kt:43`). | **No** — all six playback files byte-identical since base; FCM channel changes are notification-only. Pre-existing defect exposed by Storage being unreachable. |
| b | Login/add-account spinner | 20 s VM ceiling (`AuthViewModel.kt:74-84`) saturated by stacked 6–12 s repository bounds (`AuthRepositoryImpl.kt:115-180, 543-632`); near-black spinner on dark disabled button (`PhoneLoginScreen.kt:589-606`); add-account route excluded from the uid-change rescue navigation (`WesalNavHost.kt:126`), so a timed-out-but-successful sign-in strands the user on the form. Screenshot = Google path spinning the shared `isLoading`. | Partially — the ceiling/bounds are round-2 design; they converted "forever" into "20 s + misleading error", not into "fast". |
| c | New-user frames not saved | Frame shares one atomic `set()` with ~24 (create) / ~13 (completion) fields (`AuthRepositoryImpl.kt:605, 941`); `awaitQueued` hides server denial (1593-1595); under pre-round-3 rules the completion stamp touches protected `frameId`/`frameExpiresAt` and gets the **whole update denied** (`firestore.rules@d25f3d2:181-183`, `@86b4e5b:208-210`); round-3 rules fix this via the carve-out (`@751ebfe:302-325`) **only once deployed**. | The client stamp is round-2; its rules counterpart only exists in the round-3 file. |
