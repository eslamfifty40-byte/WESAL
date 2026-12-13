# FIXLOG R28 — the plane carries no traffic on the owner's device (diagnosis + fix)

Owner's r27 verdict (2026-11-29 02:34–02:37 Cairo): all three classes saved as
Supabase on the PlaneSwitchScreen («مفعّل للكل» on every card, picks persisted,
admin screenshot exemption working), then a test message «الو» in an existing 1:1
chat sat at the CLOCK (pending) icon, undelivered, on a quota-dead night.
Verdict: «فعله ونفس مشكله» / «كله مش شغال». New placement order in the same
minutes: a top-level «تحويل» tile on the admin panel's MAIN grid.

## 1. Live server evidence (collected 2026-11-29 ~02:40–02:55, before any fix)

### 1a. Function probes — all 14 plane functions ALIVE
Unauthenticated POSTs to `https://wqfoeyxwofkabcpdvzzb.supabase.co/functions/v1/`
for msg-health, msg-register-chat, msg-send, msg-list, msg-ack, msg-inbox,
chat-typing, presence-get, presence-set, profile-mirror, call-poll, call-create,
call-update, call-candidates each returned **HTTP 401 with the function's own
`{ok:false,error:"unauthenticated"}` envelope** — zero 404s. A follow-up curl
loop (12× msg-health + 6× msg-inbox) was **18/18 clean 401s at 0.4–0.7 s**
(earlier HTTP-0 IncompleteRead noise was this VM's Python-urllib egress, NOT
Supabase flakiness — do not mistake the two).

### 1b. Authenticated server round-trip — the write path WORKS end to end
Two throwaway Firebase accounts (Identity Toolkit REST, API key from
`app/google-services.json`; both accounts DELETED afterwards, HTTP 200) ran:
msg-health → **200 {ok:true}**; msg-send before registration → **409
chat_not_registered** (as designed); msg-register-chat → **200, existed=false**;
msg-send after registration **LANDED** — proven by msg-inbox as the peer
(correct lastMessageId, preview, unreadCount=1) and msg-list ids-mode showing
the message with status **READ** after the peer's msg-ack READ (200).
Diagnostic chat `r28diag_f52c9aeec8dc42d1` (participants = only the two deleted
uids) remains as inert orphan rows. **Conclusion: the server is NOT the failure.**

### 1c. Table reads — BLOCKED (evidence gap, stated plainly)
The stored connector credential returns **403 `database_read`** on the
database/query endpoint (project read works). Whether any real message was
written to the plane that night, whether the owner's chats are in
`chat_mirrors`, and what `plane_stats` holds are therefore **UNKNOWN** from
here. Closing this gap needs a dashboard session or a token carrying
database_read. The round-trip in §1b proves the write path functionally; it
cannot prove what the owner's device attempted.

## 2. Client trace (r27 code, main @ 7ae6272)

- `MessagePlaneRouter.effectivePrimary` honors an explicit pin regardless of
  health (r26). Save→hydrate is wired from the NEW staged-save path:
  PlaneSwitchScreen VM `saveMessagePlane` → `UserRepository.setMessagePlanePreference`
  → `applyMessagePlaneLocally` persists the desired value AND calls
  `MessagePlaneRouter.hydrateConfig(configFromPlaneValue(wire))` in the same
  call — not startup-only. `Constants.SUPABASE_BASE_URL` is the correct project.
- `sendTextMessage` for an existing 1:1 chat: `planeEligible = !isOfficial &&
  participants.size == 2 && myUid in participants`; routed SUPABASE →
  `sendTextViaPlane` (`store_unavailable` → null → Firestore arm; other codes
  THROW as definitive failures). Firestore arm: commit awaited with a 15 s ACK
  window; infra ERROR → plane cross-retry once → both unreachable →
  `MessageQueuedException` (QUEUED). **Silent ACK timeout (no error) → QUEUED
  directly, plane never attempted.**
- ViewModel mapping: QUEUED → echo stays SENDING (**the clock the owner saw**)
  + outbox entry; definitive failure → FAILED bubble. The clock therefore means
  "both stores deemed unreachable" or "the send never returned" — never a
  definitive rejection.
- `SupabaseMessageClient.callFunction` AND `SupabaseFunctionCaller.callFunction`
  (the r25 presence/profile/call transport) share the §5.1 gate: while
  `BackendHealthStore` has Supabase DOWN and the probe is not due (persisted
  ladder 1→5→15 min), calls **fail fast with `store_unavailable` and ZERO
  network traffic**. `freshToken()` in both transports awaits
  `getIdToken(...)` with **no timeout**.
- Outbox replay (`WesalApplication.flushOutboxOnce`) ran **once per process per
  account** (+ manual retry): a message queued during an outage never
  self-healed inside the session even after a probe succeeded.

## 3. Root cause (2–3 lines)

The server plane is healthy and the router honors the owner's pin — but both
plane transports veto the pin at the network layer: a single transport hiccup
marks Supabase DOWN in the persisted health store, and until the probe ladder
(≤15 min) fires, EVERY plane call fast-fails without touching the network, so
r26's "explicit pin attempted first regardless of health" never reached the
wire; compounded by the Firestore arm queueing silent-timeout sends without
ever cross-trying the plane, an unbounded token await that can hang a send at
the clock forever, and a once-per-process outbox replay that never drains the
queue in-session.

## 4. The r28 fix (branch `r28-plane-fix`, commits eb8f8de + c74463b + af
...[truncated 4377 chars]