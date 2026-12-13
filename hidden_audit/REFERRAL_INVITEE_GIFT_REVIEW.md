# Referral Invitee Gift — Review

**Branch:** `referral-invitee-gift` (from main 52ca7da / r16) · **Commit:** 04411fe
**CI:** run **46071636697** — job "Unit Tests & Debug APK" — **SUCCESS** (verified via direct `gh run view --json status,conclusion` → `completed` / `success`).
**Status:** NOT merged, NOT published. One rules delta needs a console deploy before the badge half works live (see §4).

## 1. What shipped

The owner's idea in its exact approved shape: the invite message now promises a free frame + a verification badge for 24 hours to anyone who registers through the sender's ID, and a referred signup actually receives that package at the existing once-ever welcome-gift trigger.

### Files changed (8)

| File | Change |
|---|---|
| `core/util/WesalShareUtils.kt` | Gift line in `buildInviteMessage` (see §2) + template comment updated. |
| `core/util/ReferralGiftLogic.kt` | **New.** Pure decision logic: `plan()`, `Outcome`, `isLocalInviteEvidence()`, `announcement()`. |
| `data/repository/UserRepositoryImpl.kt` | `grantWelcomeGiftIfEligible` rewritten: returns `ReferralGiftLogic.Outcome`; referral resolution (stamp → local evidence → bounded re-read); package write through the addendum-6 slots. |
| `domain/repository/WesalRepositories.kt` | Signature `Boolean` → `ReferralGiftLogic.Outcome` + doc. |
| `presentation/MainViewModel.kt` | `welcomeGiftEvent` payload `Long` → `Outcome`; emits only on an actual grant. |
| `MainActivity.kt` | Dialog + system notification announce the granted outcome; frame-name line only when a frame was granted. |
| `firestore.rules` | `isWelcomePackageWrite()` predicate + two narrow hook-ins (see §4). |
| `app/src/test/.../ReferralGiftLogicTest.kt` | **New.** 13 tests (see §5). |

## 2. Invite message copy

The line is appended inside `buildInviteMessage` (after the sender name, before the download URL), so it flows through **every** existing share path — verified callers: ProfileScreen invite-via-WhatsApp, AccountShareScreen share message, NewChatContactsScreen (bulk invites + per-contact invites), ContactsInviteActivity. It is appended **only when the sender ID is present**, because attribution (and therefore the gift) requires registering through that ID.

- AR: `وإذا سجّلت بمعرفي، هتاخد إطار هدية وعلامة توثيق لمدة ٢٤ ساعة 🎁`
- EN: `Register with my ID and you'll get a free gift frame + a verification badge for 24 hours 🎁`

The promise matches the grant exactly: welcome frame + timed gift verification badge, 24 hours, for a signup that registers through the ID.

## 3. The grant

Trigger unchanged: `MainViewModel.recheckRegistryInBackground` → `grantWelcomeGiftIfEligible(uid)`, gated on the fully-registered state (completed profile + complete phone-verification mirror) and the once-ever `welcomeGiftGrantedAt` stamp.

**Decision (`ReferralGiftLogic.plan`):**
- **Non-referred** → delegates to `WelcomeGiftLogic.decide` verbatim: standard 1-hour frame, MARK_ONLY when an admin frame gift is live. Byte-equivalent behavior and copy (announcement stays `WelcomeGiftLogic.announcement`).
- **Referred** → per-slot package:
  - frame slot free → welcome frame `anim_04` for **24h** (`ReferralGiftLogic.DURATION_MS`);
  - badge slot free → timed gift badge for **24h**: snapshot of the current effective badge state into `preGiftIsVerified`, `preGiftVerificationType`, `preGiftVerificationGlowColor`, `preGiftVerificationGlowEnabled`, `preGiftVerificationGlowIntensity`, `preGiftVerificationExpiresAt`, then `giftBadgeActive=true`, `isVerified=true`, `verificationType="BLUE"` (`VerificationSealType.BLUE.key` — the real verification seal, per the owner's explicit choice after the dilution caveat), `verificationGlowColor=NeonColorPreset.fromKey(null).key` (""), glow enabled, intensity 0.7 (the read-side defaults), `verificationExpiresAt = now + 24h`. This mirrors `setAccountVerification`'s timed-grant snapshot block field-for-field; expiry reverts through the existing read-side revert in `toWesalUser` + `revertExpiredGiftGrants` write-back — no new machinery.
  - a slot busy with an admin gift → that component is MARK_ONLY (snapshot never stomped); both busy → stamp-only, nothing announced.
  - once-ever: a referred user can never receive a 1h grant **and** a 24h package — one write, one stamp.

**Announcement:** the repository returns the `Outcome`; MainActivity's dialog and system notification use `ReferralGiftLogic.announcement(outcome, …)` for referred outcomes:
- PACKAGE — AR: «أهلاً بيك في وِصال 🎉 تم توثيق حسابك، ولأنك سجّلت عن طريق دعوة، أضفنا لك إطار هدية وعلامة توثيق لمدة ٢٤ ساعة.» / EN: "Welcome to WESAL 🎉 Your account is verified, and because you joined through an invite, we've added a gift frame and a verification badge for 24 hours."
- FRAME-only / BADGE-only variants name only what was actually granted (same wording minus the missing component).

**Sequencing (attribution is fire-and-forget; the gift fires later):**
1. Primary: the fresh user doc's `referredByUid` at grant time. The stamp is written at doc creation; the gift can only fire after profile completion + phone verification, so the stamp has normally landed long before — and the stamp write itself re-triggers the own-doc tick that runs the grant check.
2. Safety net: if the doc has no stamp yet, the locally persisted invite ids (`pendingInviteId` deep-link id, `manualInviteId` «مين دعاك؟» id — both are cleared **only** when the stamp lands) are read from `prefs.settingsFlow` (bounded 2s) and tested with `isLocalInviteEvidence`, which rejects self-invites by uid / numeric id / normalized @handle (mirroring `stampReferralAttribution`'s self-referral rejection).
3. On local evidence, the doc is re-read once (bounded) so the freshest stamp + gift-slot state feeds the once-ever write; `referred` = stamp present OR local evidence.
- Edge cases: (a) stamp landed but local ids not yet cleared — doc wins, same result. (b) Stamp permanently failed (fail-silent attribution) but the user demonstrably arrived via an invite on this device — the promised package still grants from local evidence; only the inviter's «سجّلوا من خلالي» list misses the entry, which is attribution's pre-existing best-effort posture. (c) Deep-link id consumed by the invite-landing navigation (signed-in users only) before any stamp — for a *new* signup the landing consumption cannot run pre-registration (it requires an authenticated Home), so the id survives until the doc-creation stamp reads it. (d) A stale local id from an earlier account on the same device behaves exactly as the pre-existing attribution does (the doc-creation branch would stamp from the same id) — the gift decision is consistent with attribution itself. (e) Nothing about the inviter changes: no inviter reward, no inviter writes.

## 4. Rules delta — ⚠️ CONSOLE DEPLOY REQUIRED for the badge half

`firestore.rules` (repo file only; **no deploy attempted**):

1. **New helper `isWelcomePackageWrite()`** (after `moderatorUserUpdateAllowed`): true only for a write that stamps `welcomeGiftGrantedAt` from unset/0 to >0, touches **only** the 19 gift keys (`frameId`, `frameExpiresAt`, `preGiftFrameId`, `preGiftFrameExpiresAt`, `giftFrameActive`, `isVerified`, `verificationType`, `verificationGlowColor`, `verificationGlowEnabled`, `verificationGlowIntensity`, `verificationExpiresAt`, `giftBadgeActive`, `preGiftIsVerified`, `preGiftVerificationType`, `preGiftVerificationGlowColor`, `preGiftVerificationGlowEnabled`, `preGiftVerificationGlowIntensity`, `preGiftVerificationExpiresAt`, `welcomeGiftGrantedAt`), and whose components are exactly the fixed gift (frame component ⇒ `frameId == 'anim_04'` + `giftFrameActive == true`; badge component ⇒ `isVerified == true` + `giftBadgeActive == true` + `verificationExpiresAt > 0`).
2. **Owner-arm protected-keys conjunct**: wrapped as `(!hasAny([…protected…]) || isWelcomePackageWrite())` — the list itself is unchanged; the package write is the sole exception.
3. **Frame carve-out**: `isWelcomePackageWrite()` added as one disjunct next to the round-12 welcome arm, covering the combined package write (the badge-only variant touches no frame key and already passed via the first disjunct).

**Field-name verification (brief's checklist):** the badge gift fields are confirmed against `UserRepositoryImpl` (`toWesalUser` snapshot reads + `setAccountVerification` writes): `giftBadgeActive`, `preGiftIsVerified`, `preGiftVerificationType`, `preGiftVerificationGlowColor`, `preGiftVerificationGlowEnabled`, `preGiftVerificationGlowIntensity`, `preGiftVerificationExpiresAt` — all exactly as the brief listed. They were **not** covered for self-writes before (the badge state keys sit in the owner arm's protected list and there was no badge arm), hence this extension.

**Deploy posture until the console deploy lands:**
- Frame-only writes (non-referred 1h; referred 24h frame when the badge slot is busy) fit the **already-deployed** round-12 welcome arm (its `hasOnly` covers exactly the 6 frame/stamp keys; `frameExpiresAt` is unpinned, so 24h passes like 1h) — they work live immediately.
- Badge-carrying writes (full package; badge-only) are **denied** until deploy. The client treats a denied write as "not granted": the once-ever stamp stays unset and a later entry retries the whole package — the frame component is **not** silently granted alone, so no referred user can end up with a frame-only grant *instead of* the promised package because of the missing deploy. (If both slots are busy, the stamp-only write touches no protected key and succeeds under the current rules, as before.)

**Residual (documented, accepted shape):** like the round-12 arm, the predicate pins keys/values/one-time-ness but does not bound `verificationExpiresAt`/`frameExpiresAt` against `request.time`; a modified client could stretch its *own* one-time gift's duration. Tightening would need a `request.time`-based bound in a future rules pass.

## 5. Tests

New `ReferralGiftLogicTest` (13 tests, all passing in CI; existing suites untouched and green):
- referred → package (frame+badge, 24h duration pinned to 86_400_000 ms);
- referred + frame slot busy → badge only; + badge slot busy → 24h frame only; + both busy → stamp-only/NONE;
- referred → never re-fires after the stamp; waits for profile completion / phone verification;
- non-referred → standard 1h frame only (duration pinned to `WelcomeGiftLogic.DURATION_MS`), busy badge slot irrelevant, admin frame gift → stamp-only, already-granted/ineligible → NONE;
- `isLocalInviteEvidence`: blank/own-uid/own-numeric (`10002`, `#10002`)/own-handle (`@EslamAhmed` case-insensitive) rejected; other uid/numeric/handle accepted;
- announcements: referred texts contain the 24-hour promise and name the granted components; standard outcome returns null (copy stays with `WelcomeGiftLogic`).

## 6. Invariants verified (zero diff vs main)

Constants, `google-services.json`, `build.gradle.kts`, `SubscriptionGrantLogic`, `ErrorCopy`, frame geometry (`WesalComponents` untouched), the r14 scaling gates (`PresenceWriteGate`/`TypingSignalGate`/`ReadReceiptBatcher`/`ContactsSyncGuard`), Stage 1 failover classes (`BackendHealthStore`/`MessagePlaneRouter`/`OwnProfileSnapshot`), `observeMyReferrals`/attribution behavior, and the non-referred welcome gift (1h frame, same copy — its announcement text is byte-identical and still the one used for `STANDARD_FRAME`).

Branch diff = exactly the 8 files in §1. The pre-existing uncommitted supabase working-tree changes were left unstaged and are not part of the commit.

## 7. Deviations from the brief

1. **Return-type change instead of a parallel method:** the brief implied the grant outcome must reach the announcement; rather than adding a second repository entry point, `grantWelcomeGiftIfEligible`'s return changed `Boolean` → `ReferralGiftLogic.Outcome` (single caller: `MainViewModel`; single implementation). The welcome-gift event flow payload changed accordingly.
2. **Badge glow values:** the brief didn't pin the gift badge's glow fields. Chosen to mirror the read-side defaults a plain BLUE grant carries (glow color `NeonColorPreset.fromKey(null).key` = "", enabled, intensity 0.7) so the gifted seal renders identically to a standard blue verification. The recipient's pre-gift glow state is snapshotted and restored at expiry regardless.
3. **No `verifiedByUid`/`verifiedAt`/`verificationNote` in the gift write:** admin grants write those audit fields; the self-grant deliberately omits them (the rules predicate's 19-key `hasOnly` excludes them), so the doc never claims an admin verified the account — only the timed gift seal is applied, and it auto-reverts.
