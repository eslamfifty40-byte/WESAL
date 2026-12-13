# FIXLOG R4-E — Media saving closures (حفظ الصور والوسائط)

- **Date:** 2026-11-27 · **Base:** HEAD `751ebfe` + round-4 A/B/C working-tree changes (untouched).
- **Source of requirements:** `ROUND4_SPEC_GAPS.md` §2 (media-saving deep-dive), items P0-1…P0-5 + §2.4.7 audio nits.
- **Verification:** static only (no Gradle/Android SDK in this VM) — full-diff review of every hunk + brace/paren/bracket balance = 0 on all edited Kotlin files. CI compile is the next gate.

## 1) Unified byte-exact saver — `presentation/components/WesalQrCodeBox.kt`

- New `WesalMediaKind { IMAGE, VIDEO, AUDIO, DOCUMENT }` (:159) and
  `saveMediaToGallery(context, source, kind, fileName?, fileNamePrefix)` (:443).
  Copies the **original bytes** — no decode/re-encode — so GIF/WebP stay animated
  and JPEGs are not re-compressed (closes report §2.3.5).
- Routing (destinations identical to the previously working savers):
  IMAGE → `MediaStore.Images`, `Pictures/WESAL`; VIDEO → `MediaStore.Video`,
  `Movies/WESAL`; AUDIO → `MediaStore.Audio`, `Music/WESAL`; DOCUMENT →
  `MediaStore.Downloads`, `Download/WESAL`. API ≥ Q inserts use
  `RELATIVE_PATH` + `IS_PENDING=1` → stream copy → `IS_PENDING=0`, and the
  pending row is deleted if the copy throws. API ≤ 28 writes the public
  directory directly + `MediaScannerConnection` scan (permission-checked, see §4).
- Source resolution (`resolveSaveSource` / `resolveStringSaveSource`):
  `File`, `Uri` (file:// or resolver-backed), and Strings: `http(s)://`
  (Coil disk-cache first — raw-URL key and MD5 key candidates via
  `imageLoader.diskCache.openSnapshot`, temp copy taken while the snapshot is
  open; silent fallback to a streamed download, connect 15 s / read 120 s —
  the old 12 s read cap is gone), `content://`, `file://`, plain paths,
  `data:` (declared MIME captured), and `wesal-plain://` (raw Base64 NO_WRAP
  decode — the same payload `ChatRepositoryImpl.decryptMediaToCache` accepts).
- True MIME is sniffed from magic bytes (JPEG/PNG/GIF/WebP/WAV/ftyp-MP4-M4A-QT/
  MP3/OggS/PDF), falling back to the declared `data:` MIME, then the file
  extension, then a per-kind default. Display names keep the caller's name;
  a missing extension is appended, and an extension that disagrees with the
  sniffed bytes **within the same media family** is corrected (WebP named
  `.jpg` → `.webp`, m4a named `.mp3` → `.m4a`).
- `saveImageUrlToGallery` (:481) is now a thin delegate to
  `saveMediaToGallery(kind = IMAGE)` with its original signature/prefix —
  the existing working call sites (ProfileScreen avatar/cover,
  UserProfileDetailScreen cover, ChannelDetailScreen avatar/post) keep the
  exact same destination and naming, upgraded to byte-exact.
- New `rememberSavePermissionGate()` (:500): on API ≥ 29 or with the legacy
  permission granted it runs the save immediately; on API ≤ 28 without the
  grant it launches the permission request and toasts "grant, then tap save
  again" — a save is never faked.

## 2) Chat photo viewer — the headline break (P0-1)

- `media/MediaViewerScreens.kt`: `FullscreenImageViewer` (:42) gains
  `canSave: Boolean = true` (:45) and its save source now accepts
  `File` / `String` / `Uri` (previously String/Uri only, so the decrypted
  `File` that `ChatDetailScreen` passes made `saveableString` null and the
  button never rendered). The button saves via `saveMediaToGallery(IMAGE,
  prefix "WESAL_IMG")` behind the permission gate, with the same honest
  success/failure toasts as before.
- `chat/ChatDetailScreen.kt:298`: passes
  `canSave = !(viewOnce && sender != me)` — others' view-once stays
  non-saveable; own view-once and all normal photos are saveable.
- Other viewer callers (ChannelDetailScreen:980, UserProfileDetailScreen:365)
  pass URL strings and keep their working save button via the default
  `canSave = true`, now byte-exact through the shared saver.

## 3) Chat video + document saving (P0-3)

- Video viewer (`ChatDetailScreen.kt:303-…`): new download button beside the
  close button (with saving spinner), gated by the same view-once rule
  (`canSaveVideo`, :304) and the permission gate; saves the already-decrypted
  `File` via `saveMediaToGallery(VIDEO)` → Movies/WESAL, honest toasts.
- Documents: new `ChatDetailViewModel.saveDocumentToDownloads` (:866) —
  resolves/decrypts via the existing `resolveMediaFile`, then
  `saveMediaToGallery(DOCUMENT, fileName = sanitized mediaFileName)` →
  Downloads/WESAL, outcome reported through the existing `_toastMessage`.
  Wired in two places: the document row's previously decorative download
  icon is now a real `IconButton` (MessageBubble DOCUMENT branch; bubble
  gains `onSaveDocument` param, wired at `ChatDetailScreen.kt:761`), and a
  "Save to Phone" entry in the long-press action sheet for
  `DOCUMENT && !isViewOnce` (:1494). The audio action-sheet entry is also
  wrapped in the permission gate (bubble `onSaveAudio` likewise).

## 4) API 26–28 saves (P0-4)

- `AndroidManifest.xml:41-43`: `WRITE_EXTERNAL_STORAGE` with
  `maxSdkVersion="28"` added (minSdk is 26). On those versions the saver's
  legacy branch checks the grant first and throws
  `StoragePermissionRequiredException` (honest Arabic failure) when missing;
  every UI save entry point goes through `rememberSavePermissionGate()`
  which requests it at save time.

## 5) Own-story save + camera → gallery (P0-5)

- `stories/StoriesScreen.kt` — the ONLY edit in this file, per instructions:
  in the fullscreen viewer's owner-only top bar, a Download `IconButton`
  (:981) shown when `story.type != TEXT && mediaUrl.isNotBlank()`, saving
  `story.mediaUrl` via `saveMediaToGallery` with the kind mapped from the
  story type (IMAGE/VIDEO/AUDIO), behind the permission gate, with honest
  toasts. Supporting additions: `storySaveScope` + `savePermissionGate`
  declarations next to `LocalContext` at the composable top, and 4 imports
  (Toast, WesalMediaKind, rememberSavePermissionGate, saveMediaToGallery).
  The non-owner prohibition (comment at the same block) is untouched.
- `media/CameraCaptureScreen.kt`: the confirm (send) FAB now also copies the
  confirmed capture to the gallery via `saveMediaToGallery`
  (photo → Pictures/WESAL, video → Movies/WESAL), fire-and-forget alongside
  the send, success/failure toasted honestly. Retakes (unconfirmed captures)
  are not saved.

## 6) Audio-save nits (§2.4.7)

- `ChatDetailViewModel.saveAudioToDownloads` (:795): MediaStore.Audio insert
  now sets `IS_PENDING=1` and clears it after the copy (pending row deleted
  on failure); the fallback filename extension is derived from the real MIME
  (voice → `audio/mp4`/`.m4a` by default instead of the old blanket `.mp3`),
  and the MIME default itself follows the message type the same way.
  Destination unchanged: `Music/WESAL`.

## Files changed

| File | Change |
|---|---|
| `presentation/components/WesalQrCodeBox.kt` | Unified saver + kind enum + permission gate; `saveImageUrlToGallery` delegates |
| `media/MediaViewerScreens.kt` | Viewer accepts File sources + `canSave`; saves via shared saver |
| `chat/ChatDetailScreen.kt` | `canSave` wiring, video save button, `onSaveDocument` (bubble + action sheet), permission gate |
| `chat/ChatDetailViewModel.kt` | `saveDocumentToDownloads` (new); audio nits (IS_PENDING, MIME-derived extension) |
| `stories/StoriesScreen.kt` | Owner-only story save button (single hook, see §5) |
| `media/CameraCaptureScreen.kt` | Confirmed captures copied to gallery |
| `app/src/main/AndroidManifest.xml` | `WRITE_EXTERNAL_STORAGE` maxSdkVersion 28 |

Not touched (per boundaries): avatar files, auth files, `firestore.rules`,
functions, and no test files.

## Could not fully close / honest residuals

1. **`wesal-inline://` bare strings** are E2EE ciphertext whose decryption
   needs the owning `WesalMessage` (wrapped keys, sender, chatId) — a bare
   string cannot be decrypted by the saver. It therefore fails with an
   explicit Arabic message ("open it from the chat first") instead of
   writing ciphertext and claiming success. Every real save path for such
   media (chat photo/video/document) already resolves through
   `decryptMediaToCache` and passes a decrypted `File`, so this only
   affects a hypothetical raw-string caller, of which none exists.
   (`wesal-plain://` IS fully supported — raw decode, same as the chat layer.)
2. **Coil cache reuse is best-effort**: the snapshot lookup tries the raw URL
   and its MD5 as disk-cache keys inside `runCatching`; on any miss the saver
   falls back to a direct streamed download. Whether Coil 2.x's on-disk
   keying matches one of the candidates could not be verified without a
   device/build — worst case behaviour equals the old saver's (fresh
   download), never worse.
3. **No local compile** was possible (no Android SDK/Gradle in this VM);
   verification was full-diff review + delimiter balance on all edited
   files. The CI build remains the compile gate.
