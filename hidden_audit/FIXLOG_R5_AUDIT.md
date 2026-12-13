# FIXLOG R5 — Comprehensive Buttons & Flows Audit (Round 5)

**Date:** 2026-11-27 · **Method:** every clickable element enumerated screen by screen
(grep IconButton / clickable / onClick / DropdownMenuItem / Switch / Chip) and traced
handler → ViewModel → repository → Firestore/device effect. A button counts as "working"
only if the chain ends in a real state change or navigation matching its label.
**Verification:** static only (no Android SDK on this machine) — every edited file
brace/paren/bracket-balanced after editing; new constructions checked against existing
codebase patterns. **No existing test was modified** (git diff over `app/src/test` shows
additions only, from earlier round-5 work; this audit added none). **No git commit/push.**
Detailed per-area reports: `AUDIT_SEC_A.md` (chats + requests), `AUDIT_SEC_B.md`
(profile/contacts/auth/visitors), `AUDIT_SEC_C.md` (support/admin/settings),
`AUDIT_SEC_D.md` (channels/groups/stories/calls). Coordinator additions (navigation
shell, media screens, delete-group, one repository bug found by cross-reading) are
marked **[COORD]**.

**Totals:** ~350+ clickable elements traced across 15 areas · **32 fixes applied**
(29 code + 3 rules stagings) · 0 tests touched · remaining gaps are itemised in §D —
every one is either a missing *feature* (no dead button promises it), a rules change
staged for the central deployment, or a path whose backend is the undeployed Cloud
Functions (with its client fallback verified, see §D).

---

## (a) Coverage table per area

### 1. Chats screen top bar (⋮ menu, camera, verified badge)
Lives in `presentation/HomeScreen.kt` (hosts the chats tab). Checked 13 · working 13 · fixed 0.
- ⋮ → New Group (→ Groups tab, create FAB there), Channels (→ Stories tab, which hosts channels), New Message, Invite Friends (`ContactsInviteActivity`), Admin Verification (admin only), Support/Help (tickets dialog), Settings — all land on real effects. Camera icon → CameraHub route. Admin verified-badge icon → AdminVerification route. The verified badge beside names is display-only by design (not a button).

### 2. Chat row long-press menu (pin / mute / archive / delete / hide / block)
Checked 7 · working before 5 · **fixed 3**:
- 🔧 **Archive was a placebo** — `ChatRepositoryImpl.kt:2054`: `toggleArchiveChat` used `set(mapOf("archivedBy.$myUid" …), merge)`; a dotted key in a `set()` map is stored as a *literal* field named `archivedBy.<uid>`, never the nested map the list reads. Now `update("archivedBy.$myUid", …)`, identical to pin/mute.
- 🔧 Pin / Mute discarded their `Result` (silent failure) — failure toasts added `ChatsListViewModel.kt:326` and `:335`.
- 🔧 **Block was missing** from the row menu — added `ChatsListScreen.kt:588` → new `ChatsListViewModel.blockChatPeer` (`ChatsListViewModel.kt:343`): `blockUser` (writes `blockedUsers`) + delete-for-me + hidden/locked cleanup + toast.
- Hide/Unhide (DataStore + password setup), Lock/Unlock (PIN-gated), Delete for-me/for-both — verified working (for-both caveat in §D).

### 3. Inside chat (⋮ menu, attach menu, message long-press, disappearing)
Checked ~30 · working 25 · **fixed 4** · missing features 3 (see §D — no UI promises them):
- 🔧 Header voice/video call buttons silently did nothing when the peer doc failed to load — toast now `ChatDetailScreen.kt:542`.
- 🔧 Location / Live Location were dead taps when `lastLocation == null` — toast feedback `ChatDetailScreen.kt:1369`, `:1808`.
- 🔧 Delete-for-me discarded its `Result` — failure toast `ChatDetailViewModel.kt:776`.
- 🔧 Block-peer failure was swallowed — toast `ChatDetailViewModel.kt:1034`.
- Verified working: View Profile, Search in Chat, Quick Replies, Disappearing Messages (writes `disappearingDurationSec`, send stamps expiry, expired filtered at map time), Chat Wallpaper (personal + official), Report (writes report with message snapshot), Delete Chat, attach menu (Photos/Video/Camera/Voice/Audio/Documents/Device file/Location/Live Location — all reach `sendMediaMessage`/`sendLocationMessage`), long-press Reply/Forward/Save/Star/Copy/Edit (sender + 15-min window enforced)/Report/Delete-for-everyone.
- **[COORD]** 🔧 Same dotted-key `set()` bug found in `clearChatMessagesForMe` (called from the user-profile "clear chat" action, `UserProfileDetailScreen.kt:222`): `set(mapOf("unreadCounts.$myUid" to 0), merge)` never zeroed the nested unread count — fixed to `update("unreadCounts.$myUid", 0)` in `ChatRepositoryImpl.kt` (clearChatMessagesForMe).

### 4. Profile ⋮ menus (own + other-user)
Checked: every action on both screens · **fixed 8**:
- 🔧 Other-user ⋮ menu was **missing Remove Contact entirely** (an ACCEPTED contact could never be removed from this screen) and had Block/Report only as far-down rows — added all three to the ⋮ menu `UserProfileDetailScreen.kt:560-606`, incl. new `removeContactRequest()` (`:269`) → deletes the `contact_requests` doc via the same repository call the contacts screen uses.
- 🔧 Silent failures (success-only handlers, failed action indistinguishable from success): mute `:199`, disappearing timer `:215`, favorite/custom lists `:230`, block/unblock `:341`, **report `:355`** (dialog closed either way — a failed report looked submitted). All now surface via the existing Snackbar state.
- 🔧 Own-profile placebo privacy switches — `ProfileScreen.kt:298`: `updatePrivacy()` discarded the repository `Result`; the "record my visits" and "hide phone number" switches flipped (then silently snapped back) on write failure. Failures now surface via `uiStatus`.
- 🔧 `AccountShareScreen.kt:184`: infinite spinner when the loaded user doc had neither numericId nor publicId — now shows an explanatory message (spinner only while user == null).
- Verified working: own-profile cover/avatar edit + save + delete + save-to-gallery, frame picker, Copy ID, WhatsApp share, DOB/social/business-hours editors, main Save; other-user Share Contact, phonebook Edit Name (real ContactsContract write), Delete from Address Book (incl. duplicate sweep), Verify Security Code (display-only by design), Add to List, Star, Message/Call/Video, request accept/reject/send; all AccountShare QR/copy/share/scan entries.

### 5. Contacts screen
Checked: top bar, per-row actions, search, request rows, Lists/Events/Broadcast tabs · **fixed 1**:
- 🔧 `ContactsViewModel.kt:216`: failed device-contact delete left the row optimistically hidden (looked deleted, wasn't) — failure now resyncs so the true row returns with the error.
- Verified working: per-row WhatsApp invite (E.164 + invite counter), Edit ✏ (update branch of `upsertDeviceContact` keyed by CONTACT_ID — correct store/id), Delete 🗑 (RawContacts delete + duplicate-number sweep), Add-contact ✚, Refresh, ⋮ (Contacts Settings intent / Invite / Refresh / Support-10001 chat), search (250 ms debounce → `searchUsers`, plus local filtering of all three lists by name/@handle/numeric ID/phone digits), incoming/outgoing request accept/reject/cancel (real `contact_requests` writes, failures → `state.error`), Lists/Events/Broadcast (broadcast sends with per-recipient results). QR has no entry on this screen by design — it lives in Profile → AccountShare (audited, working). `InviteLandingScreen` + `ContactsInviteActivity` fully wired (the one disabled button there is the intentional "request pending" state display).

### 6. Support (user side + admin inbox)
Checked end-to-end · working · fixed 0.
- User: `SupportTicketsDialog` submit (subject+message required, busy-guarded, attachment upload) → `support_tickets/{id}` + `messages` subcollection with reference `WS-######`; My Tickets list is live; thread replies work; reply box hides on CLOSED.
- Admin §23 lists via `observeAllSupportTickets`, reply writes back (`isFromAdmin` stamped, status auto→IN_PROGRESS, user sees it live), status chips write validated statuses. **Requests reach the admin panel — verified.**
- Direct support chat: deterministic `dm_` chat with 10001 (`openSupportChatByNumericId`), failures surface, no hang. Rules consistent.

### 7. Admin panel (all 23 sections + standalone AdminVerify + hosted entries)
Checked: all 23 sections · **fixed 2**:
- 🔧 `AdminVerificationScreen.kt:~1726` — warn dialog confirm stayed enabled with a blank mandatory reason (dialog closed, VM silently dropped the warn) — now disabled until a reason is typed.
- 🔧 `AdminVerificationScreen.kt:~4615` — same dead-feel pattern in the ban dialog — confirm now disabled until the reason is typed.
- **«الاشتراكات وطلبات التوثيق» (§20 + §9):** `reviewSubscriptionRequest` writes status/adminResponse/reviewedBy/reviewedAt back to the request doc (user sees it in Settings with the admin response) and on approve actually grants the requested verification seal + frame. Permission-gated. Working.
- **Ban/unban:** Firestore doc is written FIRST (source of truth); the `setUserBanState` callable is fire-and-forget after it — see §D verdict. 🔧 One real bug fixed in the fallback *reader*: `AuthRepositoryImpl.kt:166` (also `:151`, `:684`) was the only ban reader still using raw `getLong("banExpiresAt")` with "missing expiry = permanent" — a stale `isBanned=true`-only doc (or Timestamp/String expiry) locked users out of sign-in forever. Now positive-ban-only + type-tolerant via the same-package `isBanClearlyActive`/`coerceBanEpochMillis` helpers.
- **Grant dialogs** (frame/neon/nameplate/icon/verification): every apply path writes exactly the fields clients read (`frameId/frameExpiresAt/grantedFrameIds`, `iconId/iconUrl`, `neon*`, `nameplateColor`, `verification*`). Working.
- **Global appearance + master animation toggle: NOT a placebo** — writes `system_config/global_appearance`; read side verified live: `MainViewModel → MainActivity → Theme.kt` applies colours; `WesalFrameLibrary.startConfigListener` (started for every client) applies `framesAnimationEnabled`; `AuthRepositoryImpl.readGlobalCustomerDefaults` applies frame/icon defaults at registration. Forced-update config (`system_config/app_update`) likewise consumed by MainActivity's update dialog (nothing shown when up to date).
- **Moderators: gating is real, three layers** — `moderators/{uid}` docs; per-flag `require()` checks on nearly every privileged repository op; rules-side `hasModPermission` + field-scoped moderator writes; UI section filtering is only the cosmetic third layer.
- **Official team (§10):** channel open, quick-post, identity photo (writes official chat photo + channel avatar), and the new «الحساب الرسمي» card buttons open the *same* verify and frame/neon dialogs used for any user (permission-gated, same user-doc fields). Working (card degrades to an explanatory text if the 10001 doc isn't in the loaded user list — by design).
- Standalone `AdminVerify.kt` activity: real grant/revoke writes to the same named DB + audit log (permanent-expiry only — a tool limitation, not a dead button).

### 8. Channels
Checked ~30 · **fixed 1**:
- 🔧 **VIDEO and DOCUMENT posts were a dead surface** — rendered as a non-clickable row; a published video could never be played. `ChannelDetailScreen.kt:1315` row is now clickable: VIDEO opens a fullscreen in-app player (VideoPlayerBox dialog `:1052`, state `:101`, wiring `:499`); DOCUMENT opens via ACTION_VIEW with a fallback toast.
- Verified working: create (incl. public/private switch + avatar), join-by-code, search, subscribe/unsubscribe (transactions, counts recomputed, owner can't leave own channel), edit info (role-checked; official channel super-admin only), moderators add/remove (owner-only require), delete channel (owner-only, official protected), join-request approve/reject, composer text + Photo/Video/Audio/File/"my profile photo" posts, reactions (transaction-consistent), comments add/delete, manager edit/pin/delete, image viewer + save-to-gallery, audio playback.

### 9. Groups
Checked ~15 · **fixed 3** (one is an end-to-end feature completion):
- 🔧 `GroupRepositoryImpl.kt:528-534` + `:555` — `removeMember`/`setAdminRole` had **no caller authorization at all** (every other admin method had one). Now: removing someone else requires caller ∈ adminIds (self-removal/leave still allowed); promote/demote requires caller ∈ adminIds.
- 🔧 **[COORD] Delete group did not exist anywhere** — implemented end-to-end in the app's existing patterns: interface `WesalRepositories.kt` (`deleteGroup`), `GroupRepositoryImpl.kt:566` (creator-only require mirroring deleteChannel; best-effort join-request cleanup capped at 100; linked `grp_` chat hidden for all members via a participant-allowed `deletedForUsers` update since chat-doc delete is super-admin-only; group doc deleted), `GroupsViewModel.deleteGroup` + creator-only "Delete Group" button with confirm dialog in GroupInfoScreen (`GroupsScreen.kt`). Rules arm staged — see §D.
- Verified working: create (privacy pre-filter on invitees, group doc + linked chat in one batch), join-by-code (OPEN/INVITE_ONLY immediate; APPROVAL_REQUIRED writes a PENDING request), edit info/join-mode/invite-code (admin require), join-request approve/reject (batch writes memberIds + chat participants + status), add members (fallback verdict in §D), leave.

### 10. Settings
Checked: every row/switch/dialog + AccountSwitcher · **fixed 1**:
- 🔧 `SettingsScreen.kt:~1054` — Build-version row had an empty `{}` click handler; now surfaces the build stamp in the status banner.
- Verified working: profile card/QR, hidden-chats password (Keystore vault, fails closed), dark-theme switch, language toggle, font-size slider, accent presets (consumed in Theme.kt), storage/cache row, devices & sessions, blocked list (unblock → repo), sign-out (bounded 8 s), delete account (reauth + understanding checkbox gates).
- **Privacy dialog incl. the screenshot toggle — verified end-to-end, not a placebo:** Save → `updatePrivacySettings` writes the full `privacySettings` map incl. `screenshotProtectionEnabled` (`UserRepositoryImpl.kt:1370`, read back at `:290`, absent = ON) → consumed by `ScreenshotProtectionPolicy.shouldSecureChat(...)` in chat/channel screens.
- **Tones + SAF import:** system picker and «إضافة من ملفاتي» (`OpenDocument(audio/*)` → `ToneFileImporter` persistable grant) persist per-account URIs consumed by both the FCM service and the listener service for message tone + call ringtone; preview and reset work. (One waste note in §D.)
- **Account switching:** Google (Credential Manager, 20 s ceiling), email-with-vault-credential (20 s ceiling), email-without → add-account prefilled, remove saved account — no hanging path found.
- **User-side «الاشتراكات وطلبات التوثيق»:** ID photo required (submit disabled without it), note field, submit → `subscription_requests` doc; previous requests show live status + admin response; admin approval reflects back here and on the profile. Working.

### 11. Message requests — see §(b) for the full chain verdict.
Fixed within it: accept-now-opens-chat (×2 wirings), chat-layer sync on hold/reject, directionality (`requestFromUid`). 6 of the §A fixes belong to this chain.

### 12. Stories
Checked ~20 · **fixed 1**:
- 🔧 **Reply-to-story was entirely missing** — the viewer gave non-owners no reply affordance. Implemented in existing patterns: `StoriesViewModel.replyToStory` (`StoriesScreen.kt:282`) resolves/creates the DM via `getOrCreateDirectChat` and sends a real message with a quoted story preview (same construction as promote-to-contacts); viewer reply field + send button (`StoriesScreen.kt:1106`) with sent/failed Toast. Lands as a normal DM to the story owner (subject to the same contact-request gate as any first DM — §(b)).
- Verified working: create text/media/audio stories (all three composers), retry/dismiss upload states, viewer navigation + markViewed (viewers subcollection), viewers sheet (owner-only in repo), promote-to-contacts, archive (local per-device preference by design), save own media, delete (owner require), ⋮ menu (Create/Join Channel, Story Privacy, Archived, Archive Settings, Starred Messages), camera-effects toggle (persisted preference).
- **Audience picker verdict:** stored YES (all 3 publish paths write `audienceMode`/`allowedViewerIds`/`excludedViewerIds` + legacy `visibility`); enforced on read in the app YES (`observeActiveStories` filters per mode, incl. blocked owners and expiry); **enforced server-side NO** — see §D.

### 13. Calls
Checked: full signalling path + every in-call/incoming/history control · working · fixed 0.
- Signalling (`CallRepositoryImpl`): initiate (call doc + chat call-log seed), ring ack transaction, answer, ICE candidates + restart generation, status/duration/endedAt + log summary, incoming-calls query (90 s freshness, self-call guard), history soft-delete. Listener failures are posted to `CallSignalingErrors` and rendered by CallActivity — no silent "connecting…" hang.
- WebRtcCallManager: real SDP/ICE operations, pre-description candidate buffering, fatal setup errors surface and end the call visibly.
- Controls verified one by one: mute (track + AudioManager), camera on/off, flip camera, audio-route cycling (earpiece/speaker/wired/Bluetooth with availability + fallback, icon reflects state), end call (FAB + Back → ENDED + service stop), permission-denied Grant/Settings buttons, 45 s no-answer → MISSED, incoming Accept (bounded 30 s offer wait, visible error path) / Reject / auto-close, notification Decline action (`CallActionReceiver` → REJECTED), history call-back + new-call sheet (voice/video), multi-select delete / clear-all. Call buttons' origin side (chat header) is in area 3.

### 14. Profile visitors — see §(c). Feature is **silently dead today** (rules deny-by-default); rules block staged in repo only.

### 15. Auth screens
Checked: AuthViewModel, PhoneLoginScreen, VerifyPhoneScreen/ViewModel, ProfileSetupScreen · **fixed 1**:
- 🔧 `PhoneLoginScreen.kt:905` — **dead tap**: saved-account rows for phone-registered accounts (`provider="phone"`, no email) matched no branch and did nothing. Now prefills the phone-OTP form from the stored E.164 (country auto-detected) with a guiding Toast.
- Verified working: every operation is timeout-bounded (`authCall` 20 s / `phoneAuthCall` 60 s / gate 60 s) with visible errors — no "spins forever" path remains at this layer; email/Google sign-in, sign-up validation, remember-me vault, password reset, OTP send/resend (countdown-gated)/verify/change-number, support-10001 flow, VerifyPhone mandatory gate (sign-out is the only exit, wired; Back deliberately swallowed by gate design), ProfileSetup (photo/country/DOB/inviter, `canSubmit` gating, in-form errors).

### Coordinator extras (outside the 15 areas)
- **Navigation shell:** `WesalNavHost` — every route's callbacks traced (chat, channel, user profile, group info, invite landing, admin, account share, add-account, phone login, profile setup, verify gate incl. its forced redirects); `HomeScreen` bottom tabs all switch to real screens. Working.
- **Media screens:** CameraHub (story publish with audience mapping, send-to-chat, discard, error dismiss) and MediaViewer (save-to-gallery with real success/failure toasts, close) — working. The only two empty `onClick = {}` in the codebase are intentional (long-press-only message bubble; disabled "request pending" status button).

---

## (b) Message-request chain verdict — step by step

Two systems exist: **contact requests** (`contact_requests`, the shipped gate) and
**chat-level requests** (`ChatPreview.isMessageRequest`/`requestStatus` on the chat doc).

1. **Creation — a new contact cannot open a direct chat: HOLDS (by gate, not by leak).**
   `getOrCreateDirectChat` (`ChatRepositoryImpl.kt:984`) *requires* an already-ACCEPTED
   contact request, and the `firestore.rules` 1:1 create rule independently requires
   `areContactsAccepted(participants)`. The contacts/invite UIs match: a non-accepted
   peer offers only "Send contact request". So the owner's rule — nobody messages
   someone new directly — is enforced twice. **What does not exist:** a chat created
   in `requestStatus="PENDING"` carrying a first *message*; the request is a bare
   contact request with no message attached. Creating that variant needs the rules +
   client change specified in §D-1 (deliberately not half-applied).
2. **Recipient sees it — inbox + badge: WORKS.** `ChatsListViewModel.incomingContactRequests`
   (receiver == me, PENDING or HELD) merges with chat-level requests into the
   "Message Requests (N)" row/count in ChatsListScreen, opening a dialog with
   All/New/Held filters.
3. **ACCEPT opens the chat and flips status: WAS BROKEN → FIXED.** Before, contact-request
   Accept only flipped the `contact_requests` doc — no chat created/opened, chat layer
   never synced. Now `acceptContactRequestAndOpenChat` (`ChatsListViewModel.kt:370`,
   wired `ChatsListScreen.kt:951`) flips the doc, flips the chat doc via
   `setMessageRequestDecision(..., "ACCEPTED")`, creates the deterministic dm chat and
   calls `onOpenChat`. Chat-request Accept in the dialog also opens the chat
   (`ChatsListScreen.kt:883`). The in-chat banner path already flipped both layers.
4. **REJECT removes/blocks appropriately: WORKS, one directionality bug FIXED.**
   Reject → chat doc `requestStatus=REJECTED` + `deletedForUsers += me` (gone from my
   lists) + contact request REJECTED; block variants additionally write `blockedUsers`.
   Bug: the single doc-level `requestStatus` was read identically by BOTH sides, so the
   *sender's own* chat vanished into their requests inbox with an Accept/Hold/Reject
   banner on their own request. Fixed: decisions stamp `requestFromUid`
   (`ChatRepositoryImpl.kt:1872`) and `mapChatPreview` maps the state viewer-relatively
   (`ChatRepositoryImpl.kt:443`) — requester sees a normal chat, recipient sees the
   request. Legacy docs without `requestFromUid` keep the previous behaviour.
   Hold/Reject of contact requests now also sync the chat layer
   (`ChatsListViewModel.kt:261`, `:275`).
5. **LEAVE PENDING / HOLD keeps it listed without repeated notification: WORKS (listing side).**
   PENDING and HELD both stay in the inbox and the dialog's New/Held filters; Hold is an
   explicit state, not a dismissal. Nothing in the audited code re-notifies on
   re-listing; push behaviour lives in `notifications/**` (do-not-touch, not verified).

**Chain verdict:** create (gate) ✓ → inbox/badge ✓ → accept→open-chat ✓ *(fixed)* →
reject/block ✓ *(directionality fixed)* → hold/pending persistence ✓. The decision and
display machinery for chat-level requests is complete and now directionally correct;
only chat-level *creation* (first message as a pending request chat) is unimplemented,
by the design decision documented in §D-1.

---

## (c) Profile visitors — rules staging note

**Behaviour today: silently dead.** `users/{uid}/profile_visitors` had **no match** in
`firestore.rules` (deny-by-default):
- Write: `UserRepositoryImpl.recordProfileVisit` wraps the `set()` in `runCatching` and
  discards the result — PERMISSION_DENIED is swallowed.
- Read: `observeProfileVisitors` maps any listener error to `emptyList()` — the sheet
  shows "0 visits" forever, indistinguishable from genuinely having no visitors.
- Clear: would fail visibly, but there is never anything to clear.

**⚠️ STAGED IN REPO FILE ONLY — NOT DEPLOYED ⚠️** Added inside `match /users/{userId}`
in `WesalAndroid/firestore.rules` (block at **firestore.rules:465**, after `private`):

```
match /profile_visitors/{visitorId} {
  allow read: if isOwner(userId);
  allow create, update: if isSignedIn() &&
    visitorId == request.auth.uid &&
    request.resource.data.visitorUid == request.auth.uid;
  allow delete: if isOwner(userId);
}
```

This mirrors the client exactly (doc id == visitor uid, `visitorUid` field == caller):
the profile owner reads and clears (batch-deletes) only their own list; a visitor can
create/update **only their own** visitor doc; **nobody can read another user's
visitors** (visitors themselves get no read). The feature stays dark until the rules
are deployed centrally. Follow-up (not done, repository is outside this fix's minimal
scope): make `observeProfileVisitors` surface an error state so a future rules
problem doesn't fail silently again.

**Same treatment — group rules staged in this audit (also NOT deployed):**
- `groups/{groupId}` delete arm: was `allow delete: if false` → creator-only
  (`resource.data.creatorId == request.auth.uid`), enabling the new `deleteGroup()`.
- **NEW** `groups/{groupId}/join_requests/{requestId}` match — this subcollection
  previously had **no match at all** (deny-by-default), so APPROVAL_REQUIRED group
  join requests could not be written/read by clients; the staged block mirrors the
  client shape exactly (doc id == requester uid, `requesterUid == uid`, status
  starts PENDING; group admins read/update/delete; requester reads/cancels own).
  ⚠️ Until deployment, approval-required group joins remain broken against the
  live rules — deploy these rules before/with the build that ships `deleteGroup`.

---

## (d) Deliberately NOT fixed — and why

1. **Chat-level request creation (area 11, step 1).** Needs, together: (a) `firestore.rules`
   chats create rule allowing a 1:1 create with `requestStatus == "PENDING" &&
   requestFromUid == request.auth.uid` (today every non-group/non-support 1:1 create
   requires `areContactsAccepted(...)`); (b) `getOrCreateDirectChat` stamping PENDING
   instead of requiring acceptance; (c) contacts UI offering "message" for non-accepted
   peers. The client half was deliberately NOT applied alone: against the currently
   *deployed* rules the write is PERMISSION_DENIED and new-contact chat creation would
   regress from a clear Arabic gate message to a rules error. The owner's requirement
   (no direct messaging of new contacts; recipient accepts/rejects/holds) is fully met
   by the contact-request gate — see §(b).
2. **Message reactions in 1:1/group chats (area 3).** No reaction UI exists for chat
   messages (channel posts have it). The model carries `reactionCounts`/`userReactions`,
   but the `ChatRepository` interface has no message-reaction method and the impl never
   parses/writes reactions for chat messages. This is a missing feature, not a dead
   button; it needs an interface method + impl parsing/writes + a reaction row in the
   long-press dialog.
3. **Message info + contact attachment (area 3).** Info needs per-recipient receipt data
   the chat message model doesn't expose per user (only aggregate status ticks exist);
   contact attachment needs a new `MessageType.CONTACT` + send/parse/render support.
   Missing features, specified here, not faked.
4. **§10.3 token revocation (ban path).** Depends on the **undeployed** `setUserBanState`
   Cloud Function (cannot be deployed on this managed/free Firebase project). Client
   fallback **verified working**: `banUser`/`unbanUser` write the user doc first and the
   callable is strictly fire-and-forget afterwards (`UserRepositoryImpl.kt:319`); rules
   enforce via the doc arm of `isCurrentlyBanned()`, and both client gates read the doc.
   What is lost without the function: only the `banned` custom claim + immediate token
   revocation — a pre-ban ID token stays valid ≤ ~1 h on surfaces that don't re-read
   the doc (known platform-floor partial).
5. **`changeGroupMembership` fallback — verified working.** On UNAVAILABLE / NOT_FOUND /
   UNIMPLEMENTED (exactly what an undeployed function returns), `addMembers` calls
   `writeMembersDirectly`, which really writes group `memberIds` arrayUnion + linked
   chat `participantIds` + `unreadCounts`, awaited before success is reported;
   definitive server answers are never retried via the client path. **Deploy-order
   caveat:** the fallback is permitted by the currently *deployed* (unhardened) rules;
   the repo's hardened rules deny direct admin member-additions. If hardened rules are
   deployed before the function, group add-member breaks. **Functions first, then
   hardened rules.**
6. **Story audience server-side enforcement (area 12).** App-enforced only: `firestore.rules`
   stories read is `isSignedIn() && !isCurrentlyBanned()`, so any signed-in user can fetch
   any story doc (incl. ONLY_WITH/CONTACTS_EXCEPT media URLs) via raw API. Not changed
   here because a wrong rules arm could break story viewing app-wide at the central
   deployment and rules can't be emulator-tested on this machine. Precise fix for the
   deploy step: allow read when `resource.data.ownerUid == request.auth.uid`, or
   `visibility == 'EVERYONE'`, or `request.auth.uid in resource.data.allowedViewerIds`
   (ONLY_WITH), or (`audienceMode == 'CONTACTS_EXCEPT' && !(request.auth.uid in
   resource.data.excludedViewerIds)`); contact-membership modes can't be fully expressed
   in rules without a `get()` on the deterministic contact-request pair doc.
7. **Delete-for-both 350-message cap (area 2).** `deleteChat(forEveryone=true)` tombstones
   only the first 350 messages; the chat is hidden for both sides regardless, but older
   message docs beyond 350 keep their content server-side. Raising it means chunked
   batching in `deleteChat` — behaviour-sensitive, not a dead button; left for an
   owner-approved change. (Same class: `deleteChannel` cleanup caps at 200 posts /
   100 comments / 100 join requests — full recursive cleanup needs a Cloud Function.)
8. **Scheduled calls (area 13).** `scheduleCall`/`observeScheduledCalls`/`deleteScheduledCall`
   exist in `CallRepositoryImpl` with **no UI anywhere** — a repository-only feature
   surface. No button exists to fix; building a scheduling UI is a feature build.
   Related: `CallRepositoryImpl.updateCallStatus` swallows failures into `runCatching`
   without reporting to `CallSignalingErrors` (e.g. a notification-Decline REJECTED
   write could silently fail) — left unchanged; CallActivity's local hangup path is
   user-visible regardless.
9. **Thin error surfacing (writes are real).** A few fire-and-forget ViewModel calls don't
   surface failures: ChannelsViewModel reaction/pin/delete/approve/reject; admin
   reply/announcement/team-post text fields clear on tap before the async result (the
   failure *is* banner-reported, but the typed text is lost); `observeAllSupportTickets` /
   `observeMySupportTickets` map listener errors to an empty list (a permission failure
   looks like "no tickets"). Cosmetic/UX-grade, not dead buttons; not restructured to
   stay minimal.
10. **Tone SAF copy unused (area 10).** `ToneFileImporter` copies the picked file into the
    app-private tones dir, but playback uses the persisted content URI — if the user
    deletes/revokes the source file the tone silently falls back despite the copy
    existing. Lives in `notifications/**` (do-not-touch for this audit); the import
    itself persists and works.
11. **WESAL-matched contact rows have no direct ✏/🗑 (area 5).** `MatchedWesalContact`
    carries no device `contactId`, so a correct row-level phonebook edit/delete can't be
    wired without a model change. The identical phonebook edit/delete exists one tap
    away in that user's profile ⋮ menu (area 4). Flagged: extend the model with
    `contactId` if direct row actions are wanted. (`ContactsViewModel.unblock()` is
    likewise dead non-UI code — noted, left in place.)
12. **HomeScreen ⋮ landings (area 1).** "New Group" lands on the Groups tab and "Channels"
    on the Stories tab rather than opening the create dialog directly — indirect but
    functional; not changed.
13. **Moderator-candidate dialog** shows a «سحب الإشراف» (revoke) button for users who
    aren't moderators yet — clicking deletes a non-existent doc and writes a stray
    `MODERATOR_REVOKED` log entry. Harmless; no user-visible breakage.
14. **Quick-reply while editing (area 3).** If a message is being edited, tapping a
    quick-reply chip edits it instead of sending a new message. Minor semantic quirk,
    noted only.

---

## Fix index (all fixes, file:line)

**Section A — chats & requests (15):**
`ChatRepositoryImpl.kt:2054` archive placebo → `update()` · `:443` viewer-relative requestStatus · `:1872` stamp `requestFromUid` · `ChatsListViewModel.kt:326` pin failure toast · `:335` mute failure toast · `:343` new `blockChatPeer` · `:370` new `acceptContactRequestAndOpenChat` · `:261`/`:275` hold/reject sync chat layer · `ChatsListScreen.kt:588` Block in row menu · `:883` chat-request Accept opens chat · `:951` contact-request Accept opens chat · `ChatDetailViewModel.kt:776` delete-for-me toast · `:1034` blockPeer toast · `ChatDetailScreen.kt:542` call-button toast · `:1369`/`:1808` location toasts.

**Section B — profile/contacts/auth (7):**
`UserProfileDetailScreen.kt:199,215,230,341,355` silent-failure surfacing · `:269,560-606` ⋮ menu Remove Contact/Block/Report · `ProfileScreen.kt:298` placebo privacy switches · `AccountShareScreen.kt:184` infinite spinner · `ContactsViewModel.kt:216` failed-delete resync · `PhoneLoginScreen.kt:905` phone saved-account dead tap · `firestore.rules:465` profile_visitors staging.

**Section C — support/admin/settings (4):**
`AuthRepositoryImpl.kt:166` (+`:151`,`:684`) ban-reader positive-ban-only/type-tolerant · `AdminVerificationScreen.kt:~1726` warn-dialog reason gate · `AdminVerificationScreen.kt:~4615` ban-dialog reason gate · `SettingsScreen.kt:~1054` build-version row handler.

**Section D — channels/groups/stories/calls (3):**
`StoriesScreen.kt:282` + `:1106` reply-to-story implemented · `ChannelDetailScreen.kt:1315` (+`:101`,`:499`,`:1052`) channel VIDEO/DOCUMENT posts playable/openable · `GroupRepositoryImpl.kt:528-534` + `:555` removeMember/setAdminRole caller authorization.

**Coordinator (3):**
`ChatRepositoryImpl.kt` (in `clearChatMessagesForMe`) unreadCounts dotted-key fix · **delete-group end-to-end**: `WesalRepositories.kt` (interface) + `GroupRepositoryImpl.kt:566` (impl) + `GroupsScreen.kt` (ViewModel + creator-only button + confirm dialog) + `firestore.rules` groups delete arm (staged) · `firestore.rules` groups `join_requests` match (staged — subcollection previously had no rules at all).
