# AI Studio 9-file edit set — merge review (on r13 / ffd355f)

- **Branch:** `ai-studio-r13-merge` (from main `ffd355f`, release v1.0.0-r13)
- **Merge commit:** `4e143fb` — exactly the 9 files from `/tmp/aistudio/WesalAndroid`, nothing else staged (hidden_audit/ and preview_royal_frame_1536.png left untracked, as usual).
- **Method:** every hunk of `git diff` read against AI Studio's claimed change list; r13 invariants grepped; interface implementations enumerated.

## Per-file verdicts

### 1. data/repository/FirestoreRest.kt — ✅ matches claim, purely additive
- `Float` → `doubleValue` in the value encoder.
- New `setDocument` (PATCH, `updateMask.fieldPaths` when merging), `deleteDocument`, `listDocumentIds` (pageSize coerced 1..300, blank/error → empty list), `commitBatchDeletes` (single `:commit` with delete writes). All built on the existing `open`/`post`/`docFields`/`docName`/`idToken` helpers. No existing function modified.

### 2. domain/repository/WesalRepositories.kt — ✅ matches claim
- Single line: `suspend fun refreshSubscriptionRequests(): List<SubscriptionRequest>` added to `UserRepository` next to `observeSubscriptionRequests()`.

### 3. data/repository/UserRepositoryImpl.kt — ✅ matches claim (one justified micro-deviation)
- New private helpers `setDocWithRestFallback` / `deleteDocWithRestFallback`: SDK write with an 8s timeout; on failure, **PERMISSION_DENIED is rethrown immediately** (no silent REST retry against a rules denial — honest error surfacing preserved); otherwise the REST verb runs; if REST also fails, the original SDK error is rethrown.
- `submitSubscriptionRequest`: payload map byte-identical, write routed through `setDocWithRestFallback(merge = false)`.
- `refreshSubscriptionRequests()` implemented: admin-gated (`hasAnyAccess()` or super admin), `Source.SERVER` read with an 8s timeout, falls back to a default-source read, returns newest-first.
- Soft delete and the permanent-delete tombstone now write via the fallback helper; audit-log delete reads matches with `Source.SERVER` (6s timeout, cache/default fallback) and batch-deletes with a REST `commitBatchDeletes` fallback; clear-log loop likewise falls back to `listDocumentIds` + REST batch deletes when the SDK read times out.
- **Micro-deviation (justified):** the permanent tombstone's `"lastSeen"` changed from `FieldValue.serverTimestamp()` to epoch millis `now` — the REST encoder cannot represent `FieldValue`; `lastSeen` is consumed as `Long` millis everywhere (e.g. presence filter `maxOf(lastHeartbeatAt, lastSeen)`), so semantics are preserved.
- `reviewSubscriptionRequest` / `SubscriptionGrantLogic` flow **untouched** (zero mentions in the diff).
- Note: when both SDK and REST fail and the SDK attempt timed out (null error), the helper throws a generic `error("Firestore write failed (HTTP …)")` — an internal exception only; UI surfaces still map errors through `ErrorCopy.friendly()`, so no raw text reaches a screen.

### 4. admin/AdminVerificationScreen.kt — ✅ matches claim exactly
- `AdminUserFilter.matches`: `isDeleted = deletedAt > 0 || deletedPermanent`; ALL / ONLINE / OFFLINE / VERIFIED / HIDDEN now exclude deleted; DELETED = `isDeleted` (previously only `deletedAt > 0`, so permanently-deleted tombstones now appear there too — consistent with the claim). BANNED and NEW_* filters unchanged, exactly as the claim's scope listed.
- Refresh: the screen's `subscriptionRequests` flow now combines the live `observeSubscriptionRequests()` with a `_refreshedSubscriptionRequests` state filled by `refreshSubscriptionRequests()` inside the existing `refreshAll()`; merge is by `requestId` (live wins on conflict, refreshed fills gaps), sorted newest-first.

### 5. calls/WebRtcCallManager.kt — ✅ matches claim, additions only (+8 lines)
- Audio focus request + `MODE_IN_COMMUNICATION` + mic unmute inserted immediately after `peerConnection` creation, **before** the local audio source/track block — uses the existing `requestCallAudioFocus(...)`.
- `setAudioRoute(_audioRoute.value)` re-pinned (main-thread, guarded by `peerConnection != null`) on ICE CONNECTED and on PeerConnectionState CONNECTED — uses the existing route machinery.
- Nothing else in the call flow touched; the ring-ack service, ringback and serialized camera switching live in other files, which are not in this set (verified: not among the 9).

### 6. presentation/components/WesalComponents.kt — ✅ framed invariant holds (minor scope note)
- The `when` in `WesalAvatar` checks `activeFrame != null` **first** and renders the `FrameGlowDisc` disc there; that branch and all `FramedCutoutLayout` geometry are **byte-untouched**.
- The changed branch (`effectiveCutout || neonPreset != NONE`) can only render when `activeFrame == null` (`effectiveCutout` is itself defined as `detectedCutout && activeFrame == null`), so the framed rendering cannot be affected.
- Change: an opaque `palette.surface` underlay added beneath the radial backdrop, gradient mid stop 0.22 → 0.24, and the final stop is now fully opaque `palette.surface` (was 0.04 alpha for cutouts / surface @ 0.96 otherwise).
- **Scope note:** besides unframed cutouts, this branch also covers unframed avatars with a neon nameplate preset (no cutout); for those the backdrop edge goes from 96% to 100% opaque surface — visually negligible, and still strictly unframed-only.

### 7. contacts/PhoneContactsHelper.kt — ✅ matches claim
- `cleanPhone` is now `PhoneUtils.normalizeAsciiDigits(phone).trim()` before saving (previously normalization happened only inside the post-insert verification comparison).
- The insert+verify block was refactored into `insertIntoAccount(accountType, accountName)` with identical ops (raw contact, structured name with GIVEN_NAME, mobile phone) and identical landed-verification (query by raw-contact id, digit comparison with last-9 suffix rule). It runs first with the null account (the previous behaviour); if that doesn't land, it discovers any writable account from RawContacts and retries there; only total failure raises «تعذر حفظ جهة الاتصال على الجهاز». (Two explanatory comments from the old block were dropped in the refactor — cosmetic only.)

### 8. contacts/NewChatContactsScreen.kt — ✅ matches claim
- `pendingAddContact` state: tapping add-contact without WRITE_CONTACTS sets it before launching the permission request; a `LaunchedEffect` opens the add/edit dialog as soon as the permission is granted.
- Phone field in the dialog: `KeyboardType.Phone` keyboard options + `"+20 10..."` format placeholder.

### 9. chat/ChatDetailScreen.kt — ✅ matches claim (one compile fix required, below)
- The entire visible `WesalDiag`/`NetProbe` diagnostic block (status strip + red raw-message strip + the 6s probe `LaunchedEffect`) is deleted; no references remain in the file. This also removes a surface that displayed raw diagnostic text, reinforcing the r13 ErrorCopy invariant.
- 1:1 header: the peer name is now wrapped, when the peer has a nameplate colour preset, in a gradient nameplate plate (edge/mid/center hexes + border accent, white text) built on the existing `WesalNameplateColorPreset`; the CRIMSON plate is suppressed for non-protected-admin peers. All previous badge/neon/icon arguments to `WesalNameWithBadge` are preserved verbatim. (Implementation is a full plate, more elaborate than the one-line claim "header shows nameplate color", but within it.)
- «يكتب الآن»: the subtitle now uses `wesalNeonTextStyle` with the peer's neon (or verification-glow) colour while typing.
- Send path, message-request birth states and queued-send logic untouched.

## r13 invariant checks
- **Interface implementations:** `UserRepositoryImpl` is the ONLY implementation of `UserRepository` in the codebase (no fakes/mocks/stubs in `src/test` or elsewhere) and it implements `refreshSubscriptionRequests()` — no missing-implementation fix was needed.
- **ErrorCopy:** no `.message`/`localizedMessage` extraction introduced in any of the 9 files; one raw-text display surface (diag strip) was removed.
- **SubscriptionGrantLogic:** untouched.
- **Constants / package / Firebase config:** untouched (not in the set; `git diff` on Constants.kt is empty).
- **Rules files:** `firestore.rules` / `storage.rules` not in the set and unchanged.
- **Secrets:** diff grepped — no keys/tokens/passwords added.
- All APIs referenced by the new code (`WesalNameplateColorPreset.fromKey`, preset hex fields, `Constants.isProtectedAdminNumericId`, `wesalNeonTextStyle`, `requestCallAudioFocus`, `setAudioRoute`) verified to exist in r13.

## Fixes I had to make
1. **ChatDetailScreen.kt (compile):** AI Studio called `wesalNeonTextStyle(..., intensity = ..., baseColor = ...)` — parameter names that don't exist in r13. The real signature is `(baseStyle, neonColorKey, glowIntensity, fallbackColor)`. Fixed the call to `glowIntensity = maxOf(...)`, `fallbackColor = palette.emerald` (commit `578d1e7`). This was the only defect; AI Studio's environment has no compiler, so it is exactly the class of error this review exists to catch.

## CI
- Run 46052671172 (commit 4e143fb): **FAILURE** — the `wesalNeonTextStyle` parameter-name errors above (verified via `gh run view --json` + `--log-failed`).
- Run 46052923303 (commit 578d1e7, after fix 1): **SUCCESS** — status completed, conclusion success, job "Unit Tests & Debug APK" success with 0 failed steps (verified by direct `gh run view --json`, twice). Unit tests + debug APK green. Total fix iterations used: 1 of 3.

## Bottom line
The branch `ai-studio-r13-merge` (head `578d1e7`) is green and ready for the parent's merge/publish decision. NOT merged to main; no release published.
