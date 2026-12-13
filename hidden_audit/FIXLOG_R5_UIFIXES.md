# FIXLOG — Round 5 UI Fixes (FIX 1 name icon everywhere · FIX 2 cover/avatar layout · FIX 3 screenshot protection)

Scope guard: only the three fixes below were touched. The round-5 Supabase phone rewire, listener notifications/tones, and the 49 animated frames were not modified. No commit/push (parent reviews). No Android SDK in this VM — correctness is static: every edited file passed a template-aware brace-balance check, all model constructions were verified named-arg, and all new Firestore keys were checked against `WesalAndroid/firestore.rules` (all create rules gate only on identity fields — senderId/authorUid/ownerUid/uid — never on field sets, so the new snapshot keys are rules-safe; the `privacySettings` write still touches only the top-level `privacySettings` key).

---

## FIX 1 — Name icon beside EVERY name

### Audit findings
- The shared name composable `WesalNameWithBadge` (presentation/components/WesalComponents.kt) rendered name + neon style + verified badge, but **not** the user's nameplate icon. The icon (`iconId`/`iconUrl` on the user doc, resolved via `WesalFrameLibrary.resolveIconUrl`) previously appeared only as an overlay on `WesalAvatar`.
- Several row models carried no appearance fields at all: `WesalMessage` (group sender names were a plain `Text`), `ContactRequest`, `StoryItem`, `StoryViewer`, `ChannelPost`, `ChannelComment`, `ProfileVisitor`. Their name sites either passed no neon/icon or rendered plain text.
- Surfaces that already had the data at hand but never passed it to the name: conversation header, requests dialog (avatar had no icon either), channel moderators, admin lists, contacts request rows, story viewer header/rows/viewers, group pickers/member rows, profile visitors, account share card, invite landing, settings account card, call-history user picker.

### How it is met — shared level first
- **`WesalNameWithBadge` gained an optional `iconUrl: String = ""` parameter.** When non-blank it renders the resolved icon image (cached Coil request via `wesalImageModel`/`wesalImageCacheKey`, `ContentScale.Fit`, size = badgeSize + 3.dp) immediately after the name text and before the verified badge — the same loading treatment as the avatar-corner icon, deliberately without the pulse animation (dense lists). Every surface below now passes the **same resolved URL its avatar already shows**, so name icon and avatar icon can never diverge.
- **`WesalRoyalNameplateBanner` gained a passthrough `iconUrl`** forwarded to its internal `WesalNameWithBadge` (covers both profile pages).

### Model + Firestore extensions (snapshot at write, read at mapping — the established pattern)
| Model | New fields | Written at | Read at |
|---|---|---|---|
| `WesalMessage` | senderIconId/Url, senderVerified, senderVerificationType, senderNeonColor/Enabled/GlowIntensity | the 3 user send sites in ChatRepositoryImpl (text :1338, media :1554, location :1750) from `me` | `mapAndDecryptMessage` |
| `ContactRequest` | sender+receiver VerificationType/IconId/IconUrl/NeonColor/Enabled/GlowIntensity | `sendContactRequest()` model + Firestore map | `toContactRequest()` + live enrichment in `observeContactRequests()` (fields refreshed from the peer's live user doc, like name/avatar already were) |
| `StoryItem` | ownerVerificationType/IconId/IconUrl/NeonColor/Enabled/GlowIntensity | all 3 publish paths (text/media/audio) from the publisher's user snap | `observeActiveStories()` mapping |
| `StoryViewer` | isVerified, verificationType, iconId/Url, neonColor/Enabled/GlowIntensity | `markStoryViewed()` viewer doc from the viewer's user snap | `observeStoryViewers()` mapping |
| `ChannelPost` / `ChannelComment` | authorIconId/Url, authorVerificationType, authorNeonColor/Enabled/GlowIntensity | post + comment write sites from `me` | `mapPost`/`mapComment` |
| `ProfileVisitor` | visitorIconId/Url, visitorNeonColor/Enabled/GlowIntensity | profile-visit stamp from `me` | `observeProfileVisitors()` mapping |

Story publish snapshots mirror `toWesalUser`'s legacy fallback (absent `neonEnabled` boolean ⇒ colour present means on).

### Surfaces wired (name `iconUrl`, plus avatar icon where the row lacked it)
- **Chats list** `ChatRowItem` — verified existing avatar icon; name now gets `chat.peerIconUrl` under the identical condition (1:1, non-official). Chat context-menu dialog title — same.
- **Requests dialog** (ChatsListScreen) — message-request rows: avatar now carries frame/icon/neon and the name carries neon + icon; contact-request rows: avatar + name wired from the new `ContactRequest` sender fields.
- **Conversation header** (ChatDetailScreen) — name gets the peer's resolved icon (live `peerUser` first, `chat.peerIconUrl` fallback), same 1:1/non-official condition as the header avatar.
- **Group chat sender names** — the plain `Text(message.senderName)` bubble label is now a `WesalNameWithBadge` fed by the message's sender snapshot (icon + neon + verified badge, 13.dp badge). Pre-snapshot messages have empty fields and render as the same plain turquoise name as before.
- **Groups** (GroupsScreen) — member list row + both member pickers + add-member search rows (full `WesalUser` in scope).
- **Contacts** (NewChatContactsScreen) — contact rows (both variants), broadcast picker row, incoming request rows (sender fields; avatar also wired), outgoing request rows (receiver fields; avatar also wired).
- **Stories** (StoriesScreen) — story viewer header (avatar + name), story row cards (avatar + name; suppressed for the "حالتي/My Story" label row, which is not a name), story viewers list (plain `Text` replaced by the badge composable; avatar wired), audience picker (plain `Text` replaced; avatar already had the icon), promote picker.
- **Channels** (ChannelDetailScreen) — moderators list, post author headers, comment author rows (from the new snapshots).
- **Admin** — AdminVerificationScreen: all 8 user rows (users list, inspect lists, activity/device lists, official-account row, customization preview); AdminVerify account lookup (fields read straight from the found user doc).
- **Profile/account** — ProfileScreen banner + profile-visitors sheet (avatar + name), UserProfileDetailScreen banner, Settings account card name, Settings verification-request live preview, AccountShareScreen share card, InviteLandingScreen inviter (avatar also gained frame/cutout/icon/neon), CallHistoryScreen user picker.

### Left out, with reasons
- **CallActivity / IncomingCallActivity names and CallHistoryScreen record rows**: these render from intent extras / the `CallRecord` model (name + verified only — no icon fields exist in the call signalling payload). Wiring them means extending the call invite payload (FCM/intent) in the app's most fragile area; the task's enumerated surfaces do not include calls. The one call surface with a full `WesalUser` at hand (history screen's user picker) **was** wired.
- **Channel titles** (ChannelsScreen rows, ChannelDetailScreen header/info, admin channel rows): a channel's name is not a user name; channels have no nameplate icon. Their verified badges already render.
- **Room-cached messages**: `CachedMessageEntity` stores a subset of message fields, so messages painted from the local cache show the sender name without icon until the remote snapshot for the chat replaces them (seconds). Extending the entity needs a Room migration — deliberately not bundled into this UI fix.
- **Hidden-chat privacy**: untouched — no notification code was modified; the listener service still suppresses hidden chats entirely, and nothing in FIX 1 reads hidden-chat state.

### Observation for the parent (pre-existing, not caused by this fix)
`firestore.rules` contains **no match for the `profile_visitors` subcollection** (only `sessions` and `private` are matched under `/users/{userId}`), so visitor reads/writes are deny-by-default in the rules file as it stands. The FIX 1 visitor fields ride the existing write payload unchanged in shape; if the parent adds the missing rule during the final review, the icon fields are already in place.

---

## FIX 2 — Cover/avatar layout (ProfileScreen, UserProfileDetailScreen, Settings card)

### Audit findings
- ProfileScreen + UserProfileDetailScreen: cover rendered with `ContentScale.Crop` in a 16:9 band (hard crop cutting the design), and the framed avatar (118.dp nominal, ~163.dp framed footprint) was positioned by a 160.dp spacer inside an overlapping `Box` — i.e. it sat **on** the cover's bottom edge.
- Settings account card: cover already satisfied (a) since round 4 (Fit over blurred backdrop), but the avatar column still had `.offset(y = (-30).dp)` pulling it 30.dp **over** the cover.
- (c) Verified, no change needed: `WesalAvatar` draws the opaque `FrameGlowDisc` (all gradient stops alpha 0xFF, frame-coloured) behind the photo inside the aperture on every surface — the cover can never show through the frame on the profile or anywhere else. Pop-out + glow behaviour from rounds 3–4 untouched.

### Changes
- **ProfileScreen.kt** — header restructured from `Box(overlap) { Column { cover; Spacer(160) }; avatar }` to a plain `Column { cover; Spacer(20.dp); avatar }`:
  - (a) cover now draws three layers — blurred + 1.15×-scaled Crop backdrop of the same image, a subtle 0.35 scrim, and the **full cover with `ContentScale.Fit`** on top (same treatment as the Settings card). Cover action buttons (add/download/delete), the empty-cover placeholder, and the tap-to-change behaviour are preserved verbatim.
  - (b) the framed avatar block sits fully below the cover with a clear 20.dp gap strip; the head pop-out renders upward into that strip. Avatar tap (source sheet) and edit badge preserved.
- **UserProfileDetailScreen.kt** — identical restructure (same header, same owner complaint; recorded here as an in-scope extension of "profile pages"). Its `showCover`/`showAvatar` privacy gates, save-cover button, and tap-cover-to-fullscreen are preserved (fullscreen tap now sits on the Fit foreground).
- **SettingsScreen.kt** — removed `.offset(y = (-30).dp)` from the account-card avatar column; replaced with `padding(top = 14.dp)` as the clear gap strip (the offset reserved no layout space, so the card now settles naturally). Cover strip unchanged (already Fit-over-blur).

---

## FIX 3 — Screenshot/screen-recording protection (FLAG_SECURE) with privacy toggle

### Audit findings
- Already protected before this fix: ChatDetailScreen (unconditionally — no toggle existed), the unlocked hidden-chats list, the story viewer (non-owners), CallActivity/IncomingCallActivity.
- Missing: the user toggle itself, and **ChannelDetailScreen had no FLAG_SECURE at all**.

### Design (documented choice)
`ScreenshotProtectionPolicy.shouldSecureChat(toggleEnabled, isHiddenChat, viewOnceViewerOpen) = toggleEnabled || isHiddenChat || viewOnceViewerOpen` (new pure object in core/util, following the FrameAnimationPolicy pattern):
- The toggle governs ordinary chats (1:1, group, channel).
- **Hidden chats and view-once media stay protected even with the toggle OFF** — hiding a chat and view-once are themselves privacy acts; letting a general toggle expose them would defeat their purpose.
- While the current-user doc hasn't loaded, the setting counts as ON (the `PrivacySettings` default), so there is no unprotected flash at chat entry.

### Changes
- **Model/storage**: `PrivacySettings.screenshotProtectionEnabled: Boolean = true`; read in `toWesalUser()` (absent key ⇒ ON, matching pre-field docs) and written in `updatePrivacySettings()` inside the existing `privacySettings` map — no rules impact (top-level diff key unchanged).
- **Toggle UI**: Settings → Privacy dialog gains the switch row **«حماية المحادثات من تصوير الشاشة»** (EN: "Protect chats from screenshots"), bound to `ps.screenshotProtectionEnabled` and saved through the existing `updatePrivacy()` flow. Default ON.
- **ChatDetailScreen**: the old unconditional `DisposableEffect` was replaced by a single reactive effect keyed on the policy result — it adds the flag only when the policy says secure, clears it on dispose or when the decision flips (toggle flipped mid-chat, view-once viewer opened/closed). Inputs: `ChatDetailViewModel.currentUser` (new flow over `observeCurrentUser()`) and `isCurrentChatHidden` (new flow over `prefs.settingsFlow.hiddenChatIds`). The view-once fullscreen image/video viewers are states of this same destination, so the same window flag covers them; `viewOnceViewerOpen` is derived from their source messages' `isViewOnce`. A `SideEffect` re-asserts the flag after recompositions, closing a real race: arriving from the unlocked hidden-chats list, the list's own dispose-clear can land after this screen's add — the back-stack recomposition re-adds it.
- **ChannelDetailScreen**: new policy-driven effect (toggle only; channels have no hidden/view-once variants) fed by a new `ChannelsViewModel.currentUser` flow. Flag removed on dispose.
- **Not protected** (by design): profile, settings, chats list, contacts, stories list — the flag exists only while a chat destination is composed, and every chat effect clears it on dispose. The pre-existing protections (hidden list, story viewer, calls) are unchanged.

### Tests
- New `ScreenshotProtectionPolicyTest` (5 cases): toggle ON secures an ordinary chat; toggle OFF leaves it unprotected; toggle OFF + hidden chat stays protected; toggle OFF + view-once open stays protected; all-on protected. Pure JVM, same style as `FrameAnimationPolicyTest`.
- Existing tests: untouched and unweakened. All constructions of the extended models in tests are named-arg (verified), so the new defaulted fields cannot break them.

---

## Files changed (this fix set only)
- presentation/components/WesalComponents.kt — `WesalNameWithBadge.iconUrl`, banner passthrough.
- domain/model/WesalModels.kt — PrivacySettings + snapshot fields on WesalMessage, ContactRequest, StoryItem, StoryViewer, ChannelPost, ChannelComment, ProfileVisitor.
- core/util/ScreenshotProtectionPolicy.kt — **new**; app/src/test/…/ScreenshotProtectionPolicyTest.kt — **new**.
- data/repository/UserRepositoryImpl.kt — privacy read/write; ContactRequest read/enrich/send; ProfileVisitor read/write.
- data/repository/ChatRepositoryImpl.kt — message read mapping + 3 send-site snapshots.
- data/repository/StoryRepositoryImpl.kt — story/viewer read mappings + 3 publish snapshots + viewer stamp.
- data/repository/ChannelRepositoryImpl.kt — post/comment read mappings + write snapshots.
- chat/ChatDetailViewModel.kt — currentUser + isCurrentChatHidden flows.
- chat/ChatDetailScreen.kt — reactive FLAG_SECURE (+ SideEffect re-assert); header icon; group bubble sender badge.
- channels/ChannelsViewModel.kt — currentUser flow.
- channels/ChannelDetailScreen.kt — FLAG_SECURE effect; moderator/post/comment name icons.
- chat/ChatsListScreen.kt — chat row + menu dialog + requests dialog wiring.
- contacts/NewChatContactsScreen.kt — contact/request rows.
- contacts/InviteLandingScreen.kt — inviter avatar + name.
- groups/GroupsScreen.kt — member rows + pickers.
- stories/StoriesScreen.kt — viewer header, row cards, viewers list, audience + promote pickers.
- admin/AdminVerificationScreen.kt — 8 user rows. admin/AdminVerify.kt — doc-based lookup row.
- profile/ProfileScreen.kt — FIX 2 header + banner icon + visitors sheet.
- profile/UserProfileDetailScreen.kt — FIX 2 header + banner icon.
- profile/AccountShareScreen.kt — share-card name icon.
- settings/SettingsScreen.kt — FIX 2 gap, account-card name icon, FIX 3 toggle, request-preview icon.
- calls/CallHistoryScreen.kt — user picker name icon.

## Verification performed (static — no SDK in this VM)
- Template-aware brace-balance check: all 24 edited/created Kotlin files end at depth 0, no unclosed templates/strings.
- Every construction of every extended model (main + tests) inspected: all named-arg.
- No duplicate imports introduced; single definition of `ScreenshotProtectionPolicy`; no duplicate `currentUser` declarations in the two chat screens.
- firestore.rules re-checked for field-set restrictions on all touched collections (none on creates; privacy write's top-level key set unchanged).
- Pre-existing FLAG_SECURE sites (hidden list, story viewer, calls) confirmed untouched.
