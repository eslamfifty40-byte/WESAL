# Fix review — keyboard covers the message composer

- **Bug (owner-confirmed 2026-11-28):** in chat, the on-screen keyboard COVERS the
  message composer — the input box renders but stays hidden behind the keyboard
  instead of being pushed up. Owner's own classification via the options tap:
  «المربع بيظهر بس الكيبورد مغطياه» (the box appears, the keyboard covers it).
- **Branch:** `fix-keyboard-covers-composer` from main `52ca7da` · **Commit:** `2e95d7b`
- **CI:** run **46096858183** ("WESAL Android Build & Test") — **completed / success**,
  verified by direct `gh run view 46096858183 --json status,conclusion`.
- **Status:** NOT merged, NOT published. Ships inside the next single update after
  the owner's r16 device test; the owner's device test is the verdict on this fix too.

## Root cause

The app is edge-to-edge, so the manifest's resize path is dead and only Compose
IME insets can lift a bottom-pinned composer:

1. `WesalAndroid/app/src/main/AndroidManifest.xml:88` — MainActivity declares
   `android:windowSoftInputMode="adjustResize"`.
2. `WesalAndroid/app/src/main/java/com/wesal/messenger/MainActivity.kt:54` —
   `enableEdgeToEdge()` is called, and `app/build.gradle.kts` sets `targetSdk = 35`.
   On Android 15+ an edge-to-edge window is **not** resized for the IME, so
   `adjustResize` never moves Compose content. The only mechanism that can lift a
   bottom-pinned composer is the IME window inset, applied where the composer is
   laid out. (This is also the project's own device-learned note at
   `AssistantChatScreen.kt:486-497`, written after the round-10 fix.)
3. `ChatDetailScreen.kt` (pre-fix) broke that in layout: the Scaffold (old line 454)
   had **no `bottomBar`**, and the whole composer cluster (read-only banner /
   edit-reply banner / quick-replies bar / recording bar / composer row / emoji
   panel) was the last child of the **content** Column (old lines 1036–1333),
   inside a content Box whose only IME handling was a lone `.imePadding()` at old
   line 722 — present since the original import (`d25f3d2`, git blame) and
   device-proven insufficient: on the owner's device the composer stayed pinned
   behind the keyboard. The app's one device-proven working arrangement is the
   assistant's (round 10): the input bar lives in the Scaffold **bottomBar** slot
   with the IME inset applied to the bar, where Scaffold re-measures the bar and
   shrinks the content above it.

Sibling forms of the same defect class (bottom-pinned text field, IME inset never
applied at its slot):

- `ChannelDetailScreen.kt` — the post composer IS in the bottomBar, but the bar's
  root Column applied **only `navigationBarsPadding()`** (old line 268). The IME
  inset was never applied, so the keyboard covers the channel composer the same way.
- `StoriesScreen.kt` — the story-create bar (Surface aligned `BottomCenter`, old
  line ~746, holding the caption field) and the story-viewer reply column (old
  line ~1120) are bottom-anchored with **no IME inset handling at all**.
- `ChatDetailScreen.kt` `MediaDraftPreviewScreen` — the caption bar is a
  bottom-anchored Surface inside a root Box padded with `systemBarsPadding()`
  only (old line 1935); systemBars excludes the IME, so the keyboard covers the
  caption field.

## What changed (3 files, commit 2e95d7b)

### `chat/ChatDetailScreen.kt`
- The composer cluster (298 lines) moved **byte-identical** (verified by diffing
  the extracted block against `git show HEAD:`) from the content Column into the
  Scaffold's `bottomBar` slot, wrapped in a `Column` with
  `.background(palette.background)` +
  `.windowInsetsPadding(WindowInsets.navigationBars.union(WindowInsets.ime))`.
  `WindowInsets.union` is per-side **max** (foundation-layout 1.7.5, verified from
  the published sources): keyboard closed → the union resolves to the navigation
  inset, so the bar rests exactly where the composer rested before; keyboard
  open → it resolves to the IME height and the bar rides directly on top of the
  keyboard while Scaffold shrinks the message list above it. All cluster state
  and lambdas are in the same composable scope — nothing else about the cluster
  changed.
- Content Box: removed the now-redundant `.imePadding()`. With the composer in
  the bottomBar, Scaffold's content bottom padding already includes the lifted
  bar; keeping the content-level imePadding would double-lift and leave a
  keyboard-height gap under the last message.
- `MediaDraftPreviewScreen` caption Surface: added `.imePadding()` (0 when the
  keyboard is closed → layout unchanged).

### `channels/ChannelDetailScreen.kt`
- BottomBar root Column: `Modifier.navigationBarsPadding()` →
  `Modifier.windowInsetsPadding(WindowInsets.navigationBars.union(WindowInsets.ime))`
  (same union semantics: closed-state layout identical, open-state rides above
  the keyboard).

### `stories/StoriesScreen.kt`
- Story-create bottom Surface: added `.imePadding()`.
- Story-viewer bottom Column: added `.imePadding()` ahead of its existing
  `.padding(24.dp)`, preserving the 24.dp breathing room above the keyboard.

No import changes were needed (all three files already wildcard-import
`androidx.compose.foundation.layout.*`). No behavior changes beyond making the
focused field/composer visible above the keyboard; with the keyboard closed
every touched layout is pixel-identical to before.

## Other text-entry surfaces checked

| Surface | Pattern found | Verdict |
|---|---|---|
| `aiassistant/AssistantChatScreen` | Composer in Scaffold `bottomBar` + `.imePadding()` (round 10) | Correct — the reference pattern. Untouched. |
| `authentication/VerifyPhoneScreen`, `PhoneLoginScreen`, `ProfileSetupScreen`; `profile/ProfileScreen` | Scrollable form Column with `.padding(padding).imePadding().verticalScroll(...)` | Focused field is scrolled into view (BringIntoView); not bottom-pinned → not this defect. Untouched. |
| Channel comments (`ChannelDetailScreen` `ModalBottomSheet`) | Input row inside a Compose **Dialog** window, which applies its own soft-input resize — a different window from the edge-to-edge activity | Not the same pattern. Untouched. |
| Dialog fields: chat report reason, group create/edit (`GroupsScreen`), story promote (`StoriesScreen`), channel edit dialogs | `AlertDialog` windows, fields not bottom-pinned in the activity window | Not the same pattern. Untouched. |
| Group chats | Render through `ChatDetailScreen` | Covered by the main fix. |
| `ChatsListScreen` / `NewChatContactsScreen` search fields | Top-anchored; the keyboard never covers them | Not the defect. Untouched. |
| `media/CameraHubScreen` | No text fields | N/A. |
| `presentation/HomeScreen` | No composer (bottom slot is the navigation bar) | N/A. |

## Invariants

The commit touches exactly 3 files (`git show --stat 2e95d7b`): the three screen
files above. Zero diff on Constants, google-services.json, build.gradle.kts,
firestore.rules, storage.rules, ErrorCopy texts, frame-geometry code, the r14
quota gates, the Stage 1 failover classes, and SubscriptionGrantLogic.
AndroidManifest.xml was diagnosis-only (not modified). The pre-existing
uncommitted supabase working-tree changes, `hidden_audit/`, and
`preview_royal_frame_1536.png` were left unstaged; the `referral-invitee-gift`
branch was not touched.
