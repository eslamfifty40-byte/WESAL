# FIXLOG — Round 9 (2026-11-27)

Owner reports from r8 device testing (15:01–15:18), items 1–10. One commit, `WesalAndroid/` only.
Static verification for every item: full-file reads of the touched code paths, brace/paren
balance deltas vs HEAD (all balanced), import/scope greps. No local JVM/Android SDK on this
VM — compile + unit tests run in GitHub Actions (see the commit's CI run).

---

## Item 1 — Phone-number privacy ("مش عايز رقم تليفوني يبقى ظاهر للناس")

Rule applied: a phone number renders ONLY for its owner. Changed surfaces:

1. `profile/UserProfileDetailScreen.kt` — Public Info Card: the phone label+value rows
   were REMOVED entirely (no masked placeholder; the card now starts with birth date/bio).
2. `profile/UserProfileDetailScreen.kt` — Edit Phonebook dialog: the phone field no longer
   prefills from `target.phoneNumber` (starts empty; a blank fails the upsert validation
   honestly instead of leaking the number into an editable field).
3. `admin/AdminVerificationScreen.kt` (~line 1644) — the «رقم الهاتف الحقيقي» line in the
   admin user-inspect dialog was replaced with a verification-STATUS-only line
   («توثيق الهاتف»: موثّق ✓ / غير موثّق). Even admins no longer see the raw number here.

Audited and intentionally UNCHANGED: the owner's own Profile/Settings number views and the
verification flows; the saved-accounts switcher (own accounts only); device-phonebook rows
in Contacts (the viewer's OWN address-book data, not a WESAL account number);
`deletePhonebookContact(target.phoneNumber)` (internal lookup key, never rendered); the
bulk-invite message text (name + @publicId + link — no number); AccountShareScreen (public
ID only); `UserRepositoryImpl` hidePhoneNumber (a discovery gate, not a display);
ChatDetail/Groups/channels/calls/stories (no phone rendering exists). `strings.phoneHiddenValue`
is now unused and was left in place deliberately (minimal churn).

## Item 2 — Assistant placement (Meta-AI-style floating button)

`chat/ChatsListScreen.kt`:
- The pinned «مساعد وِصال» row + divider were REMOVED from the static header.
- New floating stack in the root Box: `Column(align(BottomEnd).padding(16.dp), spacedBy(16.dp))`
  with a 48.dp circular assistant button (crash-safe `R.mipmap.ic_launcher_foreground`,
  CircleShape clip, verified-badge dot at BottomEnd) directly ABOVE the unchanged emerald
  new-chat FAB; tapping reuses the existing `onOpenAssistant` navigation. It renders
  regardless of chat count/search/hidden-chats lock state, exactly as the pinned row did.
- SnackbarHost bottom padding raised 84.dp → 144.dp to clear the taller stack.

## Item 3 — Contacts «الإعدادات» button wrap → part of Item 6

`contacts/NewChatContactsScreen.kt` (matching card): Row is `fillMaxWidth`; the green
«السماح بمطابقة جهات الاتصال» Button takes `Modifier.weight(1f)` (measured AFTER the
unweighted button) with its label at maxLines=1/Ellipsis; the «الإعدادات» OutlinedButton
keeps its intrinsic width with maxLines=1, softWrap=false. The card holds only these two
buttons; neither can wrap mid-word now.

## Item 4 (REVISED) — «تأكيد الرقم» IS the WhatsApp handoff (owner's own design, 15:16/15:18)

Root cause (verified from Zavu logs): Meta error 131047 — free-form WhatsApp codes only
deliver inside the 24h window opened when the USER messages the business number
+201013545227 first. The first implementation (a separate explanatory step block) was
SUPERSEDED by the owner's design: no separate step — the primary number-confirm button
itself carries the hidden «ابدأ».

Implementation (`presentation/components/WesalComponents.kt`):
- `rememberWhatsAppOtpHandoff(onSendCode)`: returns the trigger for the primary button.
  Pressing it arms a one-shot flag and opens `Constants.WHATSAPP_OTP_WINDOW_URL`
  (https://wa.me/201013545227?text=%D8%A7%D8%A8%D8%AF%D8%A3 — conversation + «ابدأ»
  prefilled, ZERO typing). A `LifecycleEventObserver` fires the pending code request
  exactly once on the next ON_RESUME (guarded by the armed flag — unrelated resumes
  never send). If WhatsApp cannot be opened at all, the code request fires immediately
  instead of stranding the user.
- `WhatsAppOtpHandoffHint()`: the single short hint line under the button.
- `WhatsAppOtpManualFallback()`: visible «إرسال الكود مباشرة» fallback for anyone who
  skips the WhatsApp trip (e.g. window already open from an earlier message).
- The old `WhatsAppOtpWindowStep` composable was deleted; no references remain.

Surfaces rewired (primary button relabelled «تأكيد الرقم» / "Confirm Number",
maxLines=1, softWrap=false):
- `authentication/VerifyPhoneScreen.kt` (the mandatory gate): step-0 button = handoff
  (was «ابعت الكود»); step-1 verify button unchanged; resend stays a direct send (the
  window is already open by then); hint + manual fallback under the step-0 button.
- `profile/ProfileScreen.kt` (in-profile verify): the phone card's primary button
  (was «حفظ الرقم») = handoff; on return, `updateCountryPhone` fires with the CURRENT
  field values (save + OTP send). Hint + manual fallback shown while step == 0.
  Known minor behaviour: re-confirming an already-verified identical number still takes
  the WhatsApp trip, then simply re-saves on return (no code is sent in that path).
- `authentication/PhoneLoginScreen.kt`: same pattern on its number-entry button for
  consistency; resend stays direct.

Send-code flows themselves are unchanged after the handoff.

## Item 5 — Calls: identity / ringtone / audio (owner live test between 10001/10002)

Full-path audit: `WesalListenerService`, `IncomingCallActivity`, `CallActivity`,
`WebRtcCallManager`, `CallActionReceiver`, `CallForegroundService`, `ToneChannels`,
`WesalFirebaseMessagingService` (call path), `CallRepositoryImpl`, WesalApplication
channel creation, MainActivity incoming-call effect, manifest entries.

### PROVEN defects — fixed

1. **Blank callerName stamped at source** — `data/repository/CallRepositoryImpl.kt`
   `initiateCall`: `displayName?.ifBlank { callerHandle } ?: "WESAL User"` produced an
   EMPTY callerName when displayName was blank AND publicId was blank, and every callee
   surface then rendered an empty identity. Fixed with a stepwise non-blank fallback
   (displayName → @publicId → "WESAL User") computed before the doc is written.
2. **Present-but-blank intent extra rendered empty** — `calls/IncomingCallActivity.kt`:
   `getStringExtra(EXTRA_CALLER_NAME) ?: "WESAL User"` only covered a MISSING extra.
   Now `?.takeIf { it.isNotBlank() } ?: "WESAL User"`. Same hole fixed for
   EXTRA_PEER_NAME in `calls/CallActivity.kt`.
3. **Listener never resolved a blank caller name** — `notifications/WesalListenerService.kt`
   `handleCallsSnapshot`: when the call doc's callerName is blank, the name is now
   resolved from the caller's user doc via the existing cached `resolveUserName()`
   (the same lookup chat notifications use) before the ringing notification is posted;
   seen-call marking stays synchronous.

### Audited and found SOUND (no change invented)

- Ringtone: channels are created in `WesalApplication.onCreate` — `CHANNEL_CALLS`
  (silent BY DESIGN; IncomingCallActivity itself plays the per-account ringtone,
  looping, USAGE_NOTIFICATION_RINGTONE, + vibration) and `CHANNEL_CALLS_AUDIBLE`
  (IMPORTANCE_HIGH + default ringtone) for the no-full-screen-intent fallback;
  per-tone channels via ToneChannels use one consistent id formula on both paths.
  Answer/decline actions are wired (answer → CallActivity incoming-answer intent;
  decline → CallActionReceiver → REJECTED). `notificationsCalls` defaults ON.
  No provable code defect explains a silent ring — remaining causes are device state
  (silent/DND suppresses the ringtone stream; full-screen-intent grant state).
- Media: WebRtcCallManager builds ICE from 2 Google STUN + the TURN entry from
  BuildConfig (TurnUrlParser-normalized, username/credential applied when present);
  there is NO STUN-only path when TURN is configured. Local audio track is created,
  enabled, and added; MODE_IN_COMMUNICATION + voice-communication audio focus +
  setCommunicationDevice routing (BT > wired > speaker-for-video > earpiece) are set;
  mic/camera permission is gated before session start; answer/candidate exchange is
  symmetric. Signaling and media are statically coherent.

### OWNER-SIDE verification (not checkable from code — NO code change made for it)

"No audio after answering" is most consistent with **TURN credential validity**: with
stale/invalid credentials the TURN URLs still parse (so `turnConfigured == true` and the
in-call "no TURN" hint stays hidden) but ICE fails across NATs and the call connects
signaling-only. The screenshot-exposed TURN credentials were slated for rotation +
GitHub-secret update in earlier rounds and that is STILL outstanding. Rotate the TURN
credentials and update the `WESAL_TURN_*` repo secrets, then retest — if audio still
fails with fresh credentials, that is a new, reproducible defect to chase.

## Item 6 — No broken text anywhere ("مش عايز أي كتابة تبقى مكسورة في البرنامج")

Rule applied app-wide: labels render on ONE line at natural width; rows that cannot fit
are restructured (stacked), never squeezed. Fixed surfaces:

1. `profile/ProfileScreen.kt` — the owner's screenshot case: the OTP actions row
   («تأكيد الكود» / «إعادة إرسال» / «تغيير الرقم» in one row, the confirm label stacked
   letter-by-letter) is now: «تأكيد الكود» full-width primary; «إعادة إرسال» +
   «تغيير الرقم» on a second row (weight 1f each); all labels maxLines=1, softWrap=false.
2. `contacts/NewChatContactsScreen.kt` — the contacts matching card (Item 3 above).
3. `admin/AdminVerificationScreen.kt` — inspect-dialog first action row: «إطار/أيقونة/نيون»
   cannot fit a half-width button → «التوثيق» + «إطار/أيقونة/نيون» stacked full-width.
4. `admin/AdminVerificationScreen.kt` — welcome-message editor: «حفظ التعديل» +
   «إرسال رسالة تجريبية لنفسي» (25 chars) stacked full-width.
5. `admin/AdminVerificationScreen.kt` — global-appearance actions: «استعادة الافتراضي» +
   «حفظ وتطبيق للجميع» (~17 chars each, borderline at half width) stacked full-width.
6. `profile/UserProfileDetailScreen.kt` — accept/reject request buttons gained
   softWrap=false (already maxLines=1).
7. New/relabeled buttons from Items 4/10 («تأكيد الرقم» ×3 surfaces, assistant clear
   dialog) all carry maxLines=1, softWrap=false.

Audited and found SAFE (no change): UserProfileDetail مراسلة/اتصال/فيديو trio (short
labels, no-wrap already set); ChatDetail + ChatsList request bars (قبول/تعليق/رفض);
ChannelDetail نسخ/مشاركة pair; GroupsScreen تجديد الرابط/رابط الدعوة pair; AccountShare
نسخ المعرّف/نسخ الرابط pair; CropActivity action rows (weighted + intrinsic pattern);
CallHistory selection bar; Settings delete-account dialog; Stories share sheet;
contacts bulk-invite bar (natural-width TextButtons). AlertDialog confirm/dismiss
buttons are framework-laid-out and wrap to a column when needed.

## Item 7 — Avatar photo change: WYSIWYG + save reliability + reference geometry

Owner: "قصيتها — ما طلعتش زي ما أنا قاصص، ولما ضفتها ما اتحفظتش/ما اتظبطتش".

### (a) WYSIWYG — PROVEN defect and fix

**Defect**: `crop/CropActivity.kt` export cropped the exact viewport region the user
framed (zoom/offset baked into left/top/srcW/srcH) — but for a background-removed
avatar it then TRIMMED the result to the person's alpha bounds before scaling. The
saved asset was therefore person-tight, and `WesalAvatar`'s bounds fit
(`FramedCutoutLayout`) re-anchored it with fixed math (bottom-anchor + head clearance),
erasing the user's framing entirely. The preview dialog compounded it: it showed the
raw file in a plain circle (ContentScale.Crop), not the framed rendering.

**Fix** (manual framing is detected, baked, persisted, and honored; auto-fit remains
for everyone who did NOT manually adjust):
- `CropActivity`: `userFramed = zoomLevel != 1f || offset != Offset.Zero` at export.
  For a user-framed cutout the alpha TRIM IS SKIPPED — the exact viewport composition
  is scaled to the 640×640 square. Result carries the new `EXTRA_USER_FRAMED`
  (`AvatarCropHelper.isUserFramed`).
- Persistence: `WesalUser.photoUserFramed` (+ mapper in `UserRepositoryImpl`);
  `updateProfileImages(photoUri, coverUri, photoUserFramed)` stamps it with every new
  avatar (any other new photo resets it via both save paths); ProfileScreen threads
  the crop verdict → preview state → `saveImages(..., userFramed)`.
- Renderer: `WesalAvatar(isUserFramed)` — when true, the framed-cutout path and the
  bounds transform are gated OFF; the baked square renders through the normal-photo
  branch (square source into the aperture disc = exact fit, frame-coloured glow disc
  behind its transparent margins) — pixel-for-pixel the editor composition. Threaded
  at all WesalUser-based call sites (Profile, Settings card, UserProfileDetail,
  Contacts ×2, Groups members, Channel moderators, Stories ×2, InviteLanding,
  AccountShare, Admin ×4). Chat-list/chat-detail PEER avatars are not threaded (the
  chat doc carries no such field — a peer's user-framed photo there still gets the
  standard bounds fit; documented limitation, photo is never lost).
- Preview: `AvatarPreviewConfirmDialog` now renders the REAL framed avatar
  (WesalAvatar with the owner's current frame + the pending cutout/user-framed flags)
  when a frame is worn — what he approves is what the frame will show. Unframed
  previews keep the plain circle.

### (b) Save reliability — audit result: the path is sound; one real trap fixed

`UserRepositoryImpl.updateProfileImages` awaits the Storage upload (the upload helper
THROWS the real exception on failure — the old base64 fallback was removed in round 4),
checks the result non-blank, writes Firestore with await, then READS BACK from the
server and verifies photoUrl/coverUrl match before reporting success. ProfileScreen's
`saveImages` checks connectivity first and surfaces failures as a visible Arabic error
(«لم يتم حفظ الصورة: …»); on error the local preview is dropped so the screen never
shows an unsaved photo. No fire-and-forget or swallowed exception exists in this path.
**Trap fixed**: after a SUCCESSFUL preview-confirm save, the local crop Uri lingered
in `selectedAvatarUri`, so pressing the main profile «حفظ» afterwards re-uploaded the
same file through the full-profile path — which also reset the framing verdict.
The local previews are now cleared on any completed save (success or failure).

### (c) Reference geometry (owner's definitive composite, 2026-11-27 15:11)

Measured/estimated on `167172_22_q7ed.jpg` (1536×1536) against the crest aperture the
app already ships (centre Y 0.396, diameter 0.496 → aperture top 0.148, bottom 0.644
of the height):
- Reference: hair top ≈ 0.16 of height → head-top offset ≈ **0.02–0.04 of the aperture**
  below its top inner edge. Figure bottom (torso continuing behind shield/ADMIN
  plaque) ≈ 0.75–0.78 → bottom overflow ≈ **0.21–0.27 of the aperture**. Total figure
  height ≈ **1.22 × aperture**. Shoulders span most of the ring's width; wings/lions
  flank OUTSIDE the person; only the bottom plaque zone overlaps the body.
- Shipped before round 9: clearance 0.10 / overflow 0.25 / height 1.15× — the figure
  sat ~0.07×aperture too LOW with a visible glow gap above the hair (the owner's
  "أبعاد الصورة مش متظبطة" complaint).
- Shipped now: `FramedCutoutLayout.HEAD_CLEARANCE_APERTURE_FRACTION` 0.10 → **0.03**
  (reference value; crown stays above the ring's top edge, hair just inside it);
  overflow already matched the reference and is unchanged at 0.25; total height is
  now 1.22×aperture = the reference split. NOTE: 0.10 was the owner's own earlier
  zoom-check demand ("never touch the hair") — the 15:11 definitive reference
  supersedes it; flagged here so it can be reverted if he prefers the larger gap.
  `FramedCutoutLayoutTest` derives its expectations from the constants (updated
  comments only) and still pins bottom-anchor, head-inside, width-cap, and the
  crown-sliver invariants.

## Item 8 — Contacts discovery ("سجلت أرقام ما ظهرتش معايا وهي أصلاً مسجلة")

Pipeline audited end-to-end: PhoneContactsHelper (device numbers → candidates →
hashes) → ContactsViewModel.syncDeviceContacts → UserRepositoryImpl.findUsersByPhoneHashes
(Supabase `verified_phones` registry primary; legacy Firestore phoneHash /
phone_uniqueness fallback) → matched/unmatched split.

**Normalization — audited, NO defect**: device numbers go through
`PhoneUtils.normalizePhoneCandidates`/`normalizeToE164`, which map 01xxxxxxxxx,
+20…, 0020…, spaced/dashed forms to the same canonical E.164 the backend uses, and
`sha256Hash` is byte-identical to the backend's (pinned by `PhoneHashContractTest`
against independent reference digests, incl. both of the owner's numbers). The
registry read (SupabasePhoneClient) is a plain PostgREST `in.(…)` query over hex
hashes; failures return null and engage the Firestore fallback, and a total failure
throws a visible Arabic error instead of an empty list.

**PROVEN defect — fixed (two layers)**: the SECONDARY ADMIN (numericId 10002 — the
owner's own second account) was hard-excluded from discovery:
- `UserRepositoryImpl.considerUserDoc` dropped any doc with numericId 10002 or the
  secondary-admin email, so NO account could ever discover it by number;
- `ContactsViewModel` repeated the exclusion, sending a matched 10002 contact to
  NEITHER the «على وصال» list nor the invite list — it simply vanished.
Both exclusions are removed. The repository still excludes only the current user
themself (by uid), plus the standing privacy/ban/hidden filters — so the owner's
10001 ⇄ 10002 pair now discovers each other whenever the number sits in the phone
book and is verified. The number itself is never displayed (Item 1).
Debug surfacing added (DEBUG builds, logcat): `PhoneHashLookup` (requested/matched/
failed chunks) in the repository and `ContactsSync` (device/hashes/matched counts)
in the ViewModel — a mismatch is no longer silent.

Honest product rules that remain (NOT defects): only WESAL-**verified** numbers can
appear — a number registered on WhatsApp alone cannot be detected (no API exists;
platform limit). A user who turned ON «إخفاء رقم الهاتف» is undiscoverable by design
(its subtitle promises exactly that: "لن يظهر رقمك للآخرين أو في البحث").

## Item 9 — Cover photo: COMPLETE, not cropped (supersedes round 7)

Owner: "صورة الغلاف طالعة مش مظبوطة خالص، عايز أخليها كاملة ما يبقاش مقصوصة كده".
This SUPERSEDES his round-7 instruction (Crop fill); his round-7 rejection of the
blurred ghost copy still stands and is unchanged.

- `profile/ProfileScreen.kt` header cover: ContentScale.Crop/TopCenter →
  **ContentScale.Fit** over the band's existing solid `surfaceElevated` backdrop.
- `profile/UserProfileDetailScreen.kt` cover: → **ContentScale.Fit** over the band's
  existing palette gradient backdrop; the fullscreen tap is unchanged.
- `settings/SettingsScreen.kt` card cover: → **ContentScale.Fit**, and the band Box
  gained a solid `surfaceElevated` background so leftover space is a clean solid
  tone (this site previously had no backdrop at all).
The whole photo is now visible, uncropped and undistorted, on all three surfaces.

## Item 10 — «مساعد وِصال»: clear conversation ("أنا عايزه أمسح الدردشة")

The plumbing already existed (`AssistantViewModel.clearConversation()` →
`AssistantHistoryStore.clear(uid)` + local media-file deletion, and an overflow-menu
item) — but the menu item wiped IMMEDIATELY with no confirmation and was enabled
even when empty. Fixed in `aiassistant/AssistantChatScreen.kt`:
- «مسح المحادثة» menu item is now `enabled = messages.isNotEmpty()` and opens a
  confirmation dialog first: «مسح المحادثة؟» / «سيتم حذف كل الرسائل مع المساعد» —
  تأكيد «مسح» (destructive-styled) / «إلغاء».
- On confirm, the ViewModel wipes the history and empties the message state, so the
  screen returns to the greeting + suggestion-chips empty state on its own.
- Assistant history is ON-DEVICE ONLY (per-uid DataStore) — no server copy exists;
  the wipe is purely local, and the ai_usage counters (daily cap) are unaffected.
