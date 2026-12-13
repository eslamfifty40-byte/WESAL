# AUDIT SEC-A — Chats list, chat detail, chat-row actions, message requests (A1, A2, A3, A11)

Scope audited (static, no SDK): `chat/ChatsListScreen.kt`, `chat/ChatsListViewModel.kt`,
`chat/ChatDetailScreen.kt`, `chat/ChatDetailViewModel.kt`,
`data/repository/ChatRepositoryImpl.kt`. Read-only tracing through
`presentation/HomeScreen.kt` (hosts the chats top bar), `contacts/**`,
`data/repository/UserRepositoryImpl.kt`, `firestore.rules`, domain model/interfaces.
Every edited file brace/paren/bracket-balanced after editing; no tests modified; no git ops.

---

## A1 — Chats screen top bar (⋮ overflow, camera, verified badge)

The chats top bar does NOT live in ChatsListScreen (that screen's own header is only the
search field + clear button — both work: clear → `viewModel.updateSearchQuery("")`).
The top bar is `presentation/HomeScreen.kt` (READ-ONLY for this section). Traced:

| Element | Handler → effect | Verdict |
|---|---|---|
| Verified-badge icon (admin only) | `onOpenAdminVerification` → NavHost → AdminVerification route | Works |
| Camera icon | `onOpenCameraHub` → NavHost `Routes.CAMERA_HUB` → CameraHubScreen | Works |
| ⋮ → New Group | switches to GROUPS tab, where GroupsScreen has the create-group FAB/dialog | Works (indirect: lands on Groups, does not open the create dialog directly) |
| ⋮ → Channels | switches to STORIES tab; StoriesScreen hosts Stories & Channels (create/join channel present) | Works (indirect, label/tab mismatch is cosmetic) |
| ⋮ → New Message | `onOpenNewChat()` → NewChatContacts route | Works |
| ⋮ → Invite Friends | starts `ContactsInviteActivity` | Works |
| ⋮ → Admin Verification (admin only) | `onOpenAdminVerification` | Works |
| ⋮ → Support/Help | opens `WesalSupportTicketsDialog` | Works |
| ⋮ → Settings | switches to SETTINGS tab | Works |
| Verified badge beside names (ChatsList rows / chat header) | `WesalNameWithBadge` — display-only, not a button anywhere | By design, not a dead button |
| ChatsList FAB (+) | `onNewChat` callback | Works |
| Archived row / requests row / hidden banner row / search field / load-more / retry | all wired to ChatsListViewModel flows & repo | Work |

Elements checked: 13 · working: 13 · fixed: 0 · broken: 0.
No fix possible/needed in editable files; the two indirect menu landings live in read-only HomeScreen.kt.

## A2 — Chat row long-press / context menu

Menu is an AlertDialog of ListItems in ChatsListScreen (selectedChatForMenu).

| Action | Chain | Verdict |
|---|---|---|
| Pin/Unpin | VM `togglePin` → repo `togglePinChat` → Firestore `update("pinnedBy.$myUid")` → preview `isPinned = pinnedMap[myUid]` | Works; failure was silent → **FIXED** (toast) `ChatsListViewModel.kt:326` |
| Archive/Unarchive | VM `toggleArchive` → repo `toggleArchiveChat` | **BROKEN → FIXED** `ChatRepositoryImpl.kt:2054`: repo used `set(mapOf("archivedBy.$myUid" to archived), SetOptions.merge())`. A dotted key in a `set()` map is stored as a literal top-level field named `archivedBy.<uid>`, never as the nested `archivedBy` map that `mapChatPreview` reads — archive was a placebo (chat never left the main list, archived count never moved). Now `update("archivedBy.$myUid", archived)`, identical to pin/mute. |
| Hide/Unhide | VM `hideOrUnhideChat` → DataStore `toggleHiddenChat` + `purgeHiddenChatCache`; first-time hide routes through the set-password dialog → `setupOrResetHiddenPassword` | Works (local state, list filter reads same store) |
| Lock/Unlock chat | VM `toggleLockChat` → DataStore `lockedChatIds`; row tap then demands PIN via `pendingLockedChat` dialog | Works |
| Mute/Unmute | VM `toggleMute` → repo `update("mutedBy.$myUid")` → preview `isMuted` | Works; failure was silent → **FIXED** (toast) `ChatsListViewModel.kt:335` |
| Delete (for me / for both) | confirm dialog → VM `deleteChat` → repo: for-me = `deletedForUsers arrayUnion(me)` + Room purge; for-both = messages tombstoned + `deletedForUsers = participants` (1:1 non-official only, button hidden otherwise) | Works. Caveat: for-both tombstones only the first 350 messages (`limit(350)` in repo) — chats are hidden for both sides regardless, but older message docs beyond 350 keep their content on the server. Not fixed (batching change is behaviour-sensitive; flagged here). |
| Block | **MISSING** from the row menu (existed only in-chat and in requests dialog) | **FIXED**: new Block item `ChatsListScreen.kt:588` → `ChatsListViewModel.blockChatPeer` `ChatsListViewModel.kt:343` = `userRepository.blockUser` (writes `blockedUsers`) + `deleteChat(forEveryone=false)` + clears hidden/locked flags + toast. (blockUser alone leaves the chat visible, hence the delete.) |

Elements checked: 7 · working before: 5 · fixed: 3 (archive repo bug, pin/mute silent failures counted as one item each, block added) · still broken: 0.

## A3 — Inside chat

### ⋮ menu (ChatDetailScreen)
| Item | Chain | Verdict |
|---|---|---|
| View Profile | `onOpenUserProfile(peerUid)` | Works |
| Search in Chat | toggles search bar → VM `setSearchQuery` → messages flow filters by normalized text | Works |
| Quick Replies | toggles bar; chip tap → `sendOrEditText(preset)` sends | Works (minor: if a message is being edited, a quick-reply tap edits it instead of sending — noted, not fixed) |
| Disappearing Messages | dialog → VM `setDisappearingTimer` → repo `setChatDisappearingTimer` → `update("disappearingDurationSec")` (participant-checked); sends stamp `disappearingExpiresAt`; expired messages filtered at map time (repo line ~851) | Works |
| Chat Wallpaper | pick → crop → VM `setPersonalWallpaper` (copies into filesDir + DataStore) / reset; super-admin also gets official shared wallpaper via repo | Works |
| Block User | VM `blockPeer` → `userRepository.blockUser` | Works; failure was swallowed → **FIXED** toast `ChatDetailViewModel.kt:1034` |
| Report Abuse | dialog → VM `reportChatOrMessage` → `userRepository.reportUser` with message snapshot | Works |
| Delete Chat | dialog → VM `deleteChat(forEveryone, onSuccess=onBack)` | Works |
| Header voice/video call buttons | `getPeerUser()` → `CallActivity.createOutgoingIntent` | Worked when peer loads; silent dead tap when peer doc failed to load → **FIXED** toast `ChatDetailScreen.kt:542` |
| Header title/avatar tap | group → group info; 1:1 → user profile | Works |

### Attach menu (ModalBottomSheet, 10 items)
Photos (PickVisualMedia ImageOnly → draft preview → `sendMediaMessage`), Video (same),
Camera (`CameraCaptureScreen` → draft), Voice recording (mic permission gate → recorder),
Audio file / Music / MP3 (OpenDocument audio/* → draft), Documents (OpenMultipleDocuments →
draft), Device file (*/*), Location, Live Location (15m/1h/8h dialog → `sendLocation`).
All reach `ChatRepositoryImpl.sendMediaMessage` / `sendLocationMessage` (Storage upload +
message doc + chat summary update). **No Contact attach item exists** and `MessageType`
has no CONTACT type — cannot add without editing read-only model/interface; see "Not fixed".
**FIXED**: Location and Live Location silently did nothing when `lastLocation` was null
(common on cold devices) → toast feedback `ChatDetailScreen.kt:1369` and `ChatDetailScreen.kt:1808`.

### Message long-press actions (selectedMessageForActions dialog)
Reply (VM reply state → send path stamps replyTo), Forward (picker over `allChatsForForward`
→ VM `forwardMessage`, media re-upload / location re-send / text re-send; view-once blocked),
Save audio / Save document (decrypt → MediaStore/Downloads, real success/failure toasts),
Star (DataStore `toggleStarredMessage`, surfaced in Stories starred section), Copy (clipboard),
Edit (own text only, repo enforces sender + 15-min window), Report message, Delete for me,
Delete for everyone (own messages or super-admin; repo re-checks sender).
**FIXED**: Delete-for-me discarded its Result → failure toast `ChatDetailViewModel.kt:776`.
**MISSING — React**: no reaction UI anywhere in chat. `WesalMessage` carries
`reactionCounts`/`userReactions`, but `ChatRepository` (read-only interface) has no
message-reaction method (`toggleReaction` exists only on `ChannelRepository` for posts),
and `ChatRepositoryImpl` never parses/writes reactions for chat messages. Cannot fix
without editing read-only `domain/repository/WesalRepositories.kt` (+ model parsing) —
specified under "Not fixed".
**MISSING — Info**: no message-info (read-by/delivered-to) action; only aggregate status
ticks exist. Same interface constraint; specified under "Not fixed".

Elements checked: ~30 · working: 25 · fixed: 4 · missing-by-design-constraint: 3 (contact attach, react, info).

---

## A11 — MESSAGE REQUESTS end-to-end — chain verdict, step by step

Two parallel systems exist: (1) **contact requests** (`contact_requests` collection,
UserRepositoryImpl — read-only) and (2) **chat-level requests**
(`ChatPreview.isMessageRequest` / `requestStatus` on the chat doc, ChatRepositoryImpl).

1. **Creation — a new contact messaging someone creates a request, not a direct chat: PARTIALLY BROKEN (by gate, not by leak).**
   No path creates a chat doc with `requestStatus="PENDING"`/`isMessageRequest=true`:
   `getOrCreateDirectChat` (ChatRepositoryImpl:984) *requires* an already-ACCEPTED
   contact request and then creates the chat with NO request fields (preview defaults
   to ACCEPTED). The contacts UI matches: a non-accepted peer shows only
   "Send contact request" (`canDirectMessage` false → row tap opens profile).
   So the first *message* can never be sent as a request — the request is a bare
   contact request with no message attached. This is enforced twice: the client
   `require(isAccepted)` AND `firestore.rules` create-rule for 1:1 chats, which
   requires `areContactsAccepted(participants)`. **Fixing creation requires a rules
   change (read-only here) — specified precisely under "Not fixed".** Within the
   shipped design, the guarantee "no direct chat before acceptance" itself holds.
2. **Recipient sees it — requests inbox + badge: WORKS (via contact requests).**
   `ChatsListViewModel.incomingContactRequests` (receiver == me, PENDING or HELD) +
   `messageRequestChats` are merged in ChatsListScreen; the "Message Requests (N)"
   row + count render when `totalRequestsCount > 0`, opening the requests dialog
   with All/New/Held filters. Chat-level entries would also appear here, but per
   step 1 none are ever created.
3. **ACCEPT opens the chat and flips requestStatus: WAS BROKEN → FIXED.**
   Before: requests-dialog Accept for a contact request only flipped the
   `contact_requests` doc; no chat was created/opened and the chat layer was never
   synced. Now: contact-request Accept → `acceptContactRequestAndOpenChat`
   (`ChatsListViewModel.kt:370`, wired at `ChatsListScreen.kt:951`) flips the doc,
   flips the chat doc via `setMessageRequestDecision(dmId, sender, "ACCEPTED")`,
   creates the deterministic dm chat and calls `onOpenChat`. Chat-request Accept
   in the dialog now also opens the chat (`ChatsListScreen.kt:883`). In-chat banner
   Accept (`ChatDetailViewModel.decideMessageRequest` → repo) already flipped both
   the chat doc and the contact-request doc. Hold/Reject of contact requests now
   also sync the chat layer (`ChatsListViewModel.kt:261`, `:275`).
4. **REJECT removes/blocks appropriately: WORKS, one directionality bug FIXED.**
   Repo `setMessageRequestDecision(REJECTED)`: chat doc → `requestStatus=REJECTED`,
   `deletedForUsers += me` (gone from my lists), contact request → REJECTED.
   Block variants (`blockAndRejectRequest` in list VM; Block in requests dialog)
   additionally write `blockedUsers`. Bug: the REJECTED/PENDING/HELD status is a
   single doc field read identically by BOTH participants, so the *sender's* chat
   also vanished from their main list / showed them the request banner.
   **FIXED**: decisions now stamp `requestFromUid` (`ChatRepositoryImpl.kt:1872`)
   and `mapChatPreview` maps the request state viewer-relatively — the requester
   sees a normal chat, the recipient sees the request (`ChatRepositoryImpl.kt:443`).
   Legacy docs without `requestFromUid` keep the previous both-sides behaviour.
5. **LEAVE PENDING keeps it listed without repeated notification: WORKS (listing side).**
   PENDING and HELD both stay in `incomingContactRequests`/`messageRequestChats`
   and in the dialog's New/Held filters; Hold is an explicit state, not a dismissal.
   Nothing in the audited files re-notifies on re-listing; push-notification
   behaviour lives in `notifications/**` (out of scope / do-not-touch), not verified.

**Chain verdict:** contact-request path: create ✓ → inbox/badge ✓ → accept→open ✓ (fixed)
→ reject/block ✓ → hold/pending persistence ✓. Chat-level `requestStatus` path:
decision/display machinery ✓ (directionality fixed), but **creation is missing** —
a first message cannot become a pending request chat until the read-only rules +
creation change below is applied.

---

## Deliberately not fixed (with reason + exact change needed)

1. **Chat-level request creation (A11 step 1).** Needs, together:
   (a) `firestore.rules` chats create rule: allow a 1:1 create when
   `request.resource.data.requestStatus == "PENDING" && request.resource.data.requestFromUid == request.auth.uid`
   (today it requires `areContactsAccepted(...)` for every non-group/non-support 1:1 create);
   (b) `ChatRepositoryImpl.getOrCreateDirectChat`: replace `require(isAccepted)` with —
   if not accepted, create the chat with `"requestStatus" to "PENDING"`,
   `"isMessageRequest" to true`, `"requestFromUid" to myUid`. Client half NOT applied
   now: without (a) the write is PERMISSION_DENIED and new-contact chat creation
   regresses from a clear Arabic gate message to a rules error.
   (c) Optionally `ContactsViewModel.startChatWith`/contacts UI (read-only `contacts/**`)
   to offer "message" for non-accepted peers.
2. **Message reactions (A3).** Needs a `toggleMessageReaction(chatId, messageId, emoji)`
   method on the read-only `ChatRepository` interface + impl writing
   `userReactions.$myUid`/`reactionCounts`, parsing in `mapAndDecryptMessage`, and a
   reaction row in the long-press dialog (dialog half is editable and ready to wire).
3. **Message info + contact attachment (A3).** Info needs per-recipient receipt data
   the chat message model doesn't expose per-user; contact attachment needs a new
   `MessageType.CONTACT` (read-only model) + send/parse/render support.
4. **Delete-for-both 350-message cap (A2)** — noted above; raising it means chunked
   batching in `deleteChat` (editable file, but behaviour-sensitive and not a dead
   button; left for an owner-approved change).
5. **Same dotted-key `set()` pattern** exists in `clearChatMessagesForMe`
   (`set(mapOf("unreadCounts.$myUid" to 0), merge)`) — no UI in this section calls it;
   flagged for the same one-line `update()` conversion.
6. **HomeScreen ⋮ landings** (New Group → Groups tab, Channels → Stories tab) are
   indirect but functional; HomeScreen.kt is read-only for this section.

## Fix index (file:line)
- `data/repository/ChatRepositoryImpl.kt:2054` — toggleArchiveChat: set(dotted-key) → update(field path); archive was a placebo.
- `data/repository/ChatRepositoryImpl.kt:443` — mapChatPreview: viewer-relative requestStatus (requester no longer sees own chat as a request).
- `data/repository/ChatRepositoryImpl.kt:1872` — setMessageRequestDecision: stamp requestFromUid.
- `chat/ChatsListViewModel.kt:326` — togglePin: failure toast (Result was discarded).
- `chat/ChatsListViewModel.kt:335` — toggleMute: failure toast (Result was discarded).
- `chat/ChatsListViewModel.kt:343` — new blockChatPeer (block + delete-for-me + cleanup + toast).
- `chat/ChatsListViewModel.kt:370` — new acceptContactRequestAndOpenChat (flip both layers, create + open chat).
- `chat/ChatsListViewModel.kt:261` / `:275` — hold/reject contact request also sync chat-layer decision.
- `chat/ChatsListScreen.kt:588` — Block item added to chat-row long-press menu.
- `chat/ChatsListScreen.kt:883` — requests dialog: chat-request Accept now opens the chat.
- `chat/ChatsListScreen.kt:951` — requests dialog: contact-request Accept now opens the chat; Hold/Reject pass senderUid for chat-layer sync.
- `chat/ChatDetailViewModel.kt:776` — deleteForMe: failure toast.
- `chat/ChatDetailViewModel.kt:1034` — blockPeer: failure toast.
- `chat/ChatDetailScreen.kt:542` — header voice/video call buttons: toast instead of silent no-op when peer fails to load.
- `chat/ChatDetailScreen.kt:1369` / `:1808` — Location / Live Location: toast when lastLocation is null instead of a dead tap.
