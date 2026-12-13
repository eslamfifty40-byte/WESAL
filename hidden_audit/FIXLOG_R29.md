# FIXLOG R29 — «بيانات الحساب» hard-fails on quota-dead Firestore despite two local copies

Owner's r28 report (2026-11-29 03:32 Cairo, screenshot
`~/workspace/user/files/178506_0_209n.jpg`): the «بيانات الحساب»
(account data) screen shows only «تعذر تحميل الملف الشخصي — تحقق من
الاتصال وحاول مرة أخرى» with an «إعادة المحاولة» button. Firestore is
quota-dead until ~10:00 Cairo — exactly the night the failover exists
for.

## 1. Trace (r28 code, main @ afeafd6)

- The screen is `UserProfileDetailScreen` (its top bar reads
  «بيانات الحساب» for every uid, own and peer alike). Its ViewModel
  loads the profile through exactly one call:
  `userRepository.observeUserState(targetUid)` (`UserProfileDetailScreen.kt:111`),
  and `UserLoadState.Failed` renders precisely the owner's screenshot
  (CloudOff icon + the quoted copy + retry, screen lines 631–651).
- `observeUserState` (`UserRepositoryImpl.kt:651`, pre-fix) was a bare
  Firestore snapshot listener: `error != null → Failed(error)`. It
  never consulted the Firestore cache as a document, never called
  `DirectoryMirrorSync.fetchMergedUser`, and never reported the error
  to `BackendHealthStore`. **r25 patched `getUserOnce`, `observeUser`,
  and `observeCurrentUser` — `observeUserState` was the one profile
  read path left without any fallback.**
- The on-device snapshot could not have saved it even if consulted:
  `CachedOwnProfile` carries gate fields only (numericId, phoneHash,
  verification mirror, ban state) — no displayName/photo/bio — and is
  read only at sign-in/entry (`AuthRepositoryImpl`, `MainViewModel`).
  It is an entry ticket, not a renderable profile.
- The renderable copies both existed as mechanisms and were simply
  never asked: (a) the Firestore cache doc (the full registry doc,
  delivered by `get(Source.CACHE)`), and (b) the Supabase mirror —
  `MirrorMergeLogic.merge(null, mirror, presence)` builds a complete
  display user from the mirror alone, and r25/r28 activation left the
  `profile-mirror` function live.
- **r28 gate interplay — killed as a cause:** the directory client
  passes `trafficClass = PRESENCE_PROFILES` through
  `SupabaseFunctionCaller.callFunction`, where r28's
  `BackendHealthStore.planeCallDecision` runs; with the owner's
  explicit Supabase pin for that class the decision is PROBE even
  under a Supabase DOWN mark (rate-limited 1/min), and NORMAL when
  healthy. The mirror read is not vetoed for him — this screen never
  issued one. (Whether his uid's mirror ROW was ever published cannot
  be read from here — the stored credential still returns 403
  `database_read`, the standing r28 evidence gap. The fix therefore
  tries the on-device cache FIRST: his own doc is certainly in the
  device's Firestore cache from daily use, so tonight's screen heals
  from the cache even if the mirror row were missing.)

## 2. Siblings checked

- `ProfileScreen` (own profile) and the Settings profile card both
  ride `observeCurrentUser` → `observeOwnUserWithPrivateInfo`, which
  HAS the r25 mirror fallback — but the same defect class, milder:
  (a) on ANY listener error it unconditionally `trySend(null)`,
  stomping a copy already on screen (e.g. one just delivered from
  cache) until the one-shot mirror fetch landed — or forever, if it
  missed; (b) the fallback fired once per subscription and never
  consulted the Firestore cache.
- `getUserOnce` already falls back to the mirror when its read fails
  — not the hard-fail pattern; left unchanged.
- Chat headers / peer rows ride `observeUser`, which has the r25
  mirror loop; left unchanged.

## 3. Root cause (2–3 lines)

`observeUserState` — the account-data screen's only load path — was a
raw Firestore listener with no fallback at all: the first quota error
became `UserLoadState.Failed` and the screen had nothing else to
render, while the cache doc and the Supabase mirror (both able to
render the profile) were never consulted on this path; the slim
sign-in snapshot holds no display fields and could not have rendered
it anyway.

## 4. The r29 fix (branch `r29-profile-offline`, commit 63903ac)

- **New pure logic** `core/util/ProfileLoadFallbackLogic.kt`:
  `errorAction(hasCopy, isInfraError)` → KEEP_CURRENT (a rendered
  copy is never stomped by an error) / TRY_FALLBACK (no copy +
  infrastructure failure) / FAIL (no copy + verdict failure — a
  fallback never papers over PERMISSION_DENIED, the r25 line);
  `pickFallback(cache, mirror)` → cache wins, mirror second, both
  null = no copy; `shouldEmitNotFound(hasCopy)` → a missing-doc
  verdict never erases a rendered copy. 7 tests in `R29LogicTest`.
- **`observeUserState` rewritten** as a channelFlow around the same
  listener: errors are now reported to `BackendHealthStore` (arming
  the other paths' outage knowledge, as every sibling listener
  already did); on an infra error with nothing rendered, a single
  fallback run (`profileStateFallbackUser`) tries the cache doc
  (`Source.CACHE`, mapped with the same `toWesalUser` the listener
  uses, private-unredacted for self) then
  `directorySync.fetchMergedUser(uid, null)`; a hit emits `Loaded`,
  a total miss emits the honest `Failed`. Live snapshots, genuine
  NotFound, and Loading semantics are otherwise unchanged; the
  ViewModel's retry re-subscribes the whole flow as before.
- **`observeOwnUserWithPrivateInfo` hardened** (own profile +
  Settings card): the last emitted merged user is tracked; an
  infrastructure error no longer emits null at all (a rendered copy
  survives; a not-yet-rendered one is not blanked); the fallback —
  started only when nothing has rendered — retries on the mirror TTL
  (30 s) until a live doc or a copy lands: cache doc first, routed
  through `emitMerged()` so the private-info merge, snapshot refresh
  and mirror publish behave exactly as a live emission; the mirror
  second, sent directly (a mirror-built user must never flow through
  `emitMerged` — its absent phone fields would degrade the saved
  gate snapshot's verification verdict). Verdict errors keep the
  historical null.
- **Not faked:** edits remain server-bound with their existing
  honest failure/queue behaviour; only READS gained fallbacks. A
  fallback-rendered profile is display data — ban/registry verdicts
  still come from Firestore when it speaks (mirror-built users carry
  model defaults for registry fields, per MirrorMergeLogic).
- Regression discipline held: r28 pin-aware gate, r27 no-stomp /
  staged-save, dedupe, welcome-chat lock, camera pin, share/PiP,
  60 s ring, screenshot policy, admin tile #25 — none touched.

## 5. Release

- CI: branch run **46212038639 SUCCESS**; fast-forward merge to main
  (63903ac); main run **46212643428 SUCCESS** (verified via direct
  `gh run view --json` both times). Run number 273 → **versionCode
  373**.
- APK: **62,201,351 bytes**, sha256
  **a988b6b42b4b58c1db9d0317ea88d26335b9dcac0fd391c9154500513607cd80**,
  signing cert SHA-256
  **d59680f8722aae9bc3c744a5f5b4a95761e008c00205f7eaba794bd8d927dc0d**
  — MATCH (v2-block parser validated against the r28 release APK,
  whose downloaded sha matched its fixlog).
- Release **v1.0.0-r29** with BOTH `WESAL.apk` and
  `WESAL-Messenger.apk`; `releases/latest/download/WESAL.apk` (the
  tinyurl target) downloaded and verified sha-identical; /tmp copies
  deleted. Console `app_update` target should now be **373** when the
  blocked console work happens.
- Honest remainder: device-side proof is still the owner's test —
  opening «بيانات الحساب» tonight should render his data from the
  on-device cache copy with Firestore still quota-dead.
