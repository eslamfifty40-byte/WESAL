# FIXLOG R6 — Owner device-test fixes (round 6)

Date: 2026-11-27. Base: round-5 build e916755 as installed on the owner's phone.
Method: three parallel domain agents with disjoint file ownership; every item traced
handler → ViewModel → repository → Firestore/Supabase/device provider. Verification is
static (no Android SDK in this VM) — delimiter balance + call-site cross-checks per file;
CI is the compile/test gate. Nothing staged or committed (parent reviews and pushes).
**No `firestore.rules` change is required or staged by this round** — the calls fix works
against the currently deployed fallback rules as-is; do NOT deploy the repo rules file
(it still carries the group-hardening arm that must wait for functions).

Section fixlogs (full evidence):
- [FIXLOG_R6_A_CALLS_MSGS.md](FIXLOG_R6_A_CALLS_MSGS.md) — items 1, 2
- [FIXLOG_R6_B_PHONE_CONTACTS.md](FIXLOG_R6_B_PHONE_CONTACTS.md) — items 3, 4, 9
- [FIXLOG_R6_C_SETTINGS_FRAMES.md](FIXLOG_R6_C_SETTINGS_FRAMES.md) — items 5, 6, 7, 8, 10

Coordinator cross-check: the 21 modified + 2 new files partition cleanly by agent —
no file was edited by two agents. Test impact: 2 new test files
(`PhoneHashContractTest`, `R6CallsMessagesTest`), 1 rewritten test file
(`FramedCutoutLayoutTest` — item 10 explicitly supersedes the round-4 pop-out spec it
asserted; the new tests assert the stronger fill-from-bottom invariants), no other test
touched, catalogue invariants untouched.

---

## Item 1 — Calls: «حدثت مشكلة في الاتصال بالخادم» + no ring/ringback

**Root cause (one defect, all three symptoms).** The incoming-calls list query was
unprovable under the deployed `calls` read rule (`uid in resource.data.participants`):
`observeIncomingCalls` queried `whereEqualTo("calleeId", uid).whereIn("status", …)` —
a `calleeId ==` constraint cannot prove array membership, so Firestore permanently
rejected the listener with PERMISSION_DENIED. (Working listeners use
`whereArrayContains`, which the rule can prove.) The identical denied query existed in
`WesalListenerService` with its error silently swallowed.
- The error string: `SERVER_ERROR_MESSAGE` (`CallRepositoryImpl.kt:41`) is emitted only
  by listener errors via the global sticky `CallSignalingErrors` flow; `MainViewModel`
  collects the denied listener app-wide, so the error painted over `CallActivity` even
  though the outgoing writes succeed. `initiateCall` was traced field-by-field against
  the create arm and the call-log seed arms — all match the deployed rules.
- No ring/ringback: the dead listener meant `IncomingCallActivity` never launched (its
  ringtone code is sound but unreachable), `acknowledgeIncomingRing` never fired, status
  never reached RINGING, and CallActivity's ringback gate never opened.
- This maps onto the console's 1.2k rules denies / 282 errors (parent console data).
  **Not quota**: no exhaustion indicator, and the defect reproduces from code alone.

**Fix.** Both queries now use `whereArrayContains("participants", uid)` with
callee/status/freshness filtered client-side via a new pure predicate
`isActionableIncomingCall`; the listener service now logs listener errors instead of
swallowing them. Files: `CallRepositoryImpl.kt`, `WesalListenerService.kt`.
Tests: predicate boundaries in `R6CallsMessagesTest`.

## Item 2 — Messages sent twice (one fails, one arrives)

**Root cause.** Not a double write — the send uses a single atomic batch `set()` on the
stable `clientMessageId` (REST fallback writes the same doc id; the mapper uses
`doc.id`). It is a verdict + rendering defect:
1. `sendTextMessage` failed the send whenever the post-timeout REST existence probe was
   inconclusive (null) — but `withTimeoutOrNull` cannot cancel the SDK batch, which
   stays queued and lands moments later → delivered copy + FAILED echo kept in the
   outbox. Same pattern in `sendLocationMessage`; for media, a chat-summary `update`
   failure *after* the message doc landed failed the whole send → delivered message +
   error upload bubble.
2. The ViewModel merge deduped echoes only against the live window's ids, so a delivered
   copy known only via an older page didn't suppress its FAILED echo.

**Fix.** Probe re-run once, then fall through to the idempotent REST commit (same fixed
doc id — can never create a second document; honest failure only if REST itself fails,
leaving exactly one FAILED bubble with working retry); media summary update made
best-effort after the message doc is durable; merge extracted to pure
`mergeChatMessages` deduping echoes against live ∪ older ids. Files:
`ChatRepositoryImpl.kt`, `ChatDetailViewModel.kt`. Tests: merge dedupe incl. the
older-page regression in `R6CallsMessagesTest`. Preserved: disappearing messages,
reply/forward/edit, media sends, contact-request gate, R5 snapshot fields.
Open flags: `CallSignalingErrors` remains a global singleton (poison source removed;
per-call scoping out of scope); pre-existing double unread-increment exposure when both
SDK batch and REST commit land is unchanged in kind; `updateCallStatus` still swallows
failures (pre-existing R5 note).

## Item 3 — Phone verification never appears

**Root cause (console-confirmed).** The owner's doc held an INCOMPLETE mirror:
`isPhoneVerified = true` with `phoneNumber = ""` and `phoneHash = ""`
(`phoneDigits = "201122072195"` present). The gate's mirror-positive path trusted the
bare flag. Writers of the bad stamp, with evidence:
1. Parser fabrication in `UserRepositoryImpl.toWesalUser` — `isPhoneVerified` fell back
   to the heuristic `(phone.isNotBlank() && email.isBlank())`.
2. `AuthRepositoryImpl.ensureUserSkeletonExists` wrote that same heuristic back as
   `isPhoneVerified = true` on sign-in with no OTP ever performed.
3. Privacy-redaction writers (`updatePhoneValidated`, `updatePrivacySettings`) blank the
   public number+hash while the flag stays true, manufacturing incomplete mirrors.
`phoneDigits` has **no writer anywhere in the repo or git history** — an external/legacy
writer wrote it; flagged, not guessed at.

**Fix.**
- Both fabricating fallbacks now default to `false`.
- New pure `PhoneOtpLogic.isCompleteVerificationMirror` (flag + non-blank number +
  non-blank hash) gates MainViewModel (both routing paths), VerifyPhoneViewModel and
  ProfileViewModel — an incomplete mirror is treated as unverified, so the gate fires.
- Prefill falls back to `phoneDigits` (`201122072195` → `+201122072195`) in the gate VM
  and ProfileScreen.
- The post-OTP stamp was verified to already be a single atomic merge of
  phoneNumber + phoneHash + isPhoneVerified alongside the registry write — unchanged.
- The owner (admin 10002, NOT exempt per his own rule) will now be gated exactly once,
  prefilled with his number, and can complete it — no lockout loop.
- **Profile «حفظ الرقم»**: the old path was Firestore-only by design (never started OTP)
  and its awaits were **unbounded** — the endless spinner. Now: 20s-bounded save →
  `sendPhoneOtpForCurrentUser` (never the anonymous login send) → inline code-entry UI →
  `verifyPhoneOtpForCurrentUser`, all errors surfaced in Arabic via
  `arabicMessageForErrorCode`. Login and gate flows untouched.

Files: `UserRepositoryImpl.kt`, `AuthRepositoryImpl.kt`, `MainViewModel.kt`,
`VerifyPhoneViewModel.kt`, `ProfileScreen.kt`, `PhoneOtpLogic.kt`, `WesalModels.kt`
(`WesalUser` gained self-parsed `phoneHash`/`phoneDigits`).

## Item 4 — Contacts: "(0 على وصال)"

**Verdict: pipeline proven correct; zero is honest today — with one correction.**
- Hash equality proven byte-for-byte: client `PhoneUtils.sha256Hash` vs backend
  `phone.ts` `sha256Hex` — both UTF-8, lowercase hex, over the canonical E.164 string.
  Pinned in `PhoneHashContractTest` with independent digests
  (sha256("+201122072195") = `0a3f20cf…e7`).
- Candidate-hash generation for phonebook numbers, the registry-first +
  legacy-Firestore fallback with correct failure accounting (a failed registry lookup
  no longer silently zeroes legacy matches and vice versa), and the header count
  (real `state.wesalContacts.size`, not a hardcoded flow) all verified end-to-end.
- Correction to the "empty registry explains it" framing: with a blank doc `phoneHash`,
  even a genuinely verified user was unmatchable in the legacy path. The count will
  populate as users pass the now-reachable gate (item 3) and complete verification.
  `supabase/**` untouched — no contract mismatch exists.

## Item 5 — Settings card duplicate "eslamahmed" line

**Root cause.** The card renders publicId exactly once (`ID: 10002 • @eslamahmed`,
`SettingsScreen.kt:831`). The standalone second line is the **bio line rendered
verbatim** — the owner's bio literally equals his publicId (visible in his screenshot
as bio-style grey text). **Fix:** the bio line is suppressed only when the bio
(trimmed, `@` stripped) exactly equals the account's own publicId; real bios are
unaffected. The name renders once — no other true duplicate exists in the card.

## Item 6 — Settings card cover

**Root cause.** The round-5 FIX 2 claim was wrong for this card. ProfileScreen draws
3 layers (blurred 1.15× Crop backdrop + 0.35 scrim + `ContentScale.Fit`); the Settings
card had a 0.45 scrim **plus a fourth layer** — a vertical surface gradient
(0.18→0.45→0.72) washing out the cover. **Fix:** gradient removed, scrim → 0.35 — the
card now matches ProfileScreen exactly. Avatar-below-cover and tap actions kept.
File: `SettingsScreen.kt`.

## Item 7 — Admin frames dialog opens on the wrong tab; Official tab shows 0

**Root cause (two bugs).** (a) The dialog had **no initial-tab parameter**: all callers
funnel through one `frameNeonTarget`, and `modeTab` was the only selection state not
keyed by user — and `ScrollableTabRow(selectedTabIndex = modeTab)` passed a *mode
value* as a *row position* although the tab order is 0,1,6,5,2,3,4, pointing the
indicator at the wrong tab. **Fix:** explicit `initialTab` threaded from all 7 call
sites (frames actions → frames tab 0), `remember(user.uid, initialTab)`, and the
TabRow position mapped via the real tab order.
(b) No catalogue spec carries category OFFICIAL and the royal crest was only added to
the ADMIN picker, so `pickerItems("OFFICIAL")` was legitimately 0. **Fix:** the crest
item is now also listed for OFFICIAL in `WesalFrameLibrary` (shared override doc;
`resolve()` and all catalogue invariants untouched).
Files: `AdminVerificationScreen.kt`, `WesalFrameLibrary.kt`.

## Item 8 — Frame save very slow

**Root cause.** The grant itself is cheap (1 merge write + 1 audit log). The killer:
**every grant's onSuccess called `refreshAll()`** — a full users-collection stats walk
(500-doc pages) + 250-user refetch + welcome config + official channel + 150 channels
≈ **400–650+ reads per grant** while `_busy` spun. **Fix:** new `patchUserLocally()`
patches the granted fields into the already-loaded lists in memory (all 5 grant ops;
`refreshAll` kept for delete/warn/review); library animation/glow toggles (already
single writes) gained optimistic `patchLocalDoc` mirrors so they reflect instantly.
The user's own-frame path is 1 write with no reload — no code cause there.
**Quota caveat:** Spark write-quota exhaustion (found exhausted on 2026-11-27, resets
daily) produces identical slow-save symptoms — if slowness persists on the new build,
check quota before suspecting code. Files: `AdminVerificationScreen.kt`,
`WesalFrameLibrary.kt`.

## Item 9 — Add-contact dialog silently saves nothing

**Root cause.** The «إضافة جهة اتصال جديدة» dialog closed **unconditionally** on حفظ
(`NewChatContactsScreen`); the insert never checked WRITE_CONTACTS at insert time; and
the `applyBatch` result was never verified (DISPLAY_NAME-only rows can also fail to
surface on OEM providers). A silent no-op was indistinguishable from success.
**Fix:** permission check + GIVEN_NAME + read-back verification in
`PhoneContactsHelper`; a dedicated save-outcome state in `ContactsViewModel`; the
dialog now closes **only** on success and stays open with the Arabic error otherwise;
success triggers the existing provider re-query refresh so the contact (and the
unregistered count) updates. Edit/delete phonebook behaviour untouched.
Files: `NewChatContactsScreen.kt`, `ContactsViewModel.kt`, `PhoneContactsHelper.kt`.

## Item 10 — Framed avatar rendering (small/raised photo, void, halo, no animation)

**Measured evidence.** Reference composite: hair at the aperture top (clearance
~0–0.03×D), torso ~0.92×D wide, body continues below the aperture bottom behind the
plaque. Owner's screenshot: photo top **0.28×D above** the aperture top, a **0.45×D
void** below the body, person only **0.83×D** tall — exactly what the round-4 pop-out
math predicts (it lifts the whole cutout and shrinks body coverage).

**Fixes.**
- `FramedCutoutLayout` rewritten to the round-6 spec: height-first (person = 1.21×D),
  **bottom-anchored** at apertureBottom + 0.25×D (torso continues behind the bottom
  artwork, void = 0), head top at apertureTop + 0.04×D — inside the ring, clear of the
  crown zone, so no ornament can cover face/hair (the frame's top ornament sits above
  the head zone by construction). Width cap 1.35×D. The pop-out strip shrinks to the
  crown-margin sliver.
- Halo: matte edge pixels carry dark original-background RGB. `AlphaBoundsTransformation`
  (cache key v3) now edge-decontaminates verified cutouts — opaque colour bleeds into
  the matte over 6 passes; alpha and bounds untouched; opaque photos unmodified.
- Animation: the motion tier was fed the *nominal* avatar size, but framed avatars draw
  at 1.38× — Settings (76dp nominal, ~105dp drawn) was stuck in glow-only REDUCED and
  chat rows in NONE. The tier now uses the real footprint: profile/settings = FULL
  (pulse + shine sweep + sparkles), chat rows = REDUCED glow breathing, <52dp on
  screen = NONE. **Trade-off (explicit):** the perf tiers are kept — only the measuring
  stick changed; a one-line revert is noted in the section fixlog.
- Tests: `FramedCutoutLayoutTest` rewritten (9 tests) asserting the fill-from-bottom /
  head-inside invariants, cross-validated by an independent Python simulation (exact
  match). This rewrite was ordered by item 10 itself — the old file asserted the
  superseded pop-out geometry. `FrameAnimationPolicyTest` and catalogue invariants
  untouched.

Files: `FramedCutoutLayout.kt`, `WesalComponents.kt`, `WesalImageModel.kt`.

---

## Quota assessment (coordinator)

Per the parent's console data (40k reads / 41k writes / 7.6k allows / 1.2k denies /
282 errors in 24h, "AI SHARED QUOTA" with **no exhaustion indicator**), NO item in this
round is attributed to quota: items 1–10 each have a code-level root cause that
reproduces from the source alone, and the 1.2k denies are consistent with item 1's
permanently-denied listener. The one place quota remains a live alternative explanation
is item 8 (slow saves) if the symptom persists after this build — flagged inline there.

## What remains for the parent

1. Review the diff (21 modified + 2 new files, listed per item above), push, and let CI
   confirm compile + the full unit-test suite (static verification only in this VM).
2. After the owner installs the new build: he will be phone-gated once (item 3) with his
   number prefilled from `phoneDigits` — expected behaviour, not a regression.
3. Device acceptance: call ring/ringback, single-copy message sends, frame fill on his
   real photos, and animated frames on profile/settings can only be confirmed on-device.
