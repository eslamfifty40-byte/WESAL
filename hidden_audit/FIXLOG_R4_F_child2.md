# FIXLOG R4-F child2 — P1-2 (§5.4 base64 fallbacks) + P1-5 upload-side (§1.4 resumable hooks)

- **Date:** 2026-11-27 · **Base HEAD:** `751ebfe` · **Nothing committed, nothing reverted.**
- Edited ONLY: `data/repository/ImageEncode.kt`, `core/util/WesalFrameLibrary.kt`.
  `ProfileSetupScreen.kt` was NOT edited (see Row 1, caller check — no silent swallow exists).
  The other agents' uncommitted changes in `ImageEncode.kt` (status-audio MIME fix:
  `mimeTypeForFileExtension` / `resolveUploadMimeType`, ~:249–285) were built on, not reverted;
  `uploadFileToFirebaseStorage` still resolves its MIME through `resolveUploadMimeType`.

---

## Row 1 — P1-2 (§5.4, remove base64 media fallbacks): **CLOSED** (one signature note below)

### ImageEncode.kt
- `uploadProfileMediaToStorageOrSmallFallback` (now at **:198**, KDoc :186–197): the trailing
  fallback that returned `uriToBase64Smart(...)` (a `data:` string callers stored into
  photoUrl/coverUrl) is deleted. It now captures the real exception from
  `uploadRawBytesToStorage` (`.onFailure { storageFailure = it }`) or from the encode/read
  step, and on Storage failure **throws that real exception** (`throw (storageFailure ?:
  IllegalStateException("تعذر رفع الصورة إلى التخزين السحابي"))`, :232). Success path unchanged.
  - **Signature note (deliberate):** the task said "return Result.failure" *and* "keep names
    and signatures identical". This function's existing signature is `suspend fun …: String`
    (not `Result<String>`), with 11 call sites in files owned by other agents
    (UserRepositoryImpl :833/:856/:931/:952/:1849/:3876, AuthRepositoryImpl :1042,
    ChannelRepositoryImpl :892, ChatRepositoryImpl :943, GroupRepositoryImpl :180/:270).
    Changing the return type to `Result<String>` would break all of them. Throwing preserves
    the identical signature and reaches the identical outcome: every one of those call sites
    sits inside a `runCatching`/try-catch repository function, so the throw becomes that
    repository's `Result.failure` with the real exception. No `data:` string can be returned.
- `uploadLibraryImageOrDataUrl` (:235): delegates to the function above, so it inherits the
  fail-on-Storage-error behaviour; name/signature unchanged. (Grep: it has no callers outside
  ImageEncode.kt today.)
- Generic upload path fallback (~:310 old): deleted from `uploadFileToFirebaseStorage` as part
  of Row 2 — both the small-image `uriToBase64Smart` data-URL branch and the ≤450 000-byte
  `"data:$mime;base64,…"` branch are gone; failures now propagate to the function's outer
  `runCatching` → `Result.failure` with the real upload exception.

### Encode-helper caller classification (helpers at old :83/:108/:125/:137 are the `data:`
### returns inside `uriToBase64Smart`, :63–138)
Grepped across the whole app + tests for `uriToBase64Jpeg|uriToBase64Smart|uriToBase64Audio`:
- `uriToBase64Smart` (:63; data: returns at :83/:108/:125/:137) — **KEPT.** Its only callers
  were inside ImageEncode.kt: :195→now :209 (profile-upload byte preparation), :208 (the
  deleted profile fallback) and :301 (the deleted generic fallback). After this fix its sole
  remaining use is legitimate and internal: `uploadProfileMediaToStorageOrSmallFallback`
  uses it to produce compact image bytes, immediately `Base64.decode`s them back and uploads
  them via `uploadRawBytesToStorage` (putBytes). Its `data:` string never leaves the file and
  is never stored as a URL.
- `uriToBase64Jpeg` (:14, :19) — **KEPT.** Zero callers anywhere in app or tests. Deletion was
  not permitted by the task rule (its sole callers were not the removed fallbacks — it has
  none), and it is a public helper; left untouched.
- `uriToBase64Audio` (:342 after edits) — **KEPT.** Zero callers anywhere in app or tests;
  same reasoning as above.
- Chat inline-media transport does NOT use these helpers: `wesal-plain://` / `wesal-inline://`
  payloads are produced/consumed elsewhere (decode side: `ChatRepositoryImpl.kt:1273–1290`,
  `WesalQrCodeBox.kt:222`, `StoriesScreen.kt:423`, `ChannelsViewModel.kt:349`), so removing
  the upload fallbacks does not affect inline-media playback of existing messages.
- `hasUriAlphaChannel` (:140) — not an encode-to-URL helper; legitimate callers in
  UserRepositoryImpl (:831/:929); untouched.

### WesalFrameLibrary.kt
- `processAndStore` (now :611–631): the downscale-and-embed fallback is deleted. On Storage
  failure it now `throw`s the real exception from `uploadRawBytesToStorage`
  (`storageResult.exceptionOrNull()`, :629–630) instead of returning
  `"data:image/png;base64,…"` (old :638).
- `processAndStoreRawGif` (now :633–652): same change — the ≤760 000-byte Firestore-embed
  branch and its `data:image/gif;base64,…` return (old :655) are deleted; Storage failure
  throws the real exception (:649–650).
- Error channel (existing, unchanged): both helpers are called only from `uploadNewFrame`
  (:445) and `replaceFrameImage` (:486), which are `runCatching` → `Result`; the admin caller
  `AdminVerificationScreen.kt:3622/:3631` already folds failure into the visible status
  message `"فشل الحفظ: ${it.localizedMessage}"`. So frame-upload failures now surface in the
  admin UI instead of silently embedding. Also removed the now-unused
  `import android.util.Base64` (:7) and updated the stale class KDoc (:30–31).

### Profile callers — error-surfacing check (no edits needed)
- **ProfileScreen.kt (READ-ONLY, other agent): NO silent-swallow found — no line to flag.**
  It has no direct upload calls; its view-model functions in the same file handle the
  repository `Result` with `.onFailure` → error `ProfileUiStatus` for both paths:
  `updateProfile(...)` call :145 with `onFailure` :162, and `saveImages` :211 →
  `updateProfileImages(...)` :221 with `onFailure` :228. Repository side propagates the new
  throw: `UserRepositoryImpl.updateProfile` (:748, try/catch → Result.failure) and
  `updateProfileImages` (:910, `runCatching`).
- **ProfileSetupScreen.kt: NO EDIT MADE — it does not swallow failures.** Path correction:
  the file actually lives at `authentication/ProfileSetupScreen.kt`, not
  `profile/ProfileSetupScreen.kt`. Its flow: `viewModel.completeProfile(...)` (:557) →
  `AuthViewModel.completeProfile` → `authRepository.completeUserProfile(...)`, whose
  implementation (`AuthRepositoryImpl.kt:951`, try/catch → `Result.failure`) contains the
  upload call at :1042 — the new throw becomes `Result.failure`, `AuthViewModel` maps it to
  `errorMessage` (`onFailure` branch), and ProfileSetupScreen renders `state.errorMessage`
  in a visible error surface (:533–549). Because the failure already surfaces end-to-end,
  the "only if strictly required" condition for editing it was not met.

---

## Row 2 — P1-5 upload-side (§1.4, resumable-upload session hooks): **CLOSED**

- `uploadFileToFirebaseStorage` (ImageEncode.kt, now :304–341): extended with two optional
  parameters appended after `onProgress`, existing behaviour for current callers unchanged:
  - `resumeSessionUri: android.net.Uri? = null` (:308)
  - `onSessionUri: (android.net.Uri) -> Unit = {}` (:309)
- When `resumeSessionUri != null` the task is created via the resume overload
  `storageRef.putFile(uri, metadata, resumeSessionUri)` (:318–320); otherwise the original
  `putFile(uri, metadata)` (:321).
- In the progress listener (:324–334), the first snapshot exposing a non-null
  `snap.sessionUri` invokes `onSessionUri(sessionUri)` exactly once (guarded by
  `sessionUriDelivered`, wrapped in `runCatching` so a faulty persistence callback can never
  fail the upload itself).
- `Result<String>` return contract kept; all four existing callers use named arguments and
  `.getOrThrow()` (ChannelRepositoryImpl :685, ChatRepositoryImpl :1145, StoryRepositoryImpl
  :239/:311), so they compile and behave as before — except that a Storage failure now yields
  `Result.failure` (Row 1) instead of a base64 payload.
- Outbox-side wiring (persisting the session URI in the outbox record / DataStore and passing
  it back on retry) is the other agent's half, per the task split; these hooks are the only
  upload-side change.

---

## Verification
- No Gradle in this VM (per task): string/comment-aware Python brace/paren/bracket counter
  run on both edited files — **both BALANCED** (net depth 0, never negative).
- Post-edit greps: no `data:` string is returned as an upload result from
  `uploadProfileMediaToStorageOrSmallFallback`, `uploadLibraryImageOrDataUrl`,
  `uploadFileToFirebaseStorage`, `processAndStore`, or `processAndStoreRawGif`; remaining
  `data:` returns in ImageEncode.kt are only inside the kept internal helpers
  `uriToBase64Smart` (:83/:108/:125/:137) and `uriToBase64Audio` (:342), classified above.
- Behaviour-change heads-up for other agents: callers that previously received a base64
  payload on Storage failure (notably story/chat/channel media sends via
  `uploadFileToFirebaseStorage(...).getOrThrow()`) will now receive a failure on Storage
  error — that is the intended §5.4 behaviour (fail + retry via outbox, never embed).
