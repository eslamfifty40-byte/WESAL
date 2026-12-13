# REVIEW_R5_FINAL — Round‑5 Final Review (coordinator)

Date: 2026‑11‑27. Scope: everything uncommitted in the working tree vs `d4d0367`
(41 modified files + untracked: 8 new Kotlin sources, 49 frame WebPs, 5 new test
files, `WesalAndroid/supabase/`). Method: two parallel domain reviewers with
disjoint scopes (data/services/rules — UI/features) + coordinator global checks.
Static verification only (no SDK/Gradle on this VM); CI remains the compile proof.

## FINAL VERDICT: **GO for commit + push** — with a hard **NO‑GO on deploying
`firestore.rules` as‑is** (see §4; deploy‑only blocker, pre‑existing, not
introduced by round 5).

No commit‑blocking defects were found. 7 minimal fixes were applied during this
review (§3). All remaining findings are MINOR/NOTE or adjudicated design (§5).

---

## 1. Reviewer 1 — data & services

| Area | Verdict |
|---|---|
| SupabasePhoneClient + backend contract | ISSUE — MINOR (channel drift → fixed §3.4; unencoded UID in PostgREST URL — accepted, Firebase UIDs are alphanumeric) |
| PhoneOtpLogic error mapping | OK (brief's code names ≠ wire names; every code the backend actually emits is mapped; Arabic passthrough + tests) |
| AuthRepositoryImpl phone paths / heal | OK (3 Firebase callables gone, no dangling refs; registry‑gated heal stamps the registry's hash) |
| MainViewModel gate | MAJOR ×2 — adjudicated accepted design, §5.1 |
| UserRepositoryImpl discovery | OK — MINOR (a `phone_uniqueness`‑only query failure is masked as "no locks"; recorded, not fixed) |
| WesalListenerService / BootReceiver / Manifest / Application | OK — MINOR races (call seen‑marking before foreground check is fixlog‑acknowledged; message foreground check not repeated at post time) |
| ToneChannels / ToneFileImporter | MINOR (trim mismatch vs FCM formula — identical for all normally‑stored URIs; importer's private copy is write‑only by documented design) |
| firestore.rules staged arms | OK as staged; **deploy‑blocker** §4 |

Backend contract verified end‑to‑end: `phoneHash = sha256 hex(E.164)`,
`codeHash = sha256(code + phoneHash)`, response shapes, RLS posture
(`phone_verifications` service‑role‑only; `verified_phones` anon‑SELECT‑only),
verify ordering (uniqueness checked before code consumption), send rate limits.

## 2. Reviewer 2 — UI & features

| Area | Verdict |
|---|---|
| Frames (assets/tiers/policy/still‑loader/admin) | OK — 49 WebPs present, 4,899,444 bytes total, 1:1 catalogue↔resource mapping; tiers counted T1×7/T2×12/T3×19/T4×11; `effectiveAnimated = perFrame && master`; motion tiers NONE <52 / REDUCED 52–<96 / FULL ≥96; still‑loader routed whenever animation is off. NOTE: the WebPs are static files (no ANIM chunks) — all motion is the Compose treatment, as disclosed in FIXLOG_R5_FRAMES |
| Official presence | OK — MINOR (§10 card/hint permission edge case: doc loaded + neither permission ⇒ neither renders) |
| UI fixes (name icon / cover / screenshot) | OK — NOTE (non‑secure chat relies on previous destination's dispose‑clear for FLAG_SECURE; matches fixlog claims) |
| Audit‑fix spot‑checks | OK — archive `update("archivedBy.$uid")`, clear‑chat, request accept‑opens‑chat + `requestFromUid`, delete‑group chain, reply‑to‑story DM, channel VIDEO/DOCUMENT rows — all verified in code |
| Invites | OK — MINOR ×2 (one fixed §3.2; gating deviation adjudicated §5.2) |

## 3. Fixes applied by the coordinator during this review

1. **Bulk‑delete dialog wording (safety)** — `contacts/NewChatContactsScreen.kt`
   (bulk‑delete confirm): was the ambiguous «بنفس طريقة الحذف الفردي» / "the same
   way as the per‑row delete". The action deletes from the **device phone book**
   (`PhoneContactsHelper.deleteDeviceContact`). Now explicit, AR+EN:
   «هيتم حذف N جهة اتصال من جهات اتصال الهاتف نهائيًا — مش من وِصال بس. متأكد؟»
2. **Select‑all ignored the search filter (safety)** — `ContactsViewModel.
   selectAllContacts()` selected all `nonWesalContacts` while the list renders
   the filtered subset; with a query active it silently selected invisible
   contacts — and the selection feeds the bulk **device** delete. Now
   `selectAllContacts(contacts)` takes the visible list;
   `NewChatContactsScreen.kt` passes `filteredNonWesalContacts`.
3. **Channel display drift** — `PhoneOtpLogic.channelDisplayNameAr`: the deployed
   backend returns `"sms_oneway"`; added `"sms_oneway" -> "رسالة نصية"` (was
   falling through to the generic «رسالة»). Call sites AuthViewModel /
   VerifyPhoneViewModel pick it up unchanged.
4. **Staged rules consistency** — `firestore.rules` `profile_visitors`
   create/update gained `!isCurrentlyBanned()`, matching nearly every other
   write arm in the file (banned users could still record visits).
5. **Comment accuracy** — `WesalComponents.kt`: REDUCED tier comment
   `52..96dp` → `52..<96dp` (policy gives FULL at exactly 96dp; code was right).
6. **Commit hygiene** — `WesalAndroid/.gitignore`: added `supabase/.temp/`
   (CLI state: `cli-latest`, `linked-project.json` — no secrets, but machine‑
   local; they were the only 2 changed files not accounted for in any fixlog).
7. **Record correction** — appended a REVIEW CORRECTION to
   `FIXLOG_R5_SUPABASE_CLIENT.md`: its "registry is the sole authority" line
   overstates the shipped gate (see §5.1).

Post‑fix re‑check: template‑aware brace balance re‑run on all edited Kotlin
files — balanced.

## 4. Rules: repo file vs LIVE rules — DEPLOY‑CRITICAL

Round‑5 diff vs `d4d0367` for `firestore.rules` is **exactly two hunks**:

| # | Hunk | Effect |
|---|---|---|
| 1 | Insert `match /profile_visitors/{visitorId}` under `users/{userId}` (working tree :454‑471) | Owner reads own list; a visitor creates/updates **only** their own doc (`visitorUid == uid`, + ban gate per §3.4); owner deletes. Nobody reads another user's list. No existing protection weakened. |
| 2 | In `groups/{groupId}`: replace `allow delete: if false` with creator‑only delete, and insert nested `match /join_requests/{requestId}` (working tree :581‑611) | Mirrors `GroupRepositoryImpl.deleteGroup` (creator `require`); join‑request lifecycle (requester creates own PENDING doc, admins read/update, §12.5 batch approval verified consistent — rules `get()` reads pre‑batch PENDING state). |

**The trap:** `groupMemberAdditionsAllowed()` — definition `firestore.rules:167`,
use site `:574` — is **not** part of the round‑5 diff. It is already in the
committed repo file at `d4d0367`, but it is **not in the LIVE rules**: the live
deployment (console, 2026‑11‑27 05:59) is the round‑4 **fallback** variant
without it, deliberately, because Cloud Functions are undeployed (and
undeployable on this managed Firebase project). The repo file therefore differs
from live in **three** ways: hunk 1 + hunk 2 + the pre‑existing hardening.

Deploying the repo file wholesale would activate the hardening: the client's
`addMembers` permanently runs its fallback `writeMembersDirectly`, whose direct
`memberIds arrayUnion` writes the hardened arm denies except for self‑joins and
single PENDING‑requester approvals → **ordinary admin group member‑adds break**.

**Deploy instruction (when rules are deployed):** deploy a merged copy = live
fallback + hunks 1–2 above, with the `groupMemberAdditionsAllowed` hardening
(def :167 + use :574, falling back to the fallback variant's groups update arm)
stripped — OR deploy the repo file only after the `changeGroupMembership`
function is live. Do not deploy the repo file as‑is before then.

## 5. Adjudicated findings (not blockers)

### 5.1 Gate authority (Reviewer 1 MAJOR ×2)
`MainViewModel.isGateVerified` passes on the doc mirror (`isPhoneVerified`)
without consulting the registry, and startup routes Home‑first from local cache
(round‑4 "never gate the first frame" design) with async demotion to
VerifyPhone. This contradicts the fixlog's "sole authority / fail‑closed"
phrasing — corrected in the fixlog (§3.7) — but the **code matches the intended
fail‑closed‑with‑cache design** the coordinator was asked to verify: fail‑closed
applies to accounts with no positive evidence anywhere (bounded 6 s registry
check, failure ⇒ gate; 20 s‑throttled background recheck auto‑lifts). Making
the gate registry‑exclusive would strand **every** verified user whenever the
free Supabase project is paused/unreachable — the worse failure. Residual
surface, disclosed: the mirror fields are owner‑writable (not in the rules'
protected‑keys list), so a self‑stamped mirror passes the gate and the legacy
discovery fallback; the registry remains the only path that stamps **new**
verifications. Accepted for this architecture; revisit if/when functions ship.

### 5.2 Invites gating (Reviewer 2 MINOR)
With the admin flag OFF, the «تحديد» entry stays visible and only the send
action is replaced by «الدعوات الجماعية موقوفة من الإدارة حالياً». This is the
invites brief's own design (the toggle governs **invites**; selection must
remain for bulk delete) and matches FIXLOG_R5_INVITES. Verified intentional.

### 5.3 Recorded, not fixed (MINOR/NOTE)
- Discovery: `phone_uniqueness`‑only failure masked as empty (§1).
- Listener service: two narrow foreground/settings races (§1); one is
  fixlog‑acknowledged.
- ToneChannels trim vs FCM untrimmed hash — identical for all picker‑stored
  URIs; aligning either side risks more than it fixes (test pins trimmed).
- ToneFileImporter private copy is never read back (documented design).
- SupabasePhoneClient: UID interpolated unencoded (Firebase UIDs are
  alphanumeric); registry row's uid not re‑asserted client‑side (PostgREST
  `eq.` filter is the enforcement).
- Staged `join_requests`: create doesn't check group mode/membership (spam
  surface policed client‑side today); its delete arm's admin disjunct lacks a
  ban wrapper.
- §10 official card: silent gap when the 10001 doc exists but the admin holds
  neither edit nor verify permission.
- Coordinator NOTE (pre‑existing, untouched by round 5): `MainViewModel`'s
  inline ban expression still treats `banExpiresAt == 0L` as an active ban,
  while the audit aligned `AuthRepositoryImpl`'s sign‑in reader to
  positive‑ban‑only. Divergence needs a malformed stale doc
  (`isBanned=true`, no type, no expiry) to matter; the sign‑in reader governs
  entry. Flagged for a future cleanup, not touched on delivery night.

## 6. Coordinator global checks

1. **Compile‑risk scan:** template‑aware brace/paren/bracket balance on all
   51 changed/new `.kt` files — **all balanced**. No duplicate declarations
   among the 8 new top‑level types (WesalFeatureFlags, FrameAnimationPolicy,
   ScreenshotProtectionPolicy, ToneChannels, WesalListenerService,
   SupabasePhoneClient, ToneFileImporter, BootReceiver — 1 decl each). No
   dangling references to the removed Firebase phone callables
   (`getHttpsCallable` gone from AuthRepositoryImpl). Test‑tree diff is
   **additions‑only** (no existing test weakened/modified; PhoneOtpLogicTest
   +76/−0, plus 5 new test files).
2. **Inventory vs fixlogs:** 60 changed paths; every one accounted for in
   FIXLOG_R5_* / FIXLOG_SUPABASE_BACKEND / AUDIT_SEC_* except the two
   `supabase/.temp/` CLI files → gitignored (§3.6). `hidden_audit/` and
   `preview_royal_frame_1536.png` remain untracked and must stay out of the
   commit (stage `WesalAndroid/` only).
3. **Bulk‑delete wording:** was ambiguous → fixed (§3.1).
4. **Secrets:** full‑diff scan — no live keys/tokens/credentials. The only key
   present is the Supabase **anon** key in `Constants.kt` (public client key by
   design; JWT role `anon`, ref matches the project). Zavu key and Supabase
   access token appear nowhere.
5. **Phone‑gate stranding (personally read, `MainViewModel.kt:107‑243`):**
   verified users with an intact doc mirror pass with **no network call**;
   session positives are cached; the registry check is bounded (6 s) and
   failure only gates users with no positive evidence, with a 20 s‑throttled
   background recheck that lifts the gate automatically when the registry
   answers. No stranding path contradicts the fail‑closed‑with‑cache design.

## 7. Bottom line

**GO** — commit + push `WesalAndroid/` (including `supabase/`, excluding
`supabase/.temp/` via the new gitignore line), then let CI be the compile proof.
**NO‑GO** — deploying `firestore.rules` from the repo as‑is (§4 merged‑variant
instruction). Device‑only behaviours (call audio routing, frame rendering,
gate on real networks) remain owner acceptance‑test items, as before.
