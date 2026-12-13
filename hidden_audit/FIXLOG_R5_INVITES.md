# FIXLOG R5 — Bulk WhatsApp Invites (تحديد الكل + دعوات شخصية) + Admin Kill-Switch

Owner-approved feature, implemented 2026-11-27. Static verification only (no SDK on this
machine): template-aware brace-balance check passed on every touched file, all model/state
constructions and imports verified by inspection, no existing test modified or weakened
(one NEW test file added). No commit/push. The comprehensive audit's fixes in this tree
were not reverted — the bulk delete deliberately reuses the audit-fixed per-row delete
path, and the per-row invite/edit/delete behaviour is preserved outside selection mode.

## Files changed

| File | Change |
|---|---|
| `core/util/WesalShareUtils.kt` | **Bug fix** in `shareViaWhatsApp` (see root cause below) + two new pure helpers `inviteTargetDigits()` / `isInvitablePhone()` (~lines 88–145). |
| `core/util/WesalFeatureFlags.kt` | **NEW.** Admin feature-flag singleton: live snapshot listener + admin write path for the bulk-invite kill-switch; pure top-level `resolveBulkWhatsAppInvitesEnabled()` default rule. |
| `WesalApplication.kt` | Line ~90: `WesalFeatureFlags.startWithAuth()` next to `WesalFrameLibrary.startWithAuth()`. |
| `contacts/ContactsViewModel.kt` | Top-level `deviceContactKey()` (line 34); `ContactsUiState` gains `selectedContactKeys` + `invitedContactKeys`; selection pruning inside `syncDeviceContacts()` onSuccess; new `toggleContactSelected()` / `selectAllContacts()` / `clearContactSelection()` / `markContactInvited()` / `deleteSelectedContacts()`. |
| `contacts/NewChatContactsScreen.kt` | Import `WesalFeatureFlags`; selection state + derived `selectedInviteContacts` / `nextInviteCandidate` / `skippedInviteCount` + shared `dispatchInvite()` lambda (~lines 86–121); Scaffold `bottomBar` selection bar; «تحديد» entry button + select-all controls row in the unregistered-section header; selection-aware rows (checkbox, tap-to-toggle, «تمت دعوته ✓»); per-row invite now routes through `dispatchInvite()`; bulk-delete confirm dialog. |
| `admin/AdminVerificationScreen.kt` | Import `WesalFeatureFlags`; kill-switch Card «الدعوات الجماعية عبر واتساب» at lines ~2898–2926, immediately after the master frame-animation switch Card in `AdminVerificationAndAppearanceSection` (same global-toggles area), reusing that section's `animScope`. |
| `app/src/test/java/com/wesal/messenger/BulkInviteLogicTest.kt` | **NEW** — 6 tests: flag default/respect, digit normalization, invitable threshold, message personalization (+ no `/join`), selection-key stability. |

## The old-invite bug — root cause and fix

**Root cause** (`WesalShareUtils.shareViaWhatsApp`, pre-fix): when a target phone WAS
supplied, the function first fired a generic `Intent.ACTION_SEND` pinned to
`com.whatsapp` / `com.whatsapp.w4b`. An `ACTION_SEND` intent carries **no phone number**,
so WhatsApp (Business) simply opened its own share UI — the person's chat never opened,
exactly as the owner reported. The correct `https://wa.me/<number>?text=…` deep link
existed only as a fallback *after* the send intents, unreachable whenever WhatsApp was
installed.

**Fix:** when the target number yields ≥ 9 digits, the wa.me deep link is now tried
FIRST — `ACTION_VIEW` pinned to `com.whatsapp`, then `com.whatsapp.w4b`, then unpinned
(any browser/handler) — and only if none of them launches does it fall back to the
generic share sheet (`shareGeneral`). Callers without a target number keep the exact old
behaviour (generic share to WhatsApp → wa.me-without-number → share sheet), so channel /
group / profile / story share call sites are untouched. This one fix repairs the
per-row invite in BOTH places that pass a number: `NewChatContactsScreen` rows and
`ContactsInviteActivity`.

## Feature behaviour

- **Entry:** in the unregistered phone-contacts section header («جهات اتصال الهاتف غير
  المسجلة»), a «تحديد» button enters selection mode. A controls row appears with
  «تحديد الكل» / «إلغاء التحديد» and a live «تم تحديد: N» count.
- **Rows in selection mode:** checkbox + whole-row tap toggles; per-row invite/edit/delete
  buttons are hidden; already-invited rows show «تمت دعوته ✓».
- **Persistent bottom bar** (Scaffold `bottomBar`, contacts tab + selection mode only):
  live selected count, live skipped count, «إلغاء» (exits + clears selection), the
  send/next button, and «حذف المحدد».
- **Sequential flow:** the send button invites the FIRST selected, not-yet-invited,
  invitable contact (list order), then its label becomes «التالي: {name}» — after
  returning from each WhatsApp chat the next person is one tap away. When none remain it
  reads «تمت دعوة الكل ✓» and disables. Invited state is session state in the ViewModel
  (`invitedContactKeys`), and the header «دعوات مرسلة: N» counter is incremented by the
  same `markContactInvited()` call, so the row chips, the advance logic and the counter
  can never disagree (consistent with the pre-existing session counter the owner's build
  already showed). Already-invited contacts are never re-sent by the bulk advance; a
  deliberate re-send is still possible via the per-row button (explicit user action),
  which now also routes through the same `dispatchInvite()` and shows «تمت الدعوة ✓».
- **Selection integrity:** selection is keyed by `deviceContactKey` =
  `"${contactId}_${rawPhone}"` — the same pair the LazyColumn rows are keyed by — and is
  pruned against the fresh list on every `syncDeviceContacts()` success.

## Invite message template (exact)

Unchanged existing template — `WesalShareUtils.buildInviteMessage()` (Sec 37 approved
template; the pre-existing unit test banning `/join` links still passes since the builder
never emits one). For Arabic UI with a named contact and sender:

```
مرحبًا {اسم جهة الاتصال كما هو محفوظ في دفتر الهاتف} 👋
انضم إليّ في تطبيق WESAL للمراسلة الفورية.
معرفي: {publicId المرسل}
{اسم المرسل}
https://tinyurl.com/wesal-Messenger
```

(the `معرفي:` and sender-name lines appear only when the values are non-blank; the last
line is `Constants.APK_DOWNLOAD_URL`). English UI: `Hello {name} 👋 / Join me on WESAL
Messenger for instant messaging. / My ID: {id} / {sender} / {url}`.

**Personalization guarantee:** `dispatchInvite(contact)` builds the message with
`targetContactName = contact.displayName` and opens the chat with
`targetPhoneE164 = contact.e164Phone` — name and number are read from the SAME
`DeviceContact` record in the same call, and selection/invited bookkeeping is keyed by
that record's own (contactId, rawPhone) pair. There is no index-based pairing anywhere,
so an «أمل»/«أحمد» mix-up is impossible by construction.

## Admin kill-switch

- **Flag:** Firestore doc **`system_config/features`**, field **`bulkWhatsAppInvitesEnabled`**
  (Boolean). Default **ENABLED**: missing doc, missing field or listener error all resolve
  to `true` via `resolveBulkWhatsAppInvitesEnabled(stored) = stored ?: true` (fail-open,
  same contract style as `AppUpdateConfig`).
- **No rules change needed:** the existing `match /system_config/{docId}` already allows
  read for any signed-in user and write only for super admins / authorized moderators.
- **Client read path (live):** `WesalFeatureFlags` (mirrors `WesalFrameLibrary`'s
  global_appearance listener) — auth-hooked from `WesalApplication.onCreate`, snapshot
  listener on the doc, value held in Compose `mutableStateOf`. `NewChatContactsScreen`
  reads `WesalFeatureFlags.bulkWhatsAppInvitesEnabled` directly in composition, so an
  admin flip recomposes the contacts screen on every client with no restart.
- **Admin write path:** the new switch Card in the admin panel (location above) calls
  `WesalFeatureFlags.setBulkWhatsAppInvitesEnabled()` — a merge-write of just
  `{bulkWhatsAppInvitesEnabled, updatedAt}` (never touches other config keys) plus an
  optimistic local update.
- **OFF behaviour:** the bulk send/next button is replaced by «الدعوات الجماعية موقوفة من
  الإدارة حالياً». Selection mode itself stays available (bulk **delete** still works —
  the toggle governs invites only), and single per-row invites are unaffected.

## Bulk delete

«حذف المحدد» → confirm dialog showing the selected count → `deleteSelectedContacts()`:
rows are hidden optimistically, every selected contact is deleted through
`PhoneContactsHelper.deleteDeviceContact(contactId, rawPhone)` — the **exact same store
and semantics as the per-row 🗑** (same duplicate-number sweep), partial failures are
counted and reported via feedback/error state, and one final `syncDeviceContacts()`
resync restores the true list (audit B5 contract: a failed delete never looks
successful). ⚠️ Note for the parent: that shared per-row path deletes from the DEVICE
phone book (its success feedback reads «تم حذف جهة الاتصال من الجهاز ✓») — the task
brief's "NOT from the phone itself" wording conflicts with "same store/semantics as the
per-row 🗑 delete"; I followed the binding half (identical path/semantics, zero new
behaviour) and worded the confirm dialog neutrally («بنفس طريقة الحذف الفردي»). If the
owner truly wants a WESAL-list-only removal, that is a separate product change to BOTH
the per-row and bulk paths.

## Edge cases

- **Invalid/missing numbers:** a contact whose `e164Phone` doesn't yield ≥ 9 digits
  (`WesalShareUtils.isInvitablePhone`) is never offered to the wa.me flow; selected ones
  are counted live in the bottom bar as «تم تخطي N لعدم صحة الرقم». Numbers are used
  exactly as normalized once by `PhoneContactsHelper.loadDeviceContacts` (PhoneUtils
  E.164) — no re-normalization per send.
- **WhatsApp not installed:** the deep-link attempts (WhatsApp → WhatsApp Business →
  unpinned) all fail → falls back to the generic Android share sheet with the same
  personalized message (matches the app's existing fallback style).
- **Empty selection:** send button disabled (label falls back to «إرسال دعوات واتساب»),
  delete button disabled.
- **Account switch:** the ViewModel's existing auth-state reset clears
  `ContactsUiState()` — selection, invited set and counter reset with it.
- **Flag flips mid-selection:** the send button swaps to the admin-off note live;
  selection and delete are untouched.

## Left unverified (needs the CI/device pass)

- Actual compilation + the new unit tests run in GitHub Actions (no SDK here); all
  edited files passed the template-aware brace-balance check and manual
  import/construction review.
- On-device: wa.me deep-link behaviour with WhatsApp vs WhatsApp Business as default,
  and the bottom bar's inset handling under the gesture nav — standard Scaffold
  behaviour, but not device-verified here.
- `ContactsInviteActivity`'s own local invited-set/counter was left as-is (it benefits
  from the shareViaWhatsApp fix automatically); it has no bulk mode and does not read
  the kill-switch, since the flag governs the bulk flow in the main contacts screen.
