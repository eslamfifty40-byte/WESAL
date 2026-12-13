# FIXLOG — Round 4, Impl B (media / auth / startup / frame self-heal)

Base: HEAD `751ebfe`. Evidence: `hidden_audit/ROUND4_AUDIO_LOGIN_FRAMES.md`.
Scope exclusions honoured: `firestore.rules`, `WesalComponents.kt` and all avatar
files untouched (owned by Impl A — its working-tree changes to AlphaBounds /
FramedCutoutLayout / WesalComponents / WesalImageModel are not part of this log).

---

## 1) Status audio (root cause: `data:application/octet-stream` fallback)

### 1a. Upload MIME — `data/repository/ImageEncode.kt`
- New `mimeTypeForFileExtension(ext)`: m4a→audio/mp4, mp3→audio/mpeg, aac→audio/aac,
  wav→audio/wav, ogg/oga→audio/ogg, opus→audio/opus, mp4/m4v→video/mp4, mov→
  video/quicktime, webm→video/webm, 3gp→video/3gpp, jpg/jpeg→image/jpeg, png→
  image/png, webp→image/webp, gif→image/gif; null otherwise.
- New `resolveUploadMimeType(ctx, uri)`: resolver type wins when it is a real type;
  when `getType()` is null/blank **or literally `application/octet-stream`**, the
  MIME is derived from the Uri's file extension. Octet-stream is now emitted only
  for genuinely unknown file types.
- `uploadFileToFirebaseStorage` uses it for both the Storage metadata contentType
  and the inline `data:` fallback — so a `file://` `.m4a` story upload now stores
  `data:audio/mp4;base64,…` instead of `data:application/octet-stream;base64,…`.
  Side benefit: `file://` images now also resolve to `image/*`, so they take the
  proper image inline-fallback branch instead of the raw-bytes branch.

### 1b. Story playback decode — `stories/StoriesScreen.kt` (`StoriesViewModel.toggleAudioPlayback`)
- Scheme check widened from `data:audio…` to **any `data:` URL**, decoded exactly
  like the chat voice-note path (`ChatRepositoryImpl.decryptMediaToCache`):
  `Base64.decode(mediaUrl.substringAfter("base64,"), Base64.NO_WRAP)`. This makes
  every already-published octet-stream story playable retroactively.
- `wesal-plain://` and `http` branches unchanged.
- Cached-file fast path now also requires `length() > 0` (mirrors the chat path),
  so a zero-length memoised file is re-resolved instead of handed to the player.
- Each attempt first clears `uploadState.errorMessage`, so a stale error never
  sits in the viewer; failure still sets `"تعذر تشغيل الحالة الصوتية"` (line ~431).

### 1c. Error surface inside the fullscreen viewer — `stories/StoriesScreen.kt`
- The AUDIO card in the fullscreen viewer now renders, under the play button:
  `playbackState.error ?: uploadState.errorMessage` in `WesalError` bodySmall,
  centred. Previously the decode error rendered only in the stories list *behind*
  the viewer, and player failures rendered nowhere.

### 1d. Player — `voice/VoicePlayerManager.kt`
- `VoicePlaybackState` gains `error: String? = null` (defaulted; source-compatible
  for all existing consumers in chat + stories).
- `togglePlay`'s `runCatching` now has `.onFailure`: releases the player and sets
  state `error = "تعذر تشغيل الملف الصوتي"` instead of silently doing nothing.
  A `MediaPlayer.setOnErrorListener` does the same for async playback errors.
  Successful (re)starts clear the error; `stop()` resets state (error cleared).
- Every new player gets `AudioAttributes` (USAGE_MEDIA / CONTENT_TYPE_SPEECH) so
  playback stays on the media stream instead of inheriting a call's communication
  mode (earpiece-at-call-volume = "no sound").
- Audio focus: requested on successful start (`AUDIOFOCUS_GAIN_TRANSIENT`,
  STREAM_MUSIC — the same classic overload `WebRtcCallManager` already uses),
  abandoned in the shared `releasePlayer()` used by `stop()`/error paths.
- Constructor now injects `@ApplicationContext Context` (Hilt-only construction;
  verified no manual instantiations exist). Player not redesigned: same
  MediaPlayer, same synchronous `prepare()`, same progress loop.

## 2) Login spinner / add-account — de-stacked bounds

### `data/repository/AuthRepositoryImpl.kt`
- `isIdentifierBanned`: the canonical and legacy banned-identifier reads now run
  **in parallel** (`coroutineScope` + two `async`s), each capped at **4s**
  (was sequential, 12s each → up to 24s of the 20s VM ceiling before the password
  was even checked). Fail-open-on-timeout policy unchanged; canonical still wins
  when both exist.
- `assertUserNotBannedOrSignOut`: user-doc read cap **12s → 4s** (skipped on
  timeout, as before).
- `ensureUserSkeletonExists`: skeleton `get()` cap **12s → 4s** (fails fast with
  the existing honest timeout error); numeric-id allocation wraps **8s → 5s**
  (both the create branch and the existing-doc branch); the existing branch's
  private-info read also **8s → 5s** (same de-stacking pass, same function).
  Worst-case stacked repository time on the sign-in path drops from ~36s+ of
  sequential ceilings to ~13s, and a healthy sign-in is untouched (all reads are
  sub-second when Firestore responds). The AuthViewModel 20s ceiling was NOT
  changed — it is now a true backstop instead of the routine outcome.

### `presentation/WesalNavHost.kt`
- The uid-change rescue navigation no longer excludes `add_account` routes (only
  `phone_login` stays excluded, since that flow navigates itself). A sign-in that
  succeeded at Firebase Auth but timed out in the repository now still lands the
  user on Home instead of stranding them on the add-account form.

### `authentication/PhoneLoginScreen.kt`
- CTA loading spinner colour `0xFF041014` (near-black, invisible on the disabled
  dark `LoginElevated` container) → `Color.White`. The Google button's spinner
  already used `LoginCyan` and was left alone.

## 3) Startup gate — `presentation/MainViewModel.kt`

**Found:** the gate was already network-free by construction — `_startDestination`
is initialised synchronously from `authRepository.currentUserId` (disk-restored
Firebase user), `MainActivity` composes the NavHost immediately (comment in
MainActivity confirms no loading gate), and the Firestore verification
(`userRepository.getUserOnce`) already runs in a background `launch`. The only
unbounded waits left were the *local* refinement reads in
`resolveInitialRouteFast()`: `observeAuthState().first()` and
`prefs.settingsFlow.first()`.

**Changed:** both local reads now have a hard **3s cap** (`withTimeoutOrNull`).
On timeout the uid falls back to `currentUserId` and a timed-out cache read simply
keeps the construction-time destination (Home for a cached user, PhoneLogin
otherwise); the asynchronous Firestore verification below is unchanged and still
never gates the first frame.

## 4) Frame stamp self-heal — `data/repository/AuthRepositoryImpl.kt`

- New `healMissingFrameStamp(uid)`: fire-and-forget in `appScope`, guarded by a
  `@Volatile frameHealAttemptedUid` so it runs **at most once per session per
  user**. It reads the current global defaults via the existing
  `readGlobalCustomerDefaults()` and, when enabled and non-blank, writes a small
  dedicated merge update containing **frameId only**. No-op when the admin toggle
  is off or no default is configured; failures only log.
- Wired into the existing-doc branch of `ensureUserSkeletonExists` (all three
  sign-in flows + account switch funnel through it): the already-fetched snapshot's
  `frameId` is read into `existingFrameId`, and the heal fires after the regular
  update write **only when it is blank** — a non-blank frame is never overwritten.
- Rationale (from the investigation §3): the original stamps share one atomic
  `set()` with ~13–24 fields and `awaitQueued` hides server denials, so under the
  pre-round-3 rules the completion stamp was denied invisibly and never retried.
  The dedicated frameId-only update is allowed by the round-3 rules' self-pick /
  global-default carve-out and cannot be dragged down by an unrelated field.

---

## Files changed (7)
1. `data/repository/ImageEncode.kt` — extension MIME resolution for uploads.
2. `stories/StoriesScreen.kt` — any-`data:` decode + in-viewer playback errors.
3. `voice/VoicePlayerManager.kt` — error state, USAGE_MEDIA attributes, audio focus.
4. `data/repository/AuthRepositoryImpl.kt` — parallel 4s ban reads, 4s ban assert,
   4s skeleton get, 5s numeric allocation (+5s private-info read), frame self-heal.
5. `presentation/WesalNavHost.kt` — rescue navigation covers `add_account`.
6. `authentication/PhoneLoginScreen.kt` — visible (white) CTA spinner.
7. `presentation/MainViewModel.kt` — hard 3s cap on local startup route resolution.

## Test impact
- No existing unit/instrumented test references any touched file or symbol
  (verified by grep over `app/src/test` for VoicePlayer, toggleAudioPlayback,
  awaitBounded, uploadFileToFirebaseStorage, StartDestination, ImageEncode,
  AuthRepositoryImpl, MainViewModel, mimeType). No test was modified.
- `VoicePlaybackState` gained a defaulted field — source-compatible for all
  consumers (chat, stories, draft preview).
- `VoicePlayerManager` constructor gained a Hilt-provided `@ApplicationContext`
  parameter; no manual constructions exist in the codebase.
- New pure helper `mimeTypeForFileExtension` is JVM-testable but no test was added
  (not requested); behaviour is a static lookup table.
- Not compiled locally (no Gradle run in this environment) — verification was by
  full-diff review and brace/paren balance checks on every edited file (all
  balanced; StoriesScreen's crude-checker delta is identical at HEAD, i.e.
  pre-existing checker artifact from char/raw-string literals).
