# Failover Stage 1 — Implementation Review

Branch: `failover-stage1` (from main `b8915f4`, release v1.0.0-r15)
Design: `hidden_audit/FAILOVER_DESIGN.md` §3 (login resilience), §5.1 (health store + router), §5.2 rule 5 (outbox replay), §7 Stage 1 file list.
Status: implemented, self-reviewed hunk-by-hunk against the design. **NOT merged, NOT published.** Ships later as the next single update after the owner's device test of r15.

**Stage 1 reroutes NO message traffic.** Sends remain Firestore-only, exactly as in r15. The health store and router observe and record; the only behavioral changes are (a) sign-in/entry fall-through from the on-device snapshot, and (b) the outbox-replay existence check that prevents a duplicate unread increment.

---

## What was built, and where

### New pure-logic units (`core/util`)

1. **`BackendHealthStore.kt`** — the design §5.1 health state machine.
   - `Backend` (FIRESTORE/SUPABASE), `Health` (HEALTHY/QUOTA_DEAD/DOWN), `@Serializable BackendHealth` + `State`.
   - Pure transitions: `onFirestoreCode` (only `RESOURCE_EXHAUSTED` flips Firestore to QUOTA_DEAD; repeats while dead are no-ops — stickiness), `onSupabaseFailure` (→ DOWN, sticky), `onProbeResult` (success → HEALTHY + ladder reset; failure → next rung).
   - Ladders exactly as designed: Firestore 15→30→60 min capped; Supabase 1→5→15 min capped.
   - `nextQuotaResetMs` = next 10:00 Africa/Cairo strictly after now (java.time); a Firestore probe is never armed past that estimate (`min(now + rung, reset)`), including on probe-failure advancement.
   - `isFirestoreInfraCode` = exactly {RESOURCE_EXHAUSTED, UNAVAILABLE} — the §3.2 sign-in fall-through pair.
   - Live storage: `@Volatile` state, `hydrate`, `attachPersister`, synchronized `update` that fires the persister only on change; `reportFirestoreError(Throwable)` extracts the `FirebaseFirestoreException` code NAME (pure functions take names so JVM tests never touch Firebase classes — the ErrorCopy.forCodeName precedent).

2. **`MessagePlaneRouter.kt`** — the design §5.1 router decisions, pure.
   - `Store` (FIRESTORE/SUPABASE), `PlaneConfig` (primary defaults to FIRESTORE — the `system_config/message_plane` doc itself is a Stage 2 artifact).
   - `effectivePrimary`: configured primary if routable, else the other store if routable, else the configured primary (attempts then discover/report as today).
   - `replayTarget`: the hinted store while routable, else `effectivePrimary` (§5.2 rule 5: replay re-runs the router).
   - `wireName`/`storeFromWire` for the persisted `attemptedStore` hint.

3. **`OwnProfileSnapshot.kt`** — the design §3.2/§3.3 snapshot verdict logic, pure.
   - `fromUser(WesalUser, nowMs)`: `profileCompleted` mirrors MainViewModel's live computation (flag OR displayName+phoneNumber+birthDate all non-blank); **`phoneVerifiedMirror` is computed at write time via `PhoneOtpLogic.isCompleteVerificationMirror(flag, number, hash)`** — the complete mirror, never the raw flag, so a snapshot can only carry a genuinely-earned verification.
   - `isBanActive`: positive-ban-only over the parsed fields (`isBanned && (PERMANENT || (banExpiresAt > 0 && banExpiresAt > now))`), mirroring `isBanClearlyActive` semantics.
   - `gateSatisfied` = mirror OR registryVerified (registry is the authority, §3.3).
   - `entryDecision`: null → NO_SNAPSHOT; deleted → REFUSE_DELETED; active ban → REFUSE_BANNED; incomplete → ENTER_PROFILE_SETUP; gate unsatisfied → ENTER_VERIFY_PHONE; else ENTER.

### Persistence (`domain/model/WesalModels.kt`, `data/local/UserPreferencesDataStore.kt`)

- New `@Serializable CachedOwnProfile` (uid, profileCompleted, phoneHash, phoneVerifiedMirror, isBanned, banType, banExpiresAt, deletedAt, deletedPermanent, savedAtMs) beside `SavedWesalAccount`.
- `PendingOutboxMessage` gains `attemptedStore: String? = null` — backward-compatible with entries persisted by older builds.
- DataStore: `OWN_PROFILE_SNAPSHOTS_JSON` (JSON map uid → snapshot; `saveOwnProfileSnapshot` upsert, `ownProfileSnapshot(uid)` read) and `BACKEND_HEALTH_JSON` (`loadBackendHealthState` / `persistBackendHealthState`, runCatching defaults to a healthy state).

### Snapshot writers

- `UserRepositoryImpl.getUserOnce`: restructured with identical merge semantics (public doc + private info merge unchanged) to persist the snapshot on the SELF path at both return points.
- `UserRepositoryImpl.observeOwnUserWithPrivateInfo`: the merged user is built once, emitted, and snapshotted — deduped on the decision fields (savedAtMs zeroed for comparison) so presence-driven re-emissions don't churn DataStore; fire-and-forget, can never fail the flow.
- `AuthRepositoryImpl.completeUserProfile`: persists a snapshot just before `Result.success`, built ONLY from the post-write read-back (`toWesalUser(includePrivateUnredacted = true)`) with profileCompleted=true and the just-saved name/phone/birthDate overlaid (see deviation 3).

### Sign-in fall-through (`data/repository/AuthRepositoryImpl.kt`)

- New `ensureUserSkeletonForSignIn(...)` wrapping `ensureUserSkeletonExists`: on exception it reports to the health store; a non-infra code rethrows untouched; an infra code with NO snapshot rethrows (the cold case stays honest, §3.4); with a snapshot, `entryDecision` (registryVerified=false) decides — REFUSE_DELETED / REFUSE_BANNED sign out and throw the authored Arabic refusal («تم حذف هذا الحساب نهائياً» / «تم حظر هذا الحساب من استخدام WESAL»); otherwise the cached startup profile state is seeded from the snapshot and sign-in returns success with `needsSetup = !snapshot.profileCompleted`.
- Call sites swapped: **Google sign-in and email sign-in ONLY**. Sign-up (registration stays Firestore-bound per §3.4) and the phone-verify flow deliberately keep calling `ensureUserSkeletonExists` directly.

### Entry routing (`presentation/MainViewModel.kt`)

- In `resolveInitialRouteFast`, the `user == null` branch no longer routes blindly to ProfileSetup: it applies `entryDecision` over the snapshot — REFUSE_* → signOut + PhoneLogin; ENTER_PROFILE_SETUP → cached incomplete + ProfileSetup; ENTER → cached complete + Home; ENTER_VERIFY_PHONE → live registry recheck via the existing `isGateVerified(uid, false)` (§3.3 entry recheck) → Home if proven, else VerifyPhone; NO_SNAPSHOT → registry check → Home (§3.4.1 cold case) else today's behavior (cached incomplete + ProfileSetup). The `user != null` branch is unchanged.

### Health reporting (observing only)

- `ChatRepositoryImpl`: `reportFirestoreError` at the chats-listener error branch, the messages-listener error branch, `sendTextMessage`'s sdkError rethrow, `sendLocationMessage`'s locationSdkError rethrow, and `sendMediaMessage`'s catch-all — the same choke points that already route errors through ErrorCopy.
- `WesalApplication.onCreate`: attaches the persister (appScope → `persistBackendHealthState`) and hydrates from `loadBackendHealthState()`.

### Outbox replay — rule 5 existence check

- `ChatRepository.isOutboxMessageLanded(chatId, messageId)` (interface + `ChatRepositoryImpl`): blank guards → false; a default-source `get()` on `chats/{chatId}/messages/{messageId}` → `exists()` — a default-source read sees server-committed AND locally-queued pending writes, so "landed" covers both; failures report to the health store and answer false (replay degrades to today's re-send).
- `WesalApplication.flushOutboxOnce`: per entry, computes `replayTarget` from the entry's `attemptedStore`; on the FIRESTORE arm, a landed message is removed from the outbox and never re-sent; after a failed send whose exception `SendFailureCopy.isQueued(...)`, the entry is re-enqueued stamped `attemptedStore = "firestore"`.
- `ChatDetailViewModel`: the fresh-send failure handler re-enqueues the outbox entry stamped `attemptedStore = "firestore"` on the queued outcome (non-queued still marks FAILED, toast unchanged); `retryFailedMessage` first looks up the persisted entry, computes `replayTarget`, and on the FIRESTORE arm with `isOutboxMessageLanded == true` removes the outbox entry + the echo and returns without sending (this also covers `restoreOutboxForThisChat`, which replays through `retryFailedMessage`); a queued retry outcome re-enqueues the entry with the stamp.

## Tests added (JUnit4, `ScalingPassLogicTest` style)

- `BackendHealthStoreTest` — quota flip on RESOURCE_EXHAUSTED; other codes (incl. UNAVAILABLE, null) never flip; stickiness (second report moves nothing); ladder delays 15/30/60 capped and 1/5/15 capped; probe success → HEALTHY + step reset; probe failure advances the ladder; reset-boundary math with fixed instants (21:00 Cairo → next-day 08:00Z; 09:00 Cairo → same-day 08:00Z; exactly 08:00:00Z → next day); QUOTA_DEAD nextProbe = min(now+15m, reset) both ways (07:50Z → 08:00Z; 06:00Z → 06:15Z) incl. the probe-failure-near-reset cap; `isRoutable`/`probeDue`; the infra-code pair is exactly {RESOURCE_EXHAUSTED, UNAVAILABLE}.
- `OwnProfileSnapshotTest` — the full entry matrix (null → NO_SNAPSHOT; deleted → REFUSE_DELETED and wins over ban/incomplete; PERMANENT and future-expiry temporary bans → REFUSE_BANNED; expired ban and flag-only ban proceed; incomplete → ENTER_PROFILE_SETUP; complete + mirror false + registry false → ENTER_VERIFY_PHONE; mirror true → ENTER; registry true → ENTER); `fromUser` complete-mirror computation (flag-only → false; flag+number, blank hash → false; flag+number+hash → true); profileCompleted derivation (flag, and the name+number+birthDate fallback).
- `MessagePlaneRouterTest` — `effectivePrimary` across plane × health combinations (incl. both-dead → configured primary); `replayTarget` (routable hint wins, dead hint → effectivePrimary, null hint → effectivePrimary); wireName/storeFromWire round-trip incl. garbage → null.

## Hard invariants — verified zero diff

Staged file list (15 files) contains none of: ErrorCopy.kt (texts untouched), SubscriptionGrantLogic, PresenceWriteGate, TypingSignalGate, ReadReceiptBatcher, ContactsSyncGuard, frame geometry files, Constants.kt, firestore.rules, storage.rules, google-services.json, package name, app/build.gradle.kts (no new dependencies — java.time + kotlinx.serialization were already available). The phone-gate Supabase contract (phoneHash = sha256 hex of E.164; verified_phones is the authority) is untouched; commits stage `WesalAndroid/` only.

## Deviations from the design, with reasons

1. **Fall-through code pair is exactly the design's {RESOURCE_EXHAUSTED, UNAVAILABLE}.** DEADLINE_EXCEEDED is deliberately excluded: `awaitBounded` timeouts surface as an authored Arabic IllegalStateException («انتهت مهلة الاتصال بالخادم…»), not a Firestore code, and keep today's behavior — a slow network is not a dead backend, and treating it as one would enter users on stale snapshots during ordinary congestion.
2. **Ban semantics are positive-ban-only.** `entryDecision` refuses only on a PERMANENT type or a future expiry (mirroring the live `isBanClearlyActive`), not on the bare `isBanned` flag — the stored flag is the parse-time verdict of exactly that rule, and a flag with no type/expiry is a legacy artifact that the live path itself does not enforce. Enforcing it in the snapshot path would be stricter than the live path and could lock out legitimate users during an outage.
3. **`completeUserProfile`'s snapshot source is the post-write read-back only.** An earlier draft fell back to the pre-write doc; that was removed mid-implementation because the pre-write doc's verified flag/hash belong to the pre-completion number and must never be combined with the new number. If the read-back yields no doc, no snapshot is written there — the own-doc observer refreshes it on its next successful emission.
4. **Supabase health transitions exist in the pure store + tests, but nothing reports against Supabase in Stage 1.** There is no msg-health function until Stage 2, and the phone/assistant Supabase clients were not wired into the store — wiring them would change the phone-gate's behavior surface, which the brief holds invariant. The DOWN ladder is therefore exercised only by tests until Stage 2 gives it a reporter.
5. **Plane config defaults to Firestore primary.** The `system_config/message_plane` document is created in Stage 2 per the design; Stage 1 constructs `PlaneConfig()` (Firestore) at the replay call sites.
6. **Replay sites act only on the FIRESTORE arm of `replayTarget`.** Any other result degrades to today's re-send. In Stage 1 the Supabase arm is unreachable in practice (no Supabase message client exists; a Supabase hint can only appear if Firestore was reported quota-dead AND a hint said "supabase", which no Stage 1 writer can produce).
7. **Landed outbox entries are REMOVED, counting "durably queued in the SDK mutation queue" as landed** (the design's own language). The residual — the server later rejecting a queued write — is the same one the existing MessageQueuedException contract already accepts in-session; the in-session copy is unaffected either way.
8. **Snapshot writes are deduped in the observer but unconditional in `getUserOnce`.** `getUserOnce` is a deliberate one-shot read (sign-in, routing); the observer is the high-frequency path where churn matters.
