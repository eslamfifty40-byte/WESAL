# FAILOVER STAGE 2 — REVIEW (Supabase message plane, 1:1 text)

**Branch:** `failover-stage2` (worktree `~/workspace/WESAL-s2`), base `main` = 87fddf1 (r17).
**Commits:** ea57141 (build) + 8e20744 (comment fix) + 072204e (compile fixes).
**CI:** run **46136784274 — completed / SUCCESS** (verified directly via `gh run view`: compile + unit tests + debug APK). Two earlier runs failed and were fixed: 46136308971 (an edit anchor consumed a doc-comment opening) and 46136517152 (three root causes: a DAO method replaced by mistake, a nested-vs-top-level type reference, a wrong PlaneConfig field name).
**State:** NOT merged to main, NO release published, plane NOT flipped. Ships dark.

---

## 1. What was built, per component

### 1.1 Edge Functions (sources committed; deploy BLOCKED — see §2)
Six functions under `WesalAndroid/supabase/functions/`, all following the established shape (POST-only → Firebase ID token in body → RS256 verification vs Google JWKS via `_shared/phone.ts` → service-role data access; `{ok:false,error,message}` envelope; `verify_jwt=false` sections added to `supabase/config.toml`). Shared validation/mapping lives in `_shared/msg.ts` (rewritten complete). **Deno check passes on all six.**

| Function | Contract |
|---|---|
| `msg-register-chat` | Validates kind + participantIds (≤500, caller ∈ list); plain INSERT, first-write-wins (PG 23505 → `existed=true`); reads the mirror back; caller ∉ stored mirror → 403 `not_a_participant`. |
| `msg-send` | Validates + transliterates the Firestore field map → `rpc_send_message` payload (sender_id must equal caller uid; preview derived server-side); 409 `chat_not_registered` when no mirror; best-effort disappearing sweep; returns `{landed, serverTs, serverTsMs, seq}`. |
| `msg-list` | Four modes: `ids[]` existence/read (≤200, membership-checked — the §5.2 rule-5 replay check), delta (`afterSeq` OR `updated_at > watermarkMs`), page (`beforeSeq` desc→reversed), initial newest page. Limits 100/60/200. Live `chat_typing` rows ride the response. Rows carry `serverTsMs`/`updatedAtMs` epoch companions so the client never parses Postgres timestamps. |
| `msg-ack` | Status ∈ {DELIVERED, READ}, ids 1..200 deduped → `rpc_ack_messages` (monotonic; READ zeroes the reader's inbox unread). |
| `msg-inbox` | Caller's `chat_inbox` rows, camelCased (`chatId`, `lastMessageId/Preview/SenderId/SenderName/Status/ServerTsMs/ClientTs`, `unreadCount`, `updatedAtMs`). |
| `chat-typing` | `on: boolean` → `rpc_set_typing` (6 s server-side expiry). |

### 1.2 Client — `SupabaseMessageClient` + `SupabaseMessageMapper` (new files)
- Client mirrors `SupabasePhoneClient` (HttpURLConnection + org.json, anon key in Authorization + apikey headers, Firebase token in body). Implements the §5.1 health contract for every call: Supabase DOWN + probe not due → fast-fail `store_unavailable` with NO network call; DOWN + probe due → the call IS the probe and records its outcome; 401 → force-refresh token + retry ONCE (never a health event); transport/5xx/`store_unavailable` → `reportSupabaseFailure`. Timeouts: connect 10 s; read 20 s default / 15 s list+ack+inbox / 10 s health+typing.
- Mapper transliterates rows → `WesalMessage` with the Firestore mapper's exact filtering (deleted-for-me, disappearing expiry, view-once media rule); text resolution is delegated to the repository's ONE decrypt path — `resolveMessageText` was extracted verbatim from `mapAndDecryptMessage` so both stores resolve text identically (Firestore behavior byte-identical).

### 1.3 Router — Stage 1 → ACTIVE
- `MessagePlaneRouter` gained process-wide live config storage (`currentConfig()`/`hydrateConfig`, mirroring BackendHealthStore's pattern) + `configFromPlaneValue` (only the exact value `"supabase"` lights the plane).
- `WesalApplication` hydrates the router from the DataStore cache at startup, then follows `system_config/message_plane` live for the process lifetime (fail-open toward the current config; the doc's absence changes nothing).
- Stage-1 wiring gap closed: successful Firestore snapshots (chats listener + messages listener) now record `recordProbeResult(FIRESTORE, true)` — a live snapshot heals a quota-dead state (no-op while healthy).

### 1.4 Repository wiring — `ChatRepositoryImpl` (the core)
- **Send routing (§5.2):** official chats stay Firestore-only (rule 1, guard unchanged). 1:1 only (groups → Firestore until Stage 3). Route by `effectivePrimary`: plane-first when SUPABASE; on `chat_not_registered` → register mirror + retry once; on `store_unavailable` → fall through to the Firestore arm once (rule 3). Firestore arm on a thrown INFRA error (RESOURCE_EXHAUSTED/UNAVAILABLE class) → cross-retry once on the plane with the same id + payload; both unreachable → `MessageQueuedException` (QUEUED, never "failed", rule 6). ACK-window timeout keeps today's semantics (SDK queue owns it; no dual write). After a plane landing: own message published locally at once (merged list + Room, store-stamped), cursor advanced, and the §5.2 rule-4 best-effort Firestore summary co-write is attempted (failures feed the health store; §5.4 repair heals later).
- **Metadata under outage:** if the chat-doc read itself throws (quota death), a 1:1 send proceeds on participants derived from locally cached messages; if even that is unknown, the send queues instead of guessing.
- **attemptedStore truth:** the repository records the store each attempt actually targeted per message id (`attemptedStoreFor`); the queued re-enqueue sites in `ChatDetailViewModel` and `WesalApplication` stamp THAT instead of the Stage-1 hardcoded `"firestore"`. Both replay sites now run the existence check on BOTH arms (Firestore doc / msg-list id mode) and use the live router config.
- **Merged reads (§5.3):** `observeMessages` emits `MessageMergeLogic.merge(firestoreList, planeList)` (dedupe by id, status-rank winner SENT<DELIVERED<READ, order by (server ts, id), local echoes last). Per-chat delta poll while the chat is open: initial page → persisted (seq, updated_at watermark) cursors → deltas; cadence 4 s active → 15 s after 60 s idle. Incoming SENT plane rows acked DELIVERED under the same shared 5 s/chat throttle as Firestore. `fetchOlderMessages` merges a Firestore page + a msg-list `beforeSeq` page (beginning-of-history only when BOTH answer short; a dead Firestore no longer zeroes the page).
- **Engagement gate (budget refinement of §4.4/§5.3):** polls/merges/poller engage per scope only when the plane carries traffic for it (persisted cursor, messages flowing, persisted `planeEngaged` flag) or the plane is the routed primary or Firestore is unroutable. A fully dark deployment therefore spends **zero** function invocations.
- **Chats list (§5.4):** `mergePlaneInboxIntoPreviews` — newer summary by (clientTs, id) wins the preview slot (`InboxMergeLogic`), unread counts SUM (disjoint by construction), typing sets union; re-emitted when the inbox snapshot changes (this also keeps the list alive while the Firestore listener is silent in an outage). `refreshPlaneInbox()` also runs the bounded **summary-repair** pass: while Firestore is healthy, stale chat docs get their `lastMessage*` (+ a newly stamped `lastMessageId`) rewritten from the inbox — no unread increments.
- **Receipts/typing (§5.4/§5.5):** `markChatAsRead` gained an independent plane arm (Room-stored unacked incoming plane ids → msg-ack READ in ≤200 chunks; same read-receipts privacy gate as Firestore). `setTyping` follows the chat's home store (plane chats → chat-typing); `TypingSignalGate`/`ReadReceiptBatcher` cadences untouched. Plane typing rows from polls union into `ChatPreview.typingUsers` in `mapChatPreview`.
- **Room v3:** `cached_messages.store` column + `MIGRATION_2_3` (destructive fallback remains as backstop); DAO query for unacked plane incoming ids (`deleteChat` restored after the stage-2 DAO edit replaced it by mistake — caught by CI run 46136517152).
- **DataStore:** cached plane value (global), per-chat cursors, `planeEngaged` flag, inbox notification baseline, notified-id suppression set (≤300) — all per-account where applicable, in the established JSON/key idioms.

### 1.5 Listener-service inbox poller (§6) — `WesalListenerService`
Own loop started on listener bind: msg-inbox every **90 s → 5 min** after 1 h without change; disengaged gate re-checked every 60 s at zero invocation cost; **immediate poll on connectivity regain** (ConnectivityManager default-network callback restarts the loop). Diffs rows against the persisted baseline (first poll after bind = baseline only, mirroring the Firestore listener), then notifies through the SAME `showMessageNotification` path/channels/tones with the §6.3 gates: own sends never, already-notified ids never (shared persisted set), freshness window calibrated for a poller (10 min), hidden chats, notificationsMessages setting, foreground suppression, muted (best-effort doc read; fails open during an outage), plus a baseline compare against the Firestore listener's in-service baseline so the §5.2 rule-4 co-write does not double-notify in the common ordering.

### 1.6 Admin override (secondary) — `AdminVerificationScreen`
New card in ADMIN_SETTINGS («مستوى الرسائل — التحويل بين الخوادم») with explanatory copy (automatic failover stays primary), the currently-forced primary, and Firestore/Supabase force buttons. Backed by `AdminVerificationViewModel.messagePlane`/`saveMessagePlane` → `UserRepositoryImpl.updateMessagePlaneConfig` (full-super-admin gated, validates the value, `SetOptions.merge` write of `{plane, updatedAt, updatedByUid}`, action-logged as `MESSAGE_PLANE_UPDATED`) — the exact `updateAppUpdateConfig` pattern.

### 1.7 Tests (all green in CI)
`MessageMergeLogicTest` (dedupe, rank winner, tie-breaks, ordering, echo placement), `InboxMergeLogicTest` (newer-pick incl. id tiebreak, unread sum/clamp), `SupabaseMessageMapperTest` (Firestore-map ↔ plane-row round-trip equality, deleted-for/expiry filtering, view-once rule, server-stamp fallback). Router decisions remain covered by the Stage-1 `MessagePlaneRouterTest` (not duplicated).

---

## 2. Deploy status — ALL SIX FUNCTIONS BLOCKED (exact reason)

**Not deployed:** `msg-register-chat`, `msg-send`, `msg-list`, `msg-ack`, `msg-inbox`, `chat-typing`. (Stage-0's `msg-health` v1 remains ACTIVE from 2026-11-27; nothing existing was touched.)

**Reason, verified live in this run (2026-11-28):** through the registered connector helper, the project read returns 200 (project `wqfoeyxwofkabcpdvzzb`, ACTIVE_HEALTHY), but the Edge Functions list returns **403 — missing permission `edge_functions_read`**. The stored connector credential is the narrow one documented in the connector doc (three owner submissions, same scoping). Deployment needs the **wesal-full** token (Never expiry, Database + Edge Functions read-write), whose value is stored NOWHERE by design; per the owner's standing arrangement it is supplied transiently per deploy session (stdin, memory-only) or retrieved via his browser session. Neither route was available inside this subagent run (no live-browser operation for generic subagents; the owner was not present to supply it). **No deploy was faked.**

**Unblock (one short owner step in a main-agent session):** owner supplies the wesal-full token transiently → deploy each slug via the documented route (`POST /v1/projects/wqfoeyxwofkabcpdvzzb/functions/deploy?slug=<slug>`, metadata part + file parts `index.ts` and `../_shared/phone.ts` — note: the six functions import `_shared/phone.ts` and `_shared/msg.ts`, so each bundle needs both shared files) → verify with the functions list (expect ACTIVE v1, verify_jwt=false ×6).

The client treats the not-yet-deployed functions safely in the meantime: every plane call fails as `store_unavailable`/404-class → health store marks Supabase down → routing stays on Firestore. The dark state does not depend on the deploy.

---

## 3. Dark-activation state

- `system_config/message_plane` was **NOT** created or modified by this work. Absent doc = Firestore primary = today's behavior, byte-for-byte on the send path (the routing block is skipped entirely when `effectivePrimary` is FIRESTORE).
- Supabase carries traffic only when (a) the doc flips to `"supabase"`, or (b) Firestore health fails (quota death) — and in case (b) only after the functions are deployed (§2); until then a Firestore outage behaves exactly as it does on r17 (queued sends, snapshot entry), no worse.
- No release was published from this branch; no merge to main was made.

---

## 4. File-overlap list vs `r18-fixes` (head b7b6396, built in parallel)

For merge sequencing by the parent:

| File | This branch | r18-fixes | Risk |
|---|---|---|---|
| `admin/AdminVerificationScreen.kt` | VM plane state/save + ADMIN_SETTINGS params + settings card | Added `AdminSection.OFFICIAL_STORY` + moved «نشر حالة رسمية» in | **HIGH attention** — same file, different regions; merge carefully, both features must survive |
| `chat/ChatDetailViewModel.kt` | retryFailedMessage both-arm replay + attemptedStore stamps (2 sites) | Official-chat send guard (OfficialChatLockLogic) | MEDIUM — same file, different functions |
| `data/repository/ChatRepositoryImpl.kt` | Send routing, merged reads, receipts/typing arms, inbox merge/repair | (per FIXLOG_R18 the lock is composer + VM guard; repository plausibly untouched) | LOW–MEDIUM — check at merge |
| `domain/model/WesalModels.kt` | Appended `SupabaseInboxRow` | Unlikely | LOW |
| `domain/repository/WesalRepositories.kt` | Interface additions (Chat + User) | Unlikely | LOW |
| `data/local/UserPreferencesDataStore.kt`, `WesalApplication.kt`, `notifications/WesalListenerService.kt`, `data/repository/UserRepositoryImpl.kt`, Room files, `MessagePlaneRouter.kt` | Stage-2 wiring | Unlikely per FIXLOG_R18 scope | LOW |

Both branches also leave uncommitted files in `hidden_audit/` only — no conflict there.

---

## 5. Known limits (stated plainly)

- **Typing liveness in an open chat during a total Firestore outage:** plane typing feeds every preview rebuild (mapChatPreview union) and polls keep it current in the repository, but the chat-detail header re-renders on preview emissions; a typing-only change with no other emission can lag until the next rebuild. Cosmetic; messages/receipts are unaffected.
- **Double-notification residual:** if the inbox poller fires in the narrow window before the Firestore listener processes a rule-4 co-write, one duplicate notification is possible. The baseline compare + notified set close the common orderings; the window is seconds per 90 s cycle.
- **Stage scope:** media sends, group chats, presence plane, and call signaling are NOT in this stage (Stages 3–4) — they remain Firestore-homed by design. Group sends never route to the plane in this build (eligibility is exactly-2-participants).
- **Fresh-chat-during-outage:** a brand-new 1:1 chat with no cached history whose chat-doc read dies with the quota queues its first message (no participant metadata to register a mirror with) — replay delivers it when Firestore recovers or metadata exists.
- **Functions not yet deployed (§2)** — until they are, the plane can carry no traffic even if the doc were flipped; the flip must happen only after the deploy is verified.

---

## 6. What remains for activation + the owner's device test

1. **Deploy the six functions** (§2 unblock — one owner-supplied token step in a main session) and verify ACTIVE v1 ×6.
2. **Merge order (parent):** land `r18-fixes` and this branch into one build (mind §4), with the usual full review; the dedupe-accounts branch, if green, is independent.
3. **Admins-first soak:** create/flip `system_config/message_plane` → `"supabase"` (via the new admin-panel override in the shipped build, or the console) with only the admin accounts active; confirm: 1:1 text both directions, merged history (old Firestore messages + new plane messages in one list, no duplicates), ticks advancing SENT→DELIVERED→READ, typing indicator, background notifications with the app closed, chats-list summary/unread correctness.
4. **Owner's device test** (his verdict, as always): two accounts on different networks — message both ways, one message with the app backgrounded (notification), one call (signaling is still Firestore; it must ring as before), then flip the doc back to `"firestore"` and confirm new messages home on Firestore again with history still merged.
5. **Rollback at any point:** set the doc's `plane` back to `"firestore"` (or delete the doc) — clients re-route automatically on the live listener; nothing is copied back, and plane-homed history keeps merging into reads.
