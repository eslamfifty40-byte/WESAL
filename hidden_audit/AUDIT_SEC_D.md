# AUDIT SEC D — Channels (D8), Groups (D9), Stories (D12), Calls (D13)

Static audit only (no Android SDK): every clickable in scope was enumerated
(grep IconButton/clickable/DropdownMenuItem/Switch/Chip/onClick) and traced
UI → ViewModel → repository → Firestore. Delimiter balance ({ } ( ) [ ])
verified by script for all 14 in-scope files after edits — all balanced.
No tests touched. No git commit/push.

Legend: ✅ checked & working · 🔧 fixed this pass · ❌ still broken (reason given)

---

## D8 — Channels

Files: channels/ChannelsScreen.kt, channels/ChannelsViewModel.kt,
channels/ChannelDetailScreen.kt, data/repository/ChannelRepositoryImpl.kt

| Control | Trace | Verdict |
|---|---|---|
| Create channel (FAB, header button, CreateChannelDialog incl. public/private Switch + avatar picker) | ChannelsScreen.kt → VM.createChannel → ChannelRepositoryImpl.createChannel:371 — writes full channel doc (owner=uid, moderatorIds=[uid], subscriberIds=[uid], subscribersCount=1, inviteCode) | ✅ |
| Join by invite code (QrCode2 button + dialog) | VM.joinByInviteCode → findChannelByInviteCode + subscribePublicChannel for public | ✅ |
| Search field | VM.updateSearch → local filter of both lists | ✅ |
| Subscribe button on directory cards | VM.subscribe → subscribePublicChannel (transaction, count recomputed, suspended channels rejected) | ✅ |
| Open channel (card click) | onOpenChannel navigation | ✅ |
| Channel ⋮/info dialog: copy invite code, share via WhatsApp | clipboard / WesalShareUtils — real effects | ✅ |
| Regenerate invite code (info dialog, managers) | VM.regenerateInviteCode → repo update inviteCode, role-checked (owner/mod) | ✅ |
| Edit channel info (dialog: title/desc/public Switch/avatar) | VM.updateChannel → repo updateChannel, role-checked; official channel restricted to super-admin; avatar stickiness flag set | ✅ |
| Manage moderators (owner only): add by @id/numeric ID, remove mod | VM.addModeratorByIdentifier (userRepository lookup) / toggleModerator → repo setModerator (owner-only require) → moderatorIds arrayUnion/arrayRemove | ✅ |
| Delete channel (owner only, confirm dialog) | VM.deleteChannel → repo deleteChannel: deletes up to 200 posts (+100 comments each) and 100 join requests, then channel doc; official channel protected | ✅ (cleanup is capped — see notes) |
| Join requests badge + dialog approve/reject | VM.approveRequest/rejectRequest → repo transaction adds subscriber + marks APPROVED / sets REJECTED | ✅ |
| Subscribe / request-join banner in detail (role NONE) | VM.subscribe / VM.requestJoin → subscribePublicChannel / requestJoinPrivateChannel (join_requests/{uid} PENDING doc) | ✅ |
| Unsubscribe (info dialog, subscriber/moderator) | VM.unsubscribe → repo transaction removes from subscriberIds AND moderatorIds, owner blocked from leaving own channel | ✅ |
| Composer: send text post | VM.publishTextPost → publishPost flow (role check owner/mod, suspended check, official-channel super-admin check) → posts doc | ✅ |
| Attach menu: Photo / Video / Audio / File pickers | GetContent/OpenDocument launchers → VM.publishMediaPost with resolved name/size/mime → Storage upload with progress → posts doc | ✅ |
| Attach menu: "Post my profile photo" | VM.publishPersonalPhotoToChannel downloads/decodes the saved photo URL/data URI to cache, then publishes as IMAGE post | ✅ |
| Post card: quick reactions (5 emoji chips) | VM.toggleReaction → repo transaction maintaining userReactions + reactionCounts consistently | ✅ |
| Post card: comments button → bottom sheet, send comment, delete comment | VM.addComment/deleteComment → comments subcollection set/delete + commentsCount increment/decrement. UI gates delete to managers or comment author | ✅ (repo deleteComment itself has no author check — enforcement is UI + rules; noted, not changed) |
| Post card (manager): edit / pin / delete | VM.editPost/togglePin/deletePost → repo, all role-checked incl. official-channel super-admin gate | ✅ |
| Post card: image tap → fullscreen viewer; download badge → save to gallery | FullscreenImageViewer / saveImageUrlToGallery with toasts | ✅ |
| Post card: audio tap → play/pause with progress | VM.toggleChannelAudioPlayback (data:/wesal-plain:/http decode to cache) → VoicePlayerManager | ✅ |
| Post card: VIDEO and DOCUMENT posts | **Was ❌ dead surface**: rendered as a plain non-clickable row — a published video could never be played and a document never opened. 🔧 Fixed: ChannelDetailScreen.kt:1315 row is now clickable — VIDEO opens a fullscreen in-app player (VideoPlayerBox, dialog at ChannelDetailScreen.kt:1052, state at :101, wiring at :499); DOCUMENT opens via ACTION_VIEW intent with a "no app can open this file" toast fallback | 🔧 |

Notes (not fixed, by design/pre-existing):
- deleteChannel cleanup caps (200 posts / 100 comments per post / 100 join
  requests): a channel larger than that leaves orphaned subcollection docs
  after the parent doc is deleted. Firestore has no recursive client delete;
  full cleanup needs a Cloud Function (not deployed). Documented here, not
  silently "fixed" with a bigger cap.
- ChannelsViewModel.toggleReaction/togglePin/deletePost/deleteComment and
  approve/reject do not surface failures to the user (fire-and-forget
  viewModelScope launches). The writes themselves are real; only the error
  feedback is missing. Left as-is to stay minimal.

---

## D9 — Groups

Files: groups/GroupsScreen.kt (incl. GroupsViewModel), data/repository/GroupRepositoryImpl.kt

| Control | Trace | Verdict |
|---|---|---|
| Create group (FAB → dialog: name/desc/avatar/member search+checkboxes/join-mode) | VM.createGroup → repo createGroup: privacy pre-filter (groupAddPrivacy EVERYONE/CONTACTS/NOBODY), batch-writes groups doc + linked grp_ chat doc | ✅ |
| Join by code (dialog) | VM.joinByInviteCode → findGroupByInviteCode (CLOSED groups hidden) → requestJoinGroup: OPEN/INVITE_ONLY = immediate memberIds+chat participant arrayUnion; APPROVAL_REQUIRED = join_requests/{uid} PENDING doc | ✅ |
| Group row tap | opens linked group chat (chatId) | ✅ |
| GroupInfo: edit name/desc/avatar (admin) | VM.updateGroupInfo → repo, admin require + chat doc groupName/groupAvatarUrl sync | ✅ |
| GroupInfo: join-mode radio rows (Open/Approval/Invite-only/Closed) | VM.updateJoinMode → repo, admin require; CLOSED clears inviteCode + stamps inviteRevokedAt, reopening regenerates a code if blank | ✅ |
| GroupInfo: regenerate invite link | VM.regenerateInviteCode → repo, admin require, refuses while CLOSED | ✅ |
| GroupInfo: invite dialog (QR, copy code, WhatsApp share) | WesalQrCodeBox + clipboard + WesalShareUtils; correctly disabled state while CLOSED | ✅ |
| GroupInfo: join requests approve/reject (admin) | VM → repo approveGroupJoinRequest (batch: memberIds + chat participants + unreadCounts + status APPROVED, admin require) / rejectGroupJoinRequest (status REJECTED, admin require) | ✅ |
| GroupInfo: add member (admin search → tap user) | VM.addMember → repo addMembers → changeGroupMembership callable with fallback (verdict below) | ✅ with verdict below |
| GroupInfo: promote/demote admin (admin) | VM.toggleAdmin → repo setAdminRole. 🔧 Repo previously had NO caller check at all — any caller of the repository could flip adminIds; now requires caller ∈ adminIds (GroupRepositoryImpl.kt:555) | 🔧 |
| GroupInfo: remove member (admin) | VM.removeMember → repo removeMember. 🔧 Same gap: no caller check; now requires caller ∈ adminIds when removing someone else, self-removal (leave) still allowed (GroupRepositoryImpl.kt:528-534) | 🔧 |
| Leave group button | VM.leaveGroup → repo leaveGroup → removeMember(self): removes from memberIds + adminIds + chat participantIds | ✅ |
| Broadcast lists tab (adjacent surface in same file): create/edit/delete/send | All wired to ChatRepository (createBroadcastList/updateBroadcastList/deleteBroadcastList/sendBusinessBroadcast with per-recipient report) | ✅ |
| **Delete group** | **❌ Does not exist anywhere**: no button in GroupsScreen/GroupInfoScreen, no `deleteGroup` in the GroupRepository interface (domain/repository/WesalRepositories.kt:387-409, read-only for this agent), and firestore.rules has `allow delete: if false` for /groups/{groupId}. A creator's only exit is Leave Group, which can leave the group admin-less if the creator was sole admin. To implement: (1) add `suspend fun deleteGroup(groupId: String): Result<Unit>` to WesalRepositories.kt, (2) implement in GroupRepositoryImpl (creator-only require; delete group doc + linked chat doc), (3) change rules delete arm to creator-only, (4) add button + confirm dialog in GroupInfoScreen. Not faked here because steps 1+3 are outside this agent's editable files. | ❌ blocked (read-only interface + rules) |

### Verdict: changeGroupMembership callable-with-client-fallback (GroupRepositoryImpl.addMembers, ~:466-525)

**The fallback actually performs the membership write — verified.**
- The callable is attempted first with the client-pre-filtered `allowedIds`.
- On FirebaseFunctionsException with code UNAVAILABLE / NOT_FOUND /
  UNIMPLEMENTED (exactly what a not-yet-deployed function produces),
  `writeMembersDirectly(groupId, allowedIds)` runs and does the real write:
  `groups/{id}.memberIds = arrayUnion(allowedIds)` plus the linked chat doc
  `participantIds = arrayUnion(...)` and `unreadCounts.<uid> = 0` for each
  added member. It is awaited inside the same runCatching, so addMembers only
  reports success after the fallback write completes.
- A definitive server answer is never second-guessed: PERMISSION_DENIED /
  UNAUTHENTICATED / any other code throws a user-facing error and does NOT
  fall through to the client path; a success payload's added/rejected verdict
  is honored (all-rejected → error naming the users).
- Deploy-ordering caveat (pre-existing, documented in the code itself): the
  fallback write is permitted by the currently DEPLOYED rules (round-4
  fallback variant without the groupMemberAdditionsAllowed hardening). The
  repo's firestore.rules DOES contain that hardening, under which an admin
  adding other users directly is denied (only self-join or single
  PENDING-request approvals pass). If the hardened rules are deployed before
  the changeGroupMembership function, group add-member will start failing
  with permission errors until the function is live. Function first, then
  hardened rules — in that order.

---

## D12 — Stories

Files: stories/StoriesScreen.kt (incl. StoriesViewModel), data/repository/StoryRepositoryImpl.kt

| Control | Trace | Verdict |
|---|---|---|
| Create text story (dialog: text, background color row, audience row) | VM.publishTextStory → repo publishTextStory writes full story doc incl. audience fields | ✅ |
| Create media story (picker/camera → preview: caption, bg color, crop, audience row, Publish) | VM.publishMediaStory → repo publishMediaStory (Storage upload w/ progress events) | ✅ |
| Create audio story (record/stop/re-record/play draft, caption, bg, audience, Publish) | VM start/stopAudioRecording (VoiceRecorderManager) → publishAudioStory | ✅ |
| Retry failed upload / dismiss error / dismiss banner | VM.retryFailedUpload replays the stored PendingStoryMedia; clearError/clearBanner | ✅ |
| View story (row tap, prev/next arrows, close) | fullscreen viewer; markViewed on open (non-owner, once) → viewers subcollection doc + viewerIds arrayUnion | ✅ |
| Audio story play/pause in viewer | VM.toggleAudioPlayback with data:/wesal-plain:/http decode; playback errors now surface inside the viewer | ✅ |
| Video story | VideoPlayerBox (ExoPlayer) | ✅ |
| Owner: viewers count chip → viewers bottom sheet | observeStoryViewers (repo refuses non-owners) | ✅ |
| Owner: promote story → contacts picker dialog | VM.promoteStoryToContacts → per-recipient getOrCreateDirectChat + sendTextMessage, sent-count banner | ✅ |
| Owner: archive/unarchive (viewer + row), Archived dialog, Archive Settings (keep-muted switch → DataStore) | VM.toggleArchiveStory/setArchiveKeepMuted → UserPreferencesDataStore | ✅ (archive is a local per-device preference, not a server state — by existing design) |
| Owner: save own story media to gallery | saveMediaToGallery with permission gate + toasts; viewers never get a save action | ✅ |
| Owner: delete story (viewer trash) | VM.deleteStory → repo deleteStory with owner require → doc delete | ✅ |
| ⋮ menu: Create Channel / Join Channel by Code / Story Privacy / Archived / Archive Settings / Starred Messages / Camera Effects toggle | All open real dialogs or flip the persisted cameraEffectsEnabled setting | ✅ |
| Starred Messages dialog: open chat / remove star | onOpenChat navigation / VM.removeStarredEntry → prefs | ✅ |
| Camera effects FilterChip (preview + header) | VM.toggleCameraEffects persists setting + banner | ✅ (note: it is a persisted preference toggle; no visual filter pipeline was found in the camera path — the toggle is not a no-op at the storage layer, but whether effects render is the camera agent's area) |
| **Reply to story** | **Was ❌ entirely missing**: the fullscreen viewer gave non-owners no reply affordance at all (bottom area showed only the caption; viewers/promote are owner-only). 🔧 Implemented end-to-end in existing patterns: StoriesViewModel.replyToStory (StoriesScreen.kt:282) resolves/creates the DM with the owner via ChatRepository.getOrCreateDirectChat and sends a real message via sendTextMessage, prefixed with a quoted preview of the story (same construction as promoteStoryToContacts); viewer UI (StoriesScreen.kt:1106) adds a reply field + send button for non-owners with a sent/failed Toast. The reply therefore lands as a normal DM message to the story owner. | 🔧 |

### Verdict: story audience picker — stored? enforced on read?

**Stored: YES, completely.** All three publish paths (text
StoryRepositoryImpl.kt:184, media :229, audio :308) write `audienceMode`,
`allowedViewerIds` (distinct), `excludedViewerIds` (distinct) and the derived
legacy `visibility` key. All three composer UIs map the picker identically:
ONLY_WITH → selected contacts become allowedViewerIds, CONTACTS_EXCEPT →
selected contacts become excludedViewerIds (StoriesScreen.kt media :728,
audio :1644, text :1720); the chosen mode is also persisted as the default
for next time (persistAudienceMode → DataStore).

**Enforced on read in the app: YES.** observeActiveStories
(StoryRepositoryImpl.kt:117-133) filters every incoming story: own stories
always pass; blocked owners and visibility NOBODY are dropped; ONLY_WITH
requires myUid ∈ allowedViewerIds; CONTACTS_EXCEPT requires owner ∈ my
accepted contacts AND myUid ∉ excludedViewerIds; CONTACTS / ALL_CONTACTS
require owner ∈ my accepted contacts or visibility EVERYONE. Expired stories
are filtered both by query and again client-side.

**Enforced server-side: NO ❌.** firestore.rules /stories/{storyId} is
`allow read: if isSignedIn() && !isCurrentlyBanned()` — any signed-in user
can read any story document (including ONLY_WITH / CONTACTS_EXCEPT stories
and their media URLs) with a raw API call, bypassing the app filter.
firestore.rules is outside this agent's editable files, so not changed here.
Precise fix for the parent: tighten the stories read arm to mirror the
client filter, e.g. allow read when
`resource.data.ownerUid == request.auth.uid`, or audienceMode is
ALL_CONTACTS/CONTACTS with visibility EVERYONE, or
`request.auth.uid in resource.data.allowedViewerIds` (ONLY_WITH), etc.
(CONTACTS/CONTACTS_EXCEPT membership in the owner's accepted contacts cannot
be fully expressed in rules without a contacts lookup via
contact_requests docs — a get() on the pair doc is possible if its doc id is
deterministic; otherwise accept the allowedViewerIds/EVERYONE arms in rules
and keep contact-based modes app-enforced.) Until then, story audience is a
client-enforced privacy feature, not a server-enforced one.

---

## D13 — Calls

Files: calls/CallActivity.kt, calls/IncomingCallActivity.kt,
calls/CallHistoryScreen.kt, calls/CallActionReceiver.kt,
calls/WebRtcCallManager.kt, data/repository/CallRepositoryImpl.kt

### Signalling write/read path (CallRepositoryImpl)
- initiateCall: creates calls/{callId} with participants, caller/callee
  identity snapshot, offerSdp, status CONNECTING, calleeRingingAck=false,
  iceRestartGeneration=0; also seeds the chat call-log message. ✅
- acknowledgeIncomingRing: transaction CONNECTING→RINGING + calleeRingingAck
  (callee-only). Called by IncomingCallActivity on show. ✅
- submitAnswer: writes answerSdp + status ACTIVE. ✅
- ICE: addIceCandidate writes calls/{id}/candidates (failures logged, not
  swallowed); observeRemoteIceCandidates streams ADDED changes filtered by
  fromCaller. ✅
- ICE restart: requestIceRestart (any participant, stamps
  iceRestartRequestedAt), submitRestartOffer (caller-only transaction, bumps
  iceRestartGeneration, clears answer). ✅
- updateCallStatus: status + duration + endedAt for terminal states, and
  upserts the chat call-log summary. ✅
- observeIncomingCalls: calleeId == uid AND status ∈ {CONNECTING, RINGING},
  90 s freshness cutoff, self-call guard. ✅
- observeCall / observeCallHistory (deletedForUsers honored) /
  deleteCallForMe / deleteCallsForMe / clearCallHistoryForMe (batched
  arrayUnion of deletedForUsers). ✅
- Listener failures are logged AND posted to CallSignalingErrors, which
  CallActivity renders as the call status — no silent "connecting…" hang. ✅

### WebRtcCallManager wiring
- startSession builds the PeerConnection, forwards local ICE candidates to
  the CallActivity callback (which writes them via addIceCandidate, queueing
  candidates generated before the call doc exists and flushing them after
  initiateCall returns), publishes connection/ICE state, remote/local video
  tracks, and arms ICE-restart + network monitoring. ✅
- createOffer / setRemoteOfferAndCreateAnswer / setRemoteAnswer /
  createRestartOffer all perform real SDP set/create operations; remote
  candidates arriving before the remote description are buffered and flushed
  on set success. ✅
- Fatal setup failures surface via sessionError → CallActivity shows the
  error and ends the call instead of hanging. ✅

### In-call / incoming controls — every one drives real state
| Control | Effect | Verdict |
|---|---|---|
| CallActivity mute toggle | webRtcManager.setMicEnabled → localAudioTrack.setEnabled + AudioManager.isMicrophoneMute | ✅ |
| CallActivity camera toggle (video) | setCameraEnabled → localVideoTrack.setEnabled; local preview hides | ✅ |
| CallActivity flip camera | switchCamera → videoCapturer.switchCamera | ✅ |
| CallActivity audio-route button | cycleAudioRoute → setAudioRoute (earpiece/speaker/wired/Bluetooth with availability detection + fallback) and the button icon/label reflect webRtcManager.audioRoute state | ✅ |
| CallActivity end call (FAB and Back) | hangupCall → updateCallStatus(ENDED, elapsed) → endSession + stop foreground service + finish; remote side sees ENDED and closes | ✅ |
| CallActivity permission-denied screen: Grant / App Settings buttons | re-request / ACTION_APPLICATION_DETAILS_SETTINGS intent | ✅ |
| Outgoing no-answer timeout (45 s) | updateCallStatus(MISSED) + visible "missed" label + close | ✅ |
| IncomingCallActivity Accept | stops ringtone/vibration, cancels notification, opens CallActivity answer intent (offer wait is bounded at 30 s; on timeout it marks the call ENDED and closes with a visible server-error label) | ✅ |
| IncomingCallActivity Reject | updateCallStatus(REJECTED) → caller sees "rejected" and closes | ✅ |
| IncomingCallActivity auto-close | observes call doc; ENDED/MISSED/REJECTED stops ringing and finishes | ✅ |
| CallActionReceiver (notification Decline action) | cancels the notification, goAsync + updateCallStatus(REJECTED) | ✅ |
| CallHistoryScreen: call-back icon per row | CallActivity.createOutgoingIntent with the row's peer + same isVideo | ✅ |
| CallHistoryScreen: new-call sheet voice/video icons per user | createOutgoingIntent(isVideo=false/true); discoverable users loaded/searched via VM | ✅ |
| CallHistoryScreen: long-press multi-select, delete selected, delete single (confirm), clear all (confirm) | VM → deleteCallsForMe / deleteCallForMe / clearCallHistoryForMe (soft-delete for me only) | ✅ |
| CallHistoryScreen: tapping a row outside selection mode | No-op by design (selection mode only); call-back is via the dedicated icon. Noted, not a dead button. | ✅ |

Not fixed / observations:
- Scheduled calls (observeScheduledCalls / scheduleCall /
  deleteScheduledCall in CallRepositoryImpl) have NO UI anywhere in the app
  — repository-only dead feature surface. No button exists to fix; adding a
  scheduling UI is a feature build, out of this audit's minimal-fix scope.
- CallRepositoryImpl.updateCallStatus swallows failures into runCatching
  without reporting to CallSignalingErrors (writes like ENDED/REJECTED from
  CallActionReceiver could silently fail). Left unchanged: CallActivity's
  hangup path is user-visible locally regardless, and changing the error
  contract was judged beyond a minimal fix. Flagged for the parent.

---

## Deliberately not fixed (summary)
1. Group delete — needs GroupRepository interface change
   (domain/repository/WesalRepositories.kt, read-only) + firestore.rules
   delete arm (read-only). Precise steps in D9 table.
2. Story audience server-side enforcement — needs firestore.rules change
   (read-only). Precise rule sketch in D12 verdict.
3. Channel delete subcollection cleanup caps — needs a Cloud Function
   (not deployed); client caps documented in D8 notes.
4. Silent failure feedback in a few ChannelsViewModel fire-and-forget calls
   and CallRepositoryImpl.updateCallStatus — writes are real; only error
   surfacing is thin. Flagged, not restructured.
5. Scheduled-calls UI — feature build, not a dead-button fix.

## Fixes applied this pass (3)
1. 🔧 stories/StoriesScreen.kt:282 (VM replyToStory) + :1106 (viewer reply
   UI) — reply-to-story implemented; lands as a DM to the story owner.
2. 🔧 channels/ChannelDetailScreen.kt:499, :101, :1052, :1315 — channel
   VIDEO posts now play in-app (fullscreen VideoPlayerBox dialog) and
   DOCUMENT posts open via ACTION_VIEW; previously a dead row.
3. 🔧 data/repository/GroupRepositoryImpl.kt:528-534 (removeMember) and
   :555 (setAdminRole) — added the caller-authorization checks every other
   group-admin repository method already had.
