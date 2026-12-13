# Dual-backend automatic failover — implementation design

Status: **DESIGN ONLY** (owner-approved direction, 2026-11-27 ~22:10). No code
changed, no branch created, nothing deployed. Base: main `b8915f4` (r15).
Companion facts: `SCALING_PASS_REVIEW.md` (current write-path accounting),
`FIXLOG_R13.md` (quota-night defect catalogue), `FIXLOG_SUPABASE_BACKEND.md`
(phone backend contract).

## 0. Grounding facts this design builds on (all verified in the tree)

- **Supabase is already a live second backend.** Project
  `wqfoeyxwofkabcpdvzzb`; three Edge Functions in production
  (`send-phone-code`, `verify-phone-code`, `ai-assistant`), all deployed with
  `verify_jwt = false` (`WesalAndroid/supabase/config.toml`) and one contract:
  the public anon key rides in the `Authorization` header, the **Firebase ID
  token rides in the JSON body**, and the function verifies it against
  Google's JWKS (`supabase/functions/_shared/phone.ts` →
  `verifyFirebaseIdToken`, jose `jwtVerify`, issuer/audience pinned to
  project `idyllic-axon-mw1rw`) and then works through the **service role**
  (`serviceClient()`), which bypasses RLS. Tables follow the same posture:
  RLS enabled, **no anon/authenticated policies at all** on server-owned
  tables (`phone_verifications`, `ai_usage`); the one client-readable table
  (`verified_phones`) has a SELECT-only anon policy and is written only by
  functions.
- **The client has no networking stack to extend — it has a pattern to
  copy.** All Supabase access is hand-rolled `HttpURLConnection` + `org.json`
  (`SupabasePhoneClient`, `SupabaseAssistantClient`): same `request()` shape,
  same error envelope (`{ok:false, error, message}` → typed exception with a
  stable machine code). There is **no websocket / Realtime / OkHttp / ktor
  dependency anywhere in the build** (proven in the scaling pass, §2 of
  `SCALING_PASS_REVIEW.md`). Any design needing a persistent socket is a new
  dependency + a new connection-lifecycle subsystem, not an extension.
- **Message identity is already store-independent.** A send builds the full
  field map once (`ChatRepositoryImpl.sendTextMessage`), the message
  document id **is** the client-supplied UUID (`clientMessageId` from the
  outbox), and retries rewrite the same id instead of duplicating. Every
  message also carries `clientTimestamp` alongside the server `timestamp`.
  `WesalMessage` is a flat data class; `mapAndDecryptMessage` turns a
  document into it and decrypts client-side — nothing in the model knows or
  cares which store a row came from.
- **Sends are already queue-first.** `ChatDetailViewModel` writes a
  `PendingOutboxMessage` to DataStore **before** the network attempt and
  clears it only on commit; an ACK-window timeout throws
  `MessageQueuedException` ("still sending", never a user-visible failure)
  because the Firestore SDK's own mutation queue is durable. App-start and
  in-chat replays re-drive the outbox under `OutboxSendGuard`.
- **Reads are already cache-first and merged locally.** Chats list: one
  paged Firestore listener + Room (`CachedChatEntity`) emitted before the
  first remote snapshot. Chat screen: Room cache emitted first, then the
  Firestore listener (`limitToLast(MESSAGE_PAGE_SIZE)`, `orderBy timestamp`),
  snapshots upserted into Room (`CachedMessageEntity`, keyed by message id,
  stamped with the owning uid). A second message source therefore plugs
  into an architecture that already merges "local rows + remote rows" —
  it must merge "local rows + remote rows from **two** remotes".
- **Receipts are already batched and throttled.** r13/r14/r15:
  `ReadReceiptBatcher` (≤1 sweep/10 s in an open chat), the 5 s/chat
  delivered-stamp throttle, and `markMessageRefsDeliveredBatched` (one
  chunked batch per snapshot). Any Supabase ack path must preserve these
  cadences, not re-invent per-message writes.
- **Login routing is already cache-first; the lockout is in the sign-in
  flow's Firestore dependency, not in routing.** `MainViewModel.
  resolveInitialRouteFast` routes from local auth state + DataStore
  (`cachedUid`, `cachedProfileComplete`) inside 3 s caps, and refines
  asynchronously via `UserRepositoryImpl.getUserOnce(uid)` (profile
  completeness, ban/deleted, phone-gate mirror). The 2026-11-27 lockout
  screenshot shows the quota copy rendered **on the sign-in screen**: the
  sign-in path itself reads/creates the user doc after Firebase Auth
  succeeds, and its RESOURCE_EXHAUSTED failure was surfaced as a sign-in
  failure. Firebase Auth itself does not consume Firestore quota.
- **Notifications have exactly one engine.** `WesalListenerService`
  (START_STICKY foreground service) holds two Firestore listeners —
  `calls` (array-contains uid) and `chats` (array-contains uid) — and
  diffs chat snapshots against a persisted baseline to raise message
  notifications with per-chat custom tones. There is **no FCM path**: the
  Firebase project is Google-managed, Cloud Functions cannot be deployed,
  so no server push exists or can be added on the free route. Anything
  that notifies must be pulled by this service.
- **Firestore rules are frozen as a design constraint.** The repo rules
  file is never deployed wholesale (standing owner rule); stages 1–2 of
  this design require **zero** rules changes (see §7 — every Firestore
  write the design adds is a write shape that already exists today).

## 1. Goals / non-goals

### Goals

1. **Messaging never stops for a quota reason.** When Firestore's free
   daily quota is exhausted (RESOURCE_EXHAUSTED — already detected and
   mapped in `ErrorCopy.forCodeName`), new message writes route to
   Supabase automatically, mid-conversation, with no user action, no
   re-login, and no visible seam beyond the honest sync-state line the app
   already has.
2. **Supabase is the primary store for NEW message bodies** (owner's
   approved direction): it has no daily cap — its ceilings are monthly
   (§9) — so the "10:00 Cairo reset" cliff disappears from the messaging
   path. Firestore remains the permanent home of accounts, profiles, chat
   metadata, and **all existing history**, and is the automatic per-send
   fallback when Supabase itself errors.
3. **Nothing is ever copied back.** A message written to Supabase lives
   there forever; a message written to Firestore lives there forever.
   Chat screens merge both stores permanently (§5.3). There is no
   migration job, no dual-write, and therefore no copy-back failure mode.
4. **Login cannot be blocked by a dead Firestore** for any returning user
   (§3), and the phone gate keeps working during an outage because its
   authority (the Supabase `verified_phones` registry) is not Firestore.
5. **Absolute preservation:** Firebase project, package name, accounts,
   numeric/public IDs, existing data and features untouched; no user
   re-registration (Supabase keeps authenticating via Firebase JWTs);
   no new secrets in code or git; no Firestore rules changes in stages
   1–2; ErrorCopy remains the only user-facing error surface.

### Non-goals

- **No third backend yet.** The router (§5.1) is written against a
  two-member store set with a seam for a third (the research runner-up,
  Cloudflare, would need a TypeScript backend + DIY auth — a separate
  project, not a stage here).
- **No media-byte storage on Supabase.** Message *rows* may live on
  Supabase; media bytes keep today's pipeline (and its known Firebase
  Storage provisioning gap). Postgres is never a file store in this
  design — that is what keeps the 500 MB ceiling distant (§9).
- **No FCM / server push.** Impossible on this managed project for free;
  §6 designs notifications inside that fact instead of pretending
  otherwise.
- **No migration of existing Firestore history into Supabase.** History
  stays readable from its home via merged reads, forever.
- **No change to the phone-verification or AI-assistant contracts.** The
  message plane reuses their auth pattern; it does not touch them.

### Calls (WebRTC signaling) — explicitly OUT of scope for stages 1–2

Why: call signaling is the one workload this design's transport cannot
serve. Ring delivery must land in ~1–2 s; `calls/{callId}` + `candidates`
documents achieve that through Firestore listeners held open by both the
app and `WesalListenerService`. The Supabase plane in this design is
REST request/response (§4) — a polled signaling channel cannot ring a
phone in time, and adding a websocket plane just for calls is the
Realtime project rejected in §4.3, with its own 200-concurrent-connection
free ceiling sitting exactly on the call path. Call *media* is P2P/TURN
and store-independent; only setup/ring/teardown bookkeeping is
Firestore-bound.

Degraded behavior during a Firestore outage (stages 1–2), stated plainly:

- **New calls cannot be set up.** The setup writes fail; the existing r13
  bounded exit applies («تعذر الاتصال» after the 20 s setup bound) — no
  infinite ringing, no fake "ringing" state. Incoming-call notifications
  also stop, because the service's calls listener is Firestore-bound.
- **Calls already in progress are unaffected** (media never touches
  Firestore after setup).
- **Call history stays readable** from Firestore cache/Room exactly as
  today; no history is lost or moved.
- The outage is bounded by the quota reset (~10:00 Cairo) — after which
  calls work again with no action. Messaging, the all-day workload, is
  precisely what the failover exists to keep alive through that window.
- A future stage 4 may revisit signaling on a realtime transport; the
  router's store abstraction (§5.1) does not preclude it, but nothing in
  stages 1–3 spends effort on it.

## 2. Data classification

| Data kind | Home today | Failover behavior | Stage |
|---|---|---|---|
| Accounts / profiles (`users/`, `users/{uid}/private/info`, `wesal_id_index`, sessions) | Firestore | **Never moves.** Login resilience via a local profile snapshot + registry-backed gate (§3). Reads already cache-first; during an outage the app runs on the snapshot and refines when Firestore returns. | Snapshot: 1 |
| Contacts discovery | Supabase `verified_phones` registry (authority) + Firestore `whereIn` fallbacks | **Already dual.** Unchanged; the registry path is Firestore-independent, so discovery keeps working in an outage for verified numbers. | — (exists) |
| 1:1 messages (`chats/{id}/messages`) | Firestore | **New writes: Supabase-primary**, per-send fallback to Firestore (§5.2). Reads: permanently merged (§5.3). Receipts live with the message's store (§5.4). Chat *metadata* (participants, membership, request state) stays Firestore. | 2 |
| Group messages (group threads are `chats` docs with `isGroup`, same `messages` subcollection) | Firestore | Same plane as 1:1, gated on the chat-mirror membership model (§4.2). Ships after 1:1 proves the mirror model, per owner decision D5 (§10). | 2 (1:1) / 3 (groups) |
| Channels (`channels/`, `channels/{id}/posts`) | Firestore | **Stays Firestore in stages 1–3.** Admin-posted, low volume; during an outage posting fails honestly via ErrorCopy and reading falls back to cache. Re-evaluate only if channel traffic ever becomes a quota factor (it is not one today). | — (deferred) |
| Stories (`stories/`, viewers subcollection) | Firestore | **Stays Firestore.** Already write-light after r14 (repeat views free). During an outage: cached stories viewable, new posts/view-marks fail soft. Not a quota driver; not worth plane complexity. | — (deferred) |
| Presence (`users/{uid}` online fields; `presence/` collection is write-only legacy, unread) | Firestore | Stays Firestore in stages 1–2 (r14 gate already caps it at ≤12 writes/foreground-hour — not a quota driver). During an outage presence writes fail soft as today and freshness windows (360 s) simply age out. A Supabase presence plane needs a read model (§7, stage 3 candidate: `chat_presence` + inbox piggyback) — moving writes without reads would break it, so it moves whole or not at all. | 3 (candidate) |
| Typing (`chats/{id}.typingUsers`) | Firestore | **Follows the chat's message plane.** Stage 2: for Supabase-plane chats, typing rides the Supabase `chat_typing` table via the same delta poll that delivers messages (§4.2, §5.5); for Firestore-plane chats, today's transition-gated path is untouched. Never dual-written. | 2 |
| Read receipts (message `status`, `unreadCounts`, `lastMessageStatus`) | Firestore | **Receipts live with the message.** Supabase-homed messages: status transitions + inbox unread decrements via the batched ack function, same cadences as r14/r15 (§5.4). Firestore-homed messages: today's path, byte-for-byte. A message's status is never written to the other store. | 2 |
| Call signaling (`calls/`, `candidates`) | Firestore | **Out of scope** (§1): no failover in stages 1–2; bounded honest failure during an outage. | — (4, candidate) |
| Admin / config (`system_config`, frames, subscription requests, reports, audit logs) | Firestore | **Never moves.** Low volume; during an outage admin writes fail honestly (ErrorCopy) and the r13 REST fallbacks keep some paths alive. The failover's own kill switch lives here (§9.3) precisely because it must be reachable when the *Supabase* plane is the broken one. | — |
| Phone verification (registry, codes) | Supabase (functions + tables) | Unchanged; it is the pre-existing proof of the §4 pattern and the gate authority §3 relies on. | — (exists) |
| AI assistant usage (`ai_usage`) | Supabase | Unchanged. | — (exists) |

## 3. Login resilience

### 3.1 What actually locked users out

Firebase Auth sign-in (email/Google) does not read Firestore and does not
consume its quota — the credential step completes against Auth servers.
The lockout chain is everything the app must decide **after** Auth
succeeds, all of which reads the Firestore user doc today:

1. profile completeness (→ ProfileSetup vs Home),
2. ban / deleted state (→ forced sign-out),
3. phone-gate state (→ VerifyPhone vs Home) — decided from the doc's
   mirror fields (`isPhoneVerified`, `phoneNumber`, `phoneHash` via
   `PhoneOtpLogic.isCompleteVerificationMirror`), with the Supabase
   registry as the recheck authority.

Under RESOURCE_EXHAUSTED, the post-sign-in doc read/create fails and the
failure was rendered **as a sign-in failure** (the owner's 21:48
screenshot: the quota copy sitting on the login screen). Routing
(`resolveInitialRouteFast`) already prefers local state, but a user who
explicitly signs in (fresh sign-in, account switch, re-install with a
saved account) goes through the repository path that touches Firestore.

### 3.2 Design: Auth success + local snapshot is sufficient to enter

1. **Persist a full own-profile snapshot.** Extend the DataStore account
   vault (`SavedWesalAccount` already stores uid, displayName, email,
   phoneNumber, publicId, numericId, photoUrl, provider per saved
   account) with a `CachedOwnProfile` record per uid:
   `profileCompleted`, `phoneHash`, `phoneVerifiedMirror` (bool),
   `isBanned`, `banType`, `banExpiresAt`, `deletedAt`,
   `deletedPermanent`, `savedAtMs`. Written on **every** successful
   own-doc read or write (the `observeCurrentUser` collector and
   `getUserOnce` self path in `UserRepositoryImpl`, and at the end of
   `completeUserProfile`) — i.e. the snapshot is refreshed continuously
   in normal operation and is at most one session stale.
2. **Sign-in path stops treating Firestore as a gate.** In
   `AuthRepositoryImpl`'s email/Google sign-in flows, the post-Auth user
   doc fetch/create becomes: try Firestore with the existing bounded
   timeout → on success, current behavior unchanged → on
   RESOURCE_EXHAUSTED / UNAVAILABLE, **fall through to the snapshot**:
   if a snapshot exists for this uid, sign-in returns success and entry
   is decided from the snapshot (complete → Home; gate verdict per §3.3;
   snapshot ban fields still enforced — a user whose last-known state is
   banned does not get in on a snapshot). The quota copy must never again
   be the sign-in screen's failure text: infrastructure failure after a
   successful Auth is not an authentication failure.
3. **Background refinement stays, but goes silent under quota.**
   `MainViewModel`'s existing async refinement (`getUserOnce`) already
   never gates the first frame; under this design its failure under
   quota is swallowed entirely (no state change, no error surface), and
   `observeCurrentUser`'s listener error likewise leaves the snapshot
   state in force. When Firestore recovers, the next successful read
   refreshes the snapshot and re-imposes any state that changed during
   the outage (including a ban issued mid-outage — see §3.4).
4. **Account switching** (the Keystore vault flow) uses the same rule:
   the target account's snapshot decides entry; refinement follows.

### 3.3 The phone gate during an outage

The gate's authority is already off-Firestore: `isPhoneVerifiedInRegistry`
reads the Supabase `verified_phones` registry over PostgREST. Design:

- Gate verdict inputs become: snapshot mirror fields (as today) **OR** a
  live registry hit. The registry recheck already runs on the presence
  tick in `MainViewModel`; under this design it also runs once at entry
  when the snapshot mirror is incomplete, so a user who verified on
  another device is not gated by a stale local mirror.
- A user whose number is registry-verified enters even with Firestore
  fully dead. A user who still owes verification can complete it during
  the outage end-to-end (send/verify functions are Supabase + Zavu; the
  only Firestore touch is the best-effort mirror stamp on the user doc,
  which becomes a queued repair — the registry row is the authority and
  the mirror catches up at the next successful write).

### 3.4 Cold first-ever login — the honest limit

A **cold** login = no snapshot for this uid on this device (new device,
fresh install, cleared data) **and** Firestore unreachable. Then there is
exactly one decision the app cannot make locally: is this a brand-new
account (→ ProfileSetup), an existing complete account (→ Home/gate), or
a banned/deleted account (→ refuse)? No local data answers it, and
guessing wrong in the permissive direction defeats the ban system; in
the strict direction it re-creates the lockout for legitimate users.

Design for the cold case, in order of preference:

1. **Registry + Auth metadata first.** If the uid has a registry row,
   the account provably completed verification before → treat profile as
   complete for routing (Home), refine later. This covers most real
   cold logins (returning users on a new phone — they verified long ago).
2. **Optional bootstrap mirror (owner decision D3, §10).** A Supabase
   `profile_mirrors` table (`firebase_uid` PK, `profile_completed`,
   `phone_hash`, `updated_at`) written **only** by an Edge Function the
   client calls after each successful own-profile save (the function
   verifies the JWT and writes the caller's own row — the client can
   only ever mirror itself). Cold login then reads the mirror via the
   same function family when Firestore is dead. Scope discipline: the
   mirror carries **completeness and gate fields only — never ban
   fields** (a client-triggered write must not be able to launder a
   ban). Ban state on a cold device during an outage remains unknown
   until Firestore returns; that residual is bounded by the quota reset
   and is listed openly in §9.
3. **If neither answers:** the honest quota state (ErrorCopy QUOTA_AR)
   with retry — a rare, bounded case (first-ever login on a new device
   inside an outage window), not the nightly lockout returning users hit
   in §3.1.

Registration (brand-new account creation) during an outage stays
Firestore-bound: creating the user doc, numeric ID allocation
(`wesal_id_index`) and the welcome-gift stamp are Firestore transactions.
A new user registering mid-outage gets the honest quota copy. This is
accepted and stated: the failover protects the existing user base's
entry and messaging; it does not pretend sign-up is store-independent.

## 4. Supabase side

### 4.1 Access-pattern decision

Two candidate patterns were evaluated:

**Pattern A — Edge Functions + Firebase-JWT verification + service role**
(the existing phone/assistant pattern, extended). Every message-plane
operation is a function call: the client sends the anon key in
`Authorization` and the Firebase ID token in the body; the function
verifies the token (`_shared/phone.ts`), checks membership server-side,
and reads/writes via the service role. Tables keep RLS enabled with **no
client policies** — the anon key alone can read nothing.

**Pattern B — Supabase Third-Party Auth (Firebase) + RLS + Realtime.**
The dashboard is configured to trust Firebase as a third-party auth
provider; the client presents the Firebase ID token directly as the
Supabase bearer; Postgres RLS policies keyed on `auth.jwt()->>'sub'`
authorize PostgREST reads/writes; Realtime `postgres_changes` (or
Broadcast/Presence) delivers new messages over a websocket.

Evaluation against the four mandated axes:

| Axis | A: Functions + service role | B: Third-Party Auth + RLS + Realtime |
|---|---|---|
| **Realtime delivery of new messages** | No push. Delivery = delta polling while a chat is open (§5.3) + inbox polling in the listener service (§6). Latency seconds, not milliseconds — a real, bounded cost (§10, D4). | True push via `postgres_changes`. **But** the build has no websocket client at all: adopting Realtime means a new dependency and a connection-lifecycle subsystem (connect/heartbeat/rejoin/auth-refresh) in both the app and the foreground service — the largest single new surface in either pattern. |
| **Listener-service notification path** | The service polls one `msg-inbox` function on an adaptive cadence (§6) — a straightforward extension of its existing baseline-diff logic, in the same process, with the same lifecycle. | The service would hold a second persistent connection (Realtime socket) alongside its Firestore listeners, with separate reconnect semantics; a socket death is silent in a way a failed poll is not. More moving parts in the one component that must never die quietly. |
| **Free-tier ceilings** | Edge Functions: 500K invocations/month is the binding budget; §4.4 budgets the polling cadences against it with headroom at realistic scale, and every poll is a *delta* (empty responses are tiny). DB 500 MB / egress 5 GB are shared with pattern B. | Realtime: **200 concurrent connections** — a hard product ceiling hit at ~200 simultaneously-online users, i.e. it fails exactly at the growth the owner is planning for; plus 2M Realtime messages/month metering every change event. PostgREST reads are unmetered in both patterns, but B's *delivery* path is the metered one. |
| **Implementation risk** | The contract is **proven live three times** in this codebase (same envelope, same JWT helper, same client `request()` shape, same RLS posture). New functions are copies of a known-good shape; the client client is a sibling of `SupabasePhoneClient`. Nothing needs a dashboard feature flag. | Requires enabling Third-Party Auth in the dashboard (a step neither deployment path in §8 can fully rehearse from this machine), hand-writing RLS policies for a **message store** — where one wrong `using (true)` exposes private messages — and those policies cannot be live-tested from this environment before shipping (no token on this VM, §8). Unverifiable-before-ship security surface on the most sensitive data the app holds. |

**Recommendation: Pattern A — Edge Functions with Firebase-JWT
verification + service role, for all message-plane reads and writes.**
It is the only pattern whose every layer is already running in
production in this exact codebase; it keeps message confidentiality
behind server code instead of SQL policies that cannot be rehearsed
here; and its binding ceiling (function invocations) is a budget that
can be engineered around with cadences (§4.4), whereas Pattern B's
binding ceiling (200 concurrent Realtime connections) is a wall the
product would hit by succeeding. The schema in §4.2 deliberately keeps
the door open: because all access is mediated by functions today, a
later stage could add TPA-backed PostgREST reads as an optimization
without changing a single client contract.

### 4.2 Schema (additions to `WesalAndroid/supabase/schema.sql`)

Conventions: Firebase uids and WESAL chat/message ids are `text`
everywhere (same as `verified_phones.firebase_uid`); message field names
mirror the Firestore document fields one-for-one so the client mapper is
a transliteration, not a translation. All tables: RLS **enabled**, **no
policies** for anon/authenticated (service role only — the
`phone_verifications` posture). All multi-row writes happen inside the
plpgsql RPCs below so a message and its inbox effects commit atomically
(supabase-js cannot transact across tables from a function).

```sql
-- Chat membership mirror. The Edge Functions cannot read Firestore
-- (no service-account credential exists for this managed project —
-- §8), so a chat's participant list is registered once, by a
-- participant, the first time the chat routes to the Supabase plane.
-- First-write-wins: the insert is on-conflict-do-nothing, so a mirror
-- can never be overwritten by a later registrant.
create table if not exists public.chat_mirrors (
  chat_id         text primary key,
  kind            text not null check (kind in ('direct','group','support')),
  participant_ids text[] not null,
  created_by      text not null,
  created_at      timestamptz not null default now()
);

-- The message store. message_id is the client's outbox UUID — the same
-- id the Firestore document would have had — so cross-store dedupe is
-- by primary key (§5.3). seq is a global identity used ONLY as a delta
-- cursor (monotonic, gap-tolerant); display ordering uses server_ts.
create table if not exists public.chat_messages (
  message_id                text primary key,
  chat_id                   text not null references public.chat_mirrors(chat_id),
  seq                       bigint generated always as identity,
  sender_id                 text not null,
  sender_name               text not null default '',
  sender_icon_id            text not null default '',
  sender_icon_url           text not null default '',
  sender_verified           boolean not null default false,
  sender_verification_type  text not null default 'BLUE',
  sender_neon_color         text not null default '',
  sender_neon_enabled       boolean not null default false,
  sender_neon_glow_intensity real not null default 0.7,
  type                      text not null default 'TEXT',
  ciphertext                text not null default '',
  body_text                 text not null default '',
  is_encrypted              boolean not null default false,
  is_view_once              boolean not null default false,
  viewed_by                 text[] not null default '{}',
  media_url                 text not null default '',
  media_mime_type           text not null default '',
  media_file_name           text not null default '',
  media_size_bytes          bigint not null default 0,
  media_duration_ms         bigint not null default 0,
  waveform_amplitudes       int[] not null default '{}',
  wrapped_keys              jsonb not null default '{}'::jsonb,
  latitude                  double precision,
  longitude                 double precision,
  location_address          text not null default '',
  live_location_expires_at  bigint not null default 0,
  disappearing_expires_at   bigint not null default 0,
  reply_to_message_id       text,
  reply_to_preview          text,
  forwarded_from_name       text,
  is_edited                 boolean not null default false,
  is_deleted_for_everyone   boolean not null default false,
  deleted_for_users         text[] not null default '{}',
  status                    text not null default 'SENT',
  client_ts                 bigint not null,
  server_ts                 timestamptz not null default now(),
  updated_at                timestamptz not null default now()
);
create index if not exists chat_messages_chat_seq_idx
  on public.chat_messages (chat_id, seq);
create index if not exists chat_messages_chat_server_ts_idx
  on public.chat_messages (chat_id, server_ts);

-- Per-user chat summary, maintained transactionally by the RPCs.
-- This is the Supabase-plane equivalent of the Firestore chats doc's
-- lastMessage*/unreadCounts fields — and the merge source for the
-- chats list (§5.4) and the notification poller (§6).
create table if not exists public.chat_inbox (
  user_id                  text not null,
  chat_id                  text not null references public.chat_mirrors(chat_id),
  last_message_id          text,
  last_message_preview     text not null default '',
  last_message_sender_id   text not null default '',
  last_message_sender_name text not null default '',
  last_message_status      text not null default 'SENT',
  last_message_server_ts   timestamptz,
  last_message_client_ts   bigint not null default 0,
  unread_count             int not null default 0,
  updated_at               timestamptz not null default now(),
  primary key (user_id, chat_id)
);
create index if not exists chat_inbox_user_updated_idx
  on public.chat_inbox (user_id, updated_at desc);

-- Typing plane for Supabase-plane chats (§5.5). Rows are self-expiring
-- by expires_at; readers filter expires_at > now(). No cleanup job is
-- required for correctness.
create table if not exists public.chat_typing (
  chat_id    text not null references public.chat_mirrors(chat_id),
  user_id    text not null,
  expires_at timestamptz not null,
  primary key (chat_id, user_id)
);

-- Self-metering (§9.2): one row per day, incremented by the functions
-- (send / list / inbox / ack counters), readable in the dashboard so
-- consumption against the 500K/month invocation ceiling is visible in
-- one SQL query instead of a surprise.
create table if not exists public.plane_stats (
  day        date not null,
  fn_name    text not null,
  calls      int not null default 0,
  primary key (day, fn_name)
);

-- Optional bootstrap mirror for cold login (§3.4, decision D3).
-- Completeness/gate fields ONLY — never ban fields.
create table if not exists public.profile_mirrors (
  firebase_uid      text primary key,
  profile_completed boolean not null default false,
  phone_hash        text not null default '',
  updated_at        timestamptz not null default now()
);
```

Atomic write RPCs (bodies sketched — full plpgsql in the stage-2 SQL):

- `rpc_send_message(payload jsonb) → jsonb` — inserts the message
  (`on conflict (message_id) do nothing`, returning whether it landed),
  and **only when it landed** upserts every participant's `chat_inbox`
  row (last-message summary; `unread_count + 1` for everyone except the
  sender). The on-conflict guard is what makes a cross-store retry with
  the same id safe against double unread counts (§5.2).
- `rpc_ack_messages(p_chat_id text, p_reader text, p_ids text[],
  p_status text) → void` — sets `status` on the reader-visible messages
  (monotonic: SENT→DELIVERED→READ, never backwards) and, for READ,
  zeroes the reader's inbox `unread_count` for the chat in the same
  transaction.
- `rpc_set_typing(p_chat_id text, p_user text, p_on boolean) → void` —
  upsert/delete the typing row with a 6 s expiry (the client's existing
  2.5 s idle timer + refresh cadence rides on top, §5.5).

### 4.3 Functions (new, all `verify_jwt = false`, all reusing `_shared/phone.ts`)

A new `_shared/msg.ts` holds: payload validation mirroring the client's
field rules (id shapes, text length, type whitelist = `MessageType.raw`
values), the membership check (caller uid ∈ `chat_mirrors.
participant_ids`), preview derivation (same 80-char rule as the client),
and the `plane_stats` increment (fire-and-forget).

| Function | Contract (all POST, `{idToken, …}` in body) |
|---|---|
| `msg-health` | `{}` → `{ok:true}`. The router's probe target (§5.1): cheapest possible authenticated round-trip (JWT verify only, no table access). |
| `msg-register-chat` | `{chatId, kind, participantIds}` → creates the mirror, first-write-wins; caller must include **themselves** in `participantIds`; an existing mirror is returned as-is (`{ok:true, existed:true}`). Called by the client the first time a chat routes to the plane (the client knows participants from the Firestore chat doc it already reads, or from Room). |
| `msg-send` | `{message: {…full field set…}}` → verifies caller ∈ mirror participants and `sender_id == caller`, then `rpc_send_message`. Returns `{ok:true, serverTs, seq}`. Also performs the disappearing-message sweep opportunistically (deletes this chat's rows whose `disappearing_expires_at` passed — piggybacked hygiene, §9.1). |
| `msg-list` | `{chatId, afterSeq?, beforeSeq?, limit}` → the chat's rows for merged reads: delta mode (`afterSeq` = newest rows + rows with `updated_at` newer than the caller's watermark, so status edits land) and page mode (`beforeSeq` for older-history backfill). Membership-checked. |
| `msg-ack` | `{chatId, messageIds[], status}` → `rpc_ack_messages`. Batched by the client at r14 cadences (§5.4). |
| `msg-inbox` | `{}` → all of the caller's `chat_inbox` rows (one row per chat that has Supabase-plane traffic). The chats-list merge source (§5.4) and the notification poller's single call (§6). |
| `chat-typing` | `{chatId, on}` → `rpc_set_typing`. Reads ride `msg-list`'s response (typing rows for the chat are included in delta responses), so there is no separate typing read call. |
| `profile-mirror` (only if D3 approved) | `{profileCompleted, phoneHash}` → upserts the caller's own `profile_mirrors` row; a GET mode returns it for the cold-login path (§3.4). |

Error envelope is the existing one (`{ok:false, error, message}`) with
new stable codes the client maps through its own logic (never raw text):
`not_a_participant` (403), `chat_not_registered` (409 — client registers
and retries once), `invalid_message` (400), `store_unavailable` (500 —
Postgres-side failure, e.g. the monthly DB ceiling; the router treats it
as Supabase DOWN, §5.1), plus the inherited `unauthenticated` (401).

### 4.4 Invocation budget (the Pattern-A ceiling, engineered)

Free tier: **500K Edge Function invocations/month** (~16.6K/day). The
design's call rates, with the cadences specified in §5–§6:

- Sends/acks/registers: proportional to messages actually sent — two
  orders of magnitude below polls at any realistic volume.
- Open-chat delta polls: 4 s while the user is actively viewing a
  Supabase-plane chat with recent activity, backing off to 15 s after
  60 s without new rows, stopping entirely when the chat closes or the
  app backgrounds. One active viewer-hour ≈ 400–900 calls worst case,
  ≈ 250 typical with backoff.
- Listener-service inbox polls: 90 s cadence while the service is alive,
  backing off to 5 min after an hour with no inbox change (§6). One
  backgrounded day ≈ 300–700 calls per online user.
- Chats-list inbox fetch: once per chats-list resume + once per inbox
  poll cycle (shared with the service's result when the app is
  foregrounded — the service and UI use one client singleton).

At the owner's current scale (tens of users) this is a few percent of
the budget. At 200 daily users averaging an hour of open-chat time and
12 background hours, the estimate is ~250–350K/month — inside the
ceiling, with the levers in §9.2 (lengthen cadences via the
`system_config` plane doc, §9.3) available before it binds. This budget
is the honest price of Pattern A; §4.1 explains why it is preferable to
Pattern B's 200-connection wall.

## 5. Client design

### 5.1 Backend health + router

New pure-logic unit **`BackendHealthStore`** (in `core/util`, same
testable shape as the r14 gates) + a thin persisted wrapper in
`UserPreferencesDataStore` (state survives process death — a killed app
must not resurrect into hammering a dead backend):

- **State per backend**: `HEALTHY`, `QUOTA_DEAD` (Firestore only),
  `DOWN`, each with `sinceMs`, `nextProbeMs`, and a probe backoff
  ladder (15 min → 30 min → 60 min, capped).
- **Detection (Firestore)**: any repository write/read that fails with
  `FirebaseFirestoreException.Code.RESOURCE_EXHAUSTED` reports to the
  store (one choke point: a `BackendHealth.reportFirestoreError(e)`
  called from the same places that already route errors through
  ErrorCopy — the code NAME is the signal, exactly as
  `ErrorCopy.forCodeName` already keys on it). The store flips
  Firestore to `QUOTA_DEAD` until the earlier of (a) the estimated
  reset — next 10:00 Africa/Cairo (the observed reset boundary;
  treated as an estimate, never a promise) — or (b) a successful probe.
- **Detection (Supabase)**: function responses map by HTTP status +
  machine code: 5xx / `store_unavailable` / transport failure →
  `DOWN` with the short ladder (1 min → 5 min → 15 min — Supabase
  failures are not day-shaped, so recovery probing is cheap and quick).
  A 401 (`unauthenticated`) is **not** a health event (it is a token
  problem; the client refreshes the Firebase token once and retries).
- **Probing**: single-flight, owned by whichever component wakes first
  (app foreground, outbox flush, listener-service poll tick). Firestore
  probe = one `get()` on the user's own doc (already a normal read);
  Supabase probe = `msg-health`. A successful probe flips the backend
  to `HEALTHY` and resets its ladder; a RESOURCE_EXHAUSTED probe result
  re-arms `QUOTA_DEAD` with the next ladder step.
- **Stickiness**: while a backend is `QUOTA_DEAD`/`DOWN`, routing
  decisions (§5.2) do not consult it per-send — no flapping. The only
  per-send exception is the send that *discovers* the failure (§5.2,
  rule 3).
- **The plane switch**: `system_config/message_plane` (Firestore doc:
  `plane: "supabase" | "firestore"`, `updatedAt`, `updatedByUid`) is
  read at startup and cached in DataStore; it is the rollout gate and
  kill switch (§9.3). The router's effective primary for new message
  writes = the plane doc's value, *subject to health*: plane says
  Supabase but Supabase is `DOWN` → Firestore carries traffic until
  Supabase recovers, and vice versa.

New files: `core/util/BackendHealthStore.kt` (pure state machine),
`core/util/MessagePlaneRouter.kt` (pure routing decisions over health +
plane config), `data/repository/SupabaseMessageClient.kt` (sibling of
`SupabasePhoneClient`: same `request()` shape, typed
`SupabaseMessageException` with the §4.3 codes).

### 5.2 Write routing rules (sends)

The send path in `ChatRepositoryImpl` keeps its current shape — build
payload once, outbox-first, idempotent id — and gains a routing step.
`ChatDetailViewModel` and the outbox do not change their contracts.

1. **Firestore-only chats**: the official WESAL chat
   (`isOfficialWesalChat` / `OFFICIAL_CHAT_PREFIX`) always writes to
   Firestore (its publish path is rules-armed for admins and is not a
   quota driver). Support chats and all other chats are plane-eligible.
2. **Route by router**: primary = effective plane (§5.1); if the
   primary is `QUOTA_DEAD`/`DOWN`, the other store is the target.
3. **Discover-and-retry once**: if the target write fails with
   RESOURCE_EXHAUSTED (Firestore) or `store_unavailable`/5xx
   (Supabase), the failure is reported to the health store (flipping
   state) and the send retries **once** against the other store with
   the **same message id and payload**. Both stores key on that id
   (Firestore doc id; Postgres PK with on-conflict-do-nothing in
   `rpc_send_message`), so a retry after a landed-but-unacked first
   attempt cannot duplicate the message or double-count unread.
4. **Chat summary co-write**: today's atomic batch writes message +
   chats-doc summary together. On the Supabase plane the summary is
   maintained server-side in `chat_inbox` by the RPC; the sender's
   client *additionally* attempts the Firestore chats-doc summary
   update (same field map as today's `chatUpdates`, minus the message)
   as a **separate best-effort write**: when Firestore is healthy (the
   common case — Supabase is primary by policy, not because Firestore
   is dead) the peer's Firestore listeners see the chat bump exactly as
   today, including instant notifications (§6). When Firestore is dead
   the attempt fails soft, the health store learns of it, and the
   Supabase inbox carries the summary until Firestore recovers — at
   which point a **summary-repair** pass (§5.4) replays the latest
   inbox summary into the chats doc. On the Firestore plane, today's
   atomic batch is used unchanged (no extra write).
5. **Existence check on replay**: outbox replay (app start / in-chat
   retry) re-runs the router at replay time — it does not remember the
   store originally chosen. `PendingOutboxMessage` gains a nullable
   `attemptedStore` hint; when the previous attempt's outcome is
   unknown (the ACK-window timeout case), replay first checks existence
   by id on the hinted store (Firestore doc `get()` /
   `msg-list` by id) and, if the message already landed, skips the
   re-send and performs only the summary co-write — closing the
   pre-existing double-unread hazard in today's replay as a side
   benefit.
6. **Both stores unreachable** (offline, or Firestore dead + Supabase
   down): the existing behavior, unchanged — `MessageQueuedException`,
   the echo stays SENDING, the outbox entry persists, and replay
   happens on connectivity return / app start / chat open. The outbox
   is the integration point; nothing about it is replaced.

Media/location/reply sends (`sendMediaMessage`, `sendLocationMessage`)
follow the same routing from stage 3 (their payload maps onto the same
`chat_messages` columns, §4.2); stage 2 routes **text** sends (the
overwhelming volume and the owner's proven pain) and leaves media sends
on the Firestore path with rule 3's discover-and-retry applying to
their Firestore write only (a failed media send during an outage queues
in the outbox as today).

### 5.3 Merged reads (chat screen)

`observeMessages(chatId)` becomes a three-source merge, all feeding the
existing Room cache and the existing mapper:

- **Source 1 — Room cache** (unchanged): emitted first, as today.
- **Source 2 — Firestore listener** (unchanged): the existing
  `limitToLast` snapshot listener; its rows upsert into Room as today.
- **Source 3 — Supabase delta poll** (new): while the chat is open, a
  poll loop calls `msg-list` with the chat's high-water `seq` cursor
  (persisted per chat in Room metadata / DataStore): first poll fetches
  the newest page (to catch anything the Firestore listener cannot
  see), subsequent polls fetch deltas (`afterSeq`) plus rows whose
  `updated_at` advanced (edits, deletes, status changes). Rows map
  through the **same** `WesalMessage` construction + decrypt path as
  Firestore documents (a `SupabaseMessageMapper` beside
  `mapAndDecryptMessage`, sharing its decrypt helper), upsert into
  Room by message id, and emit through the same flow.

**Merge rules** (pure logic — `MessageMergeLogic` in `core/util`):

- **Dedupe by `messageId`** — globally unique (client UUID), primary
  key in both stores and in Room. A message that exists in both stores
  (the §5.2 rule-3 retry case) renders once; the copy with the more
  advanced status wins (status rank SENT < DELIVERED < READ), then the
  later `updated_at`.
- **Ordering key**: `(effectiveTs, messageId)` where `effectiveTs` is
  the **server** timestamp of the message's home store (Firestore
  `timestamp` serverTimestamp; Supabase `server_ts`). Both are
  NTP-disciplined server clocks, so cross-store ordering is consistent
  to sub-second skew — strictly better than mixing client clocks.
  Local echoes (SENDING, not yet in either store) sort by
  `clientTimestamp` after all server-stamped rows, as they do today.
- **Pagination across two stores**: per-store cursors (oldest loaded
  Firestore `timestamp`, oldest loaded Supabase `seq`). `fetchOlder
  Messages` fetches one page from **each** store older than its cursor,
  merges, upserts, returns; beginning-of-history when **both** return
  short pages. The live window likewise takes the newest page from
  each store and merges — a chat whose recent traffic is split across
  stores shows one continuous tail.
- **Sync state**: `ChatListSyncState` for the chat is READY when
  **either** remote source is live; the fromCache flag reflects both
  being unreachable. The «غير متصل» line therefore stays honest: with
  Firestore dead but the Supabase poll healthy, the chat is *not*
  offline, and no quota copy is shown inside a working conversation.

### 5.4 Chats-list merge + receipts

**Chats list**: the base list remains the Firestore listener + Room
(titles, avatars, frames, presence, request state all live there and
nowhere else). The Supabase `chat_inbox` (fetched via `msg-inbox` on
chats-list resume and refreshed by the listener service's poll, §6) is
merged per chat by `InboxMergeLogic` (pure):

- `lastMessage*` shown = whichever summary is newer by
  `(lastMessageClientTs, lastMessageId)` across the Firestore doc and
  the inbox row.
- `unreadCount` = Firestore `unreadCounts[me]` + inbox `unread_count`.
  Summing is correct **because the sets are disjoint by construction**:
  a message lands on exactly one store (§5.2), and its unread increment
  lands only on that store's summary (Firestore batch *or*
  `rpc_send_message`). The single exception — a landed-but-unacked
  send retried cross-store — is neutralized by the PK/on-conflict
  guard on the Supabase side and the §5.2 rule-5 existence check on
  replay.
- A chat present in the inbox but missing from the live Firestore list
  (its doc is beyond the list's page, or the list listener is dead)
  still surfaces: the preview shell is built from the inbox row +
  Room's `CachedChatEntity` (every chat the user has opened is
  cached) + the peer-profile cache. Chats are **created** only in
  Firestore in stages 1–2, so a brand-new chat cannot be born during
  an outage: its first message sits in the outbox (honest queued
  state) until the chat doc can be created — existing chats, the
  overwhelmingly common outage case, are unaffected.
- **Summary repair**: when the Firestore health state flips back to
  HEALTHY, a one-shot pass (in `ChatRepositoryImpl`, triggered by the
  router) writes each inbox row's latest summary into its chats doc
  (guarded: only if the inbox summary is newer than the doc's), so
  Firestore-side consumers (the peer's older app version during a
  mixed-version rollout, admin views) converge. Repair writes are
  bounded (one per chat with Supabase traffic) and ride the normal
  quota.

**Receipts**: a message's status transitions are written **only** to
its home store. Firestore-homed: today's paths unchanged.
Supabase-homed: the existing batchers collect ids exactly as today
(`ReadReceiptBatcher` cadence in an open chat; the 5 s delivered
throttle on the list side) and flush via `msg-ack` (DELIVERED on
snapshot/poll arrival, READ on `markChatAsRead`), which also zeroes
the reader's inbox unread in the same transaction. The sender learns
of status changes through the `updated_at` arm of his own delta polls
(open chat) and through his inbox row's `last_message_status` (chats
list) — the same two surfaces Firestore uses today.

### 5.5 Typing on the plane

For a Supabase-plane chat: `setTyping` calls `chat-typing` (the
existing `TypingSignalGate` still decides *when* — transitions only,
2 writes per typed message, unchanged); the open chat's delta poll
response includes the chat's live typing rows, which feed the same UI
state the Firestore `typingUsers` map feeds today. For a
Firestore-plane chat: today's path, untouched. A chat's typing never
splits across stores because typing follows the chat's plane, and a
chat's plane at any moment is the router's single effective primary
(§5.1) — messages and typing for a chat are always on the same store
at the same time, while *history* may span both.

## 6. Notification path for Supabase-homed messages

Constraint restated: no FCM exists and none can be added for free on
this managed project (no deployable Cloud Functions). The foreground
`WesalListenerService` is, and remains, the notification engine. The
design extends it rather than replacing anything:

1. **A third poller in the same service.** Alongside its two Firestore
   listeners, the service runs a Supabase inbox poll loop (its own
   coroutine, same `serviceScope`): `msg-inbox` every **90 s**,
   backing off to **5 min** after an hour with no inbox change, and
   **immediately** on connectivity regain (a `ConnectivityManager`
   callback — the service currently has none; adding one also
   benefits the Firestore listeners' recovery) and on any
   Firestore-chats-snapshot arrival that shows the Firestore plane
   degraded. The poll uses the service's already-held Firebase auth
   (fresh ID token per poll via the existing auth state).
2. **Baseline diff, same as today.** The service already diffs chats
   snapshots against a persisted baseline (`chatBaseline`,
   `chatsBaselineReady`) and suppresses first-snapshot noise. The
   inbox poller keeps a parallel persisted baseline (`chatId →
   lastMessageId + unreadCount`) in DataStore: a row whose
   `last_message_id` advanced, whose sender is not me, and whose
   unread grew → `showMessageNotification` with the **same**
   channels, per-chat custom tones, and settings the Firestore path
   uses (the inbox row denormalizes preview + sender name at send
   time, so a notification needs no profile fetch — important when
   Firestore, the profile store, is the dead one; name/avatar
   enrichment via `resolveUserName` remains a best-effort upgrade
   when Firestore is alive).
3. **Suppression rules are shared**: app-foreground and open-chat
   suppression use the same checks as the Firestore path, so a
   message can never notify twice — and the two paths cannot
   double-notify for the same message in the first place, because a
   message exists on exactly one plane (§5.2) and each path only sees
   its own plane's summary. The one overlap — the §5.2 rule-4 summary
   co-write making a Supabase-plane message *also* bump the Firestore
   chats doc — is handled by the service recording the message id in
   a shared `notifiedMessageIds` set (persisted, size-bounded) that
   both paths consult before notifying.
4. **Honest latency bound**: in the fully-degraded case (Firestore
   dead, message on Supabase, app backgrounded), notification delay is
   bounded by the poll cadence — up to ~90 s typical, ~5 min at deep
   backoff. In the common case (Supabase primary by policy, Firestore
   healthy), the rule-4 co-write means the peer's Firestore listener
   fires immediately and notifications are as instant as today; the
   poller is the safety net, not the main road. This bound is owner
   decision D4 (§10).

## 7. Staged implementation plan

Every stage ships as **ONE reviewed update** (owner's rule): branch →
CI (unit tests + debug APK) verified by direct `gh run view` → merge →
release with both asset names → tinyurl verification. No stage ships
half-lit: the plane doc (§5.1) keeps new behavior dark until its stage
says otherwise.

### Stage 0 — Server foundation (no app release; BLOCKED on §8)

- `supabase/schema.sql`: append §4.2 (tables, indexes, RPCs) as a new
  section; run on the project.
- `supabase/functions/`: `msg-health` only (plus `_shared/msg.ts`
  skeleton with the stats increment). Deploy; smoke-test with curl
  (valid token → 200; garbage token → 401).
- Purpose: prove the deployment path (§8) end-to-end on the cheapest
  possible artifact before any client depends on it.

### Stage 1 — Login resilience + router (client-only; NOT blocked on §8)

Client files:
- NEW `core/util/BackendHealthStore.kt`, `core/util/MessagePlaneRouter.kt`
  (pure logic + tests).
- NEW `core/util/OwnProfileSnapshot.kt` (pure snapshot/routing
  decisions) — or fold into `PhoneOtpLogic`-style existing logic files
  if review prefers; snapshot (de)serialization beside
  `SavedWesalAccount`.
- `data/local/UserPreferencesDataStore.kt`: `CachedOwnProfile`
  persistence, router state persistence, `attemptedStore` on
  `PendingOutboxMessage` (DataStore JSON — backward-compatible
  nullable field).
- `data/repository/AuthRepositoryImpl.kt`: sign-in flows fall through
  to snapshot on infra failure (§3.2); no quota copy as a sign-in
  failure.
- `data/repository/UserRepositoryImpl.kt`: snapshot writes on own-doc
  read/write; silent-under-quota refinement.
- `presentation/MainViewModel.kt`: entry gate verdict = snapshot OR
  live registry (§3.3); refinement failures swallowed under quota.
- `data/repository/ChatRepositoryImpl.kt`: error reporting into
  `BackendHealthStore` at the existing ErrorCopy choke points;
  outbox replay re-runs the router + existence check (§5.2 rule 5).
  **No message-plane behavior yet** — sends remain Firestore-only;
  the router observes and records but does not reroute messages.

Unit tests: `BackendHealthStoreTest` (state transitions, stickiness,
probe ladder, reset-boundary math), `OwnProfileSnapshotTest` (entry
decisions: complete/incomplete × verified/unverified × banned ×
snapshot-absent), replay-routing cases in the router test. All pure
JVM, following the r14 gates' test pattern.

### Stage 2 — Message plane: 1:1 text (server + client; BLOCKED on §8)

Server files: `supabase/schema.sql` (already applied in stage 0 —
verify), `supabase/functions/msg-register-chat/`, `msg-send/`,
`msg-list/`, `msg-ack/`, `msg-inbox/`, `chat-typing/`,
`_shared/msg.ts` (full). Deploy all; curl smoke suite (two test uids:
register → send → list delta → ack → inbox unread math).

Client files:
- NEW `data/repository/SupabaseMessageClient.kt`,
  `data/repository/SupabaseMessageMapper.kt` (rows → `WesalMessage`,
  sharing the decrypt helper with `mapAndDecryptMessage`).
- NEW `core/util/MessageMergeLogic.kt`, `core/util/InboxMergeLogic.kt`
  (pure + tests).
- `data/repository/ChatRepositoryImpl.kt`: send routing (§5.2),
  summary co-write + repair pass, merged `observeMessages` (§5.3),
  two-cursor `fetchOlderMessages`, per-store receipts (§5.4),
  plane-following `setTyping` (§5.5).
- `data/local/` Room: `CachedMessageEntity` gains a `store` column +
  per-chat cursor metadata (Room migration, version bump; hidden-chat
  purge rules unchanged).
- `chat/ChatDetailViewModel.kt`: delta-poll loop lifecycle (start on
  chat open, cadence per §4.4, stop on clear — with the existing
  `onCleared` flush extended to a final poll).
- `notifications/WesalListenerService.kt`: inbox poller + baseline +
  shared `notifiedMessageIds` (§6).
- `core/util/Constants.kt`: **no changes** (anon key + base URL already
  present; function names are path segments in the client).
- Plane activation: `system_config/message_plane` created with
  `plane="firestore"`; flipped to `"supabase"` per the rollout
  decision (D2) after the owner's device test of the dark build.

Unit tests: `MessageMergeLogicTest` (ordering across stores, dedupe
by id incl. status-rank resolution, echo placement),
`InboxMergeLogicTest` (newer-summary pick, unread sum, shell preview),
router send-decision table (health × plane × chat kind), mapper
round-trip test (Firestore field map ↔ Supabase row map produce equal
`WesalMessage`s). Function-side validation is mirrored by the client
model tests; the functions themselves get the curl smoke suite (no CI
exists for Deno here — stated openly).

### Stage 3 — Media/group completion + presence candidate (BLOCKED on §8 for server parts)

- Media + location sends routed per §5.2 (payload already modeled in
  §4.2); group chats onboarded to mirrors (decision D5 timing);
  edit/delete-for-everyone propagation on the Supabase plane
  (`msg-list` `updated_at` arm already carries them).
- Presence candidate: `chat_presence` table + presence writes routed
  to the plane + reads piggybacked on `msg-inbox` responses (peers in
  my chats only — the only presence the UI actually renders), with
  the Firestore presence path retired only after parity is proven.
  (Client: `UserRepositoryImpl`, `WesalApplication`,
  `MainViewModel` presence ticks re-pointed at the router.)
- Channels/stories: re-evaluation note only; no move unless quota
  data says otherwise.

### Stage 4 — Deferred candidates (not planned, seams noted)

Call signaling on a realtime transport; Third-Party Auth PostgREST
reads as an invocation-budget optimization; a third backend member.
Each requires its own design + owner approval.

**Owner amendment (2026-11-27 ~22:30):** the owner asked for a pool
of 3–4 large free hostings in rotation. Per the same-night sourced
research (no unlimited free hosted backend exists; Oracle self-host
disqualified — card required at signup), the designated pool is:
(1) **Supabase** — primary, no daily cap, monthly ceilings only;
(2) **Firebase/Firestore** — fallback and permanent home of
accounts/history, daily reset; (3) **Turso** — DESIGNATED third
member for message-store overflow (free tier: 10M rows written/month,
500M rows read/month, 5 GB, no card; no auth/realtime/storage of its
own, so it joins only behind the app's existing Firebase-JWT layer,
and its 10-day inactivity archiving must be designed around).
Cloudflare D1 was evaluated as a fourth member and set aside: daily
caps (100K rows written/day) plus a from-scratch JS/TS Workers layer
make it the most expensive member for the least gain. Adding any
member still requires its own adapter + merged-read support in the
router (§5.1) — registration alone does not plug a backend in.

## 8. Deployment requirements (Supabase project `wqfoeyxwofkabcpdvzzb`)

What must happen server-side, per stage: **Stage 0** — run the §4.2
SQL once; deploy `msg-health`. **Stage 2** — deploy the remaining six
functions (`msg-register-chat`, `msg-send`, `msg-list`, `msg-ack`,
`msg-inbox`, `chat-typing`) and confirm `config.toml` gains a
`verify_jwt = false` section per function (the established pattern —
the functions do their own Firebase-JWT verification; Supabase's
built-in JWT check must stay off or it would reject Firebase tokens).
**No new secrets are needed**: functions use the platform-provided
`SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY`; `ZAVU_API_KEY` /
`GEMINI_API_KEY` are untouched. No Firebase-side console or rules
changes are needed at any stage.

**Path (a) — access token (recommended).** The owner creates a
Supabase access token (Dashboard → Account → Access Tokens → generate;
the previous `wesal-deploy` token's value is **not** on this machine)
and supplies it once. From this VM, with the Supabase CLI 3.4.0 at
`~/workspace/tools/supabase` (the established no-`link` workflow):
1. `supabase db query` / Management-API SQL (or `supabase migration
   up`) to apply the §4.2 SQL — one execution, verified by re-reading
   the table list.
2. `supabase functions deploy msg-health --project-ref
   wqfoeyxwofkabcpdvzzb` (stage 0), then the stage-2 set the same way.
   The CLI bundles `_shared/` imports correctly — this is the path the
   three live functions were deployed by.
3. Curl smoke suite per stage (§7). Token is used transiently, never
   written into the repo or memory (the standing credential rule).

**Path (b) — owner-guided console (no token).** Possible but heavier,
stated honestly:
1. **SQL**: owner pastes the §4.2 script into Dashboard → SQL Editor
   and runs it (one paste, ~2 minutes) — this part is genuinely easy.
2. **Functions**: the Dashboard editor creates one function at a time
   and does **not** resolve `../_shared/phone.ts` imports. Each
   function must therefore be pasted as a **single-file bundle** (the
   shared helpers inlined). Muse would prepare seven bundle files
   under `supabase/deploy/console-bundle/` for the owner to paste one
   by one, setting each function's name exactly, and confirming
   "Verify JWT" is off per function. ~7 paste cycles with verification
   screenshots — an order of magnitude more owner effort than (a),
   and every future function fix repeats it.

**Blocked stages**: Stage 0 and the server halves of Stages 2–3 are
**blocked** until one of these paths happens — there is no way to
create tables or deploy functions on the project from this machine
without the token, and no client release can light the plane before
its server half exists. **Stage 1 is not blocked** (client-only) and
should proceed first regardless: it fixes the login lockout — the
symptom that started this — on its own.

## 9. Risks, ceilings, monitoring, rollback

### 9.1 The new outer wall: Supabase monthly ceilings

The failover does not abolish ceilings; it moves the wall from
*Firestore's daily quota* (hit constantly) to *Supabase's monthly
ceilings* (distant, but real — stated plainly so they are managed,
not discovered):

- **500 MB database**: text message rows are small (a text message
  with full sender snapshot ≈ 0.5–1 KB in Postgres). 500 MB ≈
  500K–1M text messages. Media bytes never enter (§1). Levers, in
  order: disappearing-message sweep (already piggybacked on
  `msg-send`); view-once rows deleted on view (the ack path can
  hard-delete a view-once row once its `viewed_by` covers all
  participants); a future archival policy (owner decision, not
  assumed here).
- **5 GB egress/month**: delta polls return only new rows; empty
  deltas are ~100-byte responses. The chats-list and inbox payloads
  are summary rows, not histories. History backfill is paged and
  user-driven. This ceiling binds only at far larger scale than the
  invocation budget.
- **500K function invocations/month**: the binding budget — §4.4.
- **Project pause after 1 week of inactivity**: any real usage keeps
  the project awake (the phone backend already lives under this
  property today); a fully abandoned app would pause both the OTP
  backend and the message plane together — a pre-existing condition,
  not a new one.

### 9.2 Monitoring (manual but real)

- `plane_stats` (§4.2) counts every function call per day; one SQL
  query in the dashboard (`select * from plane_stats order by day
  desc`) shows consumption against the 500K budget at a glance.
  Suggested owner/Muse check: weekly, alongside the Supabase
  dashboard's usage page (DB size, egress) — the same visit that
  watches Zavu's credit.
- The admin panel can surface the router state (current plane, health)
  from the client — stage 2 nicety, not a gate.

### 9.3 Rollback, per stage

- **Stage 1**: additive client logic behind existing flows; rollback =
  ship a revert release. The DataStore additions are backward-
  compatible (nullable fields, new keys) — a downgrade ignores them.
- **Stage 2 — the kill switch is the design's core safety property.**
  `system_config/message_plane.plane = "firestore"` (one console
  write, or an admin-panel toggle if built) routes all **new** sends
  back to Firestore for every client that reads it at startup. Because
  merged reads (§5.3) are **unconditional** — not gated on the plane —
  messages already homed on Supabase remain fully readable after a
  rollback. **Rollback never strands data**; it only changes where
  tomorrow's messages go. The same switch serves as the rollout gate
  (D2): dark → admins (10001/10002) → all users, by editing one doc.
- **Stage 3**: media/group routing uses the same switch per data
  kind (separate flags in the same doc); presence rollback = restore
  the Firestore presence path (kept in code until parity is proven).
- **Server side**: functions are stateless and versioned by deploy;
  the SQL is additive (new tables only — nothing existing is altered,
  so there is nothing to un-migrate; the phone/assistant system is
  untouched even in total abandonment of this design).

### 9.4 Residual risks (named, bounded)

- **Chat-mirror squatting** (§4.2): a malicious client could register
  a mirror for a chat id it is not part of, naming an arbitrary
  participant list, before the real participants do (first-write-
  wins). Bounds: the registrant must include themselves; reads/sends
  require caller ∈ mirror; Firestore remains authoritative whenever
  it is reachable — the client cross-checks the mirror against the
  Firestore chat doc on contact and reports mismatch (stage 2 test
  case). The residual window is a chat that goes Supabase-plane
  before any honest participant registers it *and* whose id the
  attacker knows (ids are unguessable UUIDs / deterministic
  `dm_<sorted uids>` — the deterministic support-chat ids are the
  exposed case; support chats are therefore registered by the client
  of the *user opening the chat*, whose uid is in the id itself,
  making a foreign squat detectable on sight). Accepted for stages
  1–2 with the cross-check; a server-side Firestore credential would
  eliminate it and does not exist for this project (§8).
- **Ban lag during an outage** (§3.4): a ban issued while Firestore
  is dead cannot propagate (the ban itself is a Firestore write, so
  it cannot even be *issued* against a dead Firestore — admin writes
  fail too). A ban issued just before an outage is enforced from the
  snapshot (§3.2). The cold-device mirror (D3) deliberately excludes
  ban fields. Net exposure: near zero in practice, stated for
  completeness.
- **Cross-store ordering skew**: both stores stamp with their own
  server clocks; sub-second disagreements can swap two messages sent
  in the same instant by different people. Today's single-store app
  has the analogous client/server skew; the `(effectiveTs,
  messageId)` key keeps the order stable and deterministic even when
  it is a coin-flip between two simultaneous messages.
- **Mixed-version rollout**: older clients (Firestore-only) do not
  see Supabase-homed messages. This is inherent to any plane flip and
  is why D2 recommends an admins-first soak plus the in-app update
  prompt (`system_config/app_update`) pushing the stage-2 build
  before the plane flips for everyone.

## 10. Decisions the owner must make

Only genuine forks; everything else in this document is decided by
the constraints above.

- **D1 — Deployment path (§8)**: supply a fresh Supabase access token
  (path a) vs owner-guided console pasting (path b).
  *Recommendation: (a)* — one token creation (~1 minute of owner
  time) replaces ~7 error-prone paste cycles now and every future
  function fix.
- **D2 — Plane activation scope (§9.3)**: flip `message_plane` for
  all users at once vs admins-first (10001/10002) for a soak period,
  then everyone.
  *Recommendation: admins-first* for several days of real use, then
  flip for all — the switch makes both free, and the soak is the
  only live test this environment cannot simulate.
- **D3 — Cold-login bootstrap mirror (§3.4)**: build `profile_mirrors`
  + the `profile-mirror` function in stage 1/2, or defer.
  *Recommendation: build it* — it is one small table and one small
  function, and it closes the last login-lockout case (returning
  user, new phone, outage day).
- **D4 — Background notification bound (§6)**: accept up to ~90 s
  (worst case ~5 min at deep backoff) notification delay for
  Supabase-plane messages when the Firestore summary co-write did
  not land, in exchange for zero new dependencies and no Realtime
  connection ceiling.
  *Recommendation: accept* — in the common case (Firestore healthy)
  notifications stay instant via the co-write; the bound applies
  only inside the outage the failover exists to survive.
- **D5 — Group chats timing (§2, §7)**: groups join the plane in
  stage 2 alongside 1:1, or in stage 3 after 1:1 has soaked.
  *Recommendation: stage 3* — group mirrors carry the membership
  model (§4.2) at its widest; 1:1 proves it first, and direct chats
  are the owner's proven pain.
