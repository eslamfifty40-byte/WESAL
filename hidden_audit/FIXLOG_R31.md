# FIXLOG R31 — link-only round: TinyURL → is.gd/wesal (2026-11-29)

## Why
TinyURL's free plan cannot edit link destinations (proven in the owner's account:
no Edit on Free; Pro/Bulk only) and TinyURL now inserts a branded download-preview
interstitial in front of file targets — so WhatsApp invite previews showed TinyURL's
logo/title and downloads opened TinyURL's page first. Owner approved switching the
app's link to the new short link https://is.gd/wesal, which 301-redirects to the
WESAL-branded GitHub Pages download page (https://eslamfifty40-byte.github.io/WESAL/,
WESAL og image/title, auto-download of the latest APK). The old tinyurl link is
untouched and still serves the latest APK to existing users.

## Changed sites (branch r31-link-switch, commit a91828d; ff-merged to main)
1. WesalAndroid/app/src/main/java/com/wesal/messenger/core/util/Constants.kt:57 — APK_INVITE_URL → "https://is.gd/wesal" (used by AccountShareScreen copy-invite-link)
2. WesalAndroid/app/src/main/java/com/wesal/messenger/core/util/Constants.kt:70 — APK_DOWNLOAD_URL → "https://is.gd/wesal" (invite messages, QR/share, admin info line, in-app update fallback in MainActivity)
3. WesalAndroid/app/src/main/java/com/wesal/messenger/core/util/WesalShareUtils.kt:26 — invite-template KDoc example updated to the new link
4. WesalAndroid/app/src/main/java/com/wesal/messenger/core/util/WesalShareUtils.kt:42 — buildInviteMessage blank-fallback literal → "https://is.gd/wesal"
5. WesalAndroid/app/src/main/java/com/wesal/messenger/stories/StoriesScreen.kt:2600 — story external-share (WhatsApp) hardcoded literal → "https://is.gd/wesal"
Full-tree grep for "tinyurl" after the change: zero hits in WesalAndroid/app/.
WEB_BASE_URL and the /join referral flow untouched; nothing else changed
(3 files, 5 insertions, 5 deletions).

## CI / release
- Branch CI: run 46230637188 — SUCCESS (direct gh run view --json).
- Main CI: run 46231062956 — SUCCESS; run number 282 → versionCode 382.
- Release v1.0.0-r31: https://github.com/eslamfifty40-byte/WESAL/releases/tag/v1.0.0-r31
  Assets WESAL.apk AND WESAL-Messenger.apk, 62,204,291 bytes each (identical).
- APK sha256: 27f52432f74d09a84b6fcbe1245a763e9ae95793511faac25234a916617c9cfc
- Signing cert SHA-256: d59680f8722aae9bc3c744a5f5b4a95761e008c00205f7eaba794bd8d927dc0d — MATCH.
  (Parser validated first against the r30 release APK, whose file sha256 a7abcab0…
  reproduced the known cert exactly.)

## Live chain verification (2026-11-29 ~06:02 EET)
(a) curl -sI https://is.gd/wesal → 301 Moved Permanently, Location: https://eslamfifty40-byte.github.io/WESAL/ ✅
(b) https://github.com/eslamfifty40-byte/WESAL/releases/latest/download/WESAL.apk downloaded → sha256 27f52432… == r31 APK ✅
(c) curl -sI https://tinyurl.com/wesal-Messenger → 302, x-tinyurl-redirect-type: preview, x-tinyurl-target: https://github.com/eslamfifty40-byte/WESAL/releases/latest/download/WESAL.apk ✅ (old-link users still fetch the latest release — now r31 — the usual way)
Downloaded APK copies in /tmp deleted after verification.

## Notes
- system_config/app_update console target still needs owner console access to move to 382 (standing blocked item); until then r31 reaches users via the links/direct download.
- is.gd links are not editable after creation — acceptable: the target is our own Pages page, which always serves the latest APK, so the short link never needs editing.
