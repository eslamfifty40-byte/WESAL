# FIXLOG R32 — Admin panel outage mirror (admin-directory)

**Status:** BUILT on branch `r32-admin-mirror` (code + branch CI only).
NOT merged, NOT released, server NOT deployed — merge/release/deploy
return to the coordinator. The client ships dark-safe: until the
deploy steps below run, the new function is absent (404 →
`store_unavailable` from the transport), every fallback attempt fails
softly, and the panel behaves exactly as r31 on healthy days and
shows the honest unavailable state (never fabricated zeros) on dead
ones.

## Trigger

Owner's screenshots, 2026-11-29 08:12 (Firestore quota-dead
morning): the admin panel showed **every statistic as 0** and the
account lists empty — «مفيش أي إحصائيات ولا كأن في حسابات مسجلة».
The owner approved this fix under his standing law: LOSE NOTHING —
no account/feature/data changes; Firebase stays the registry of
record; the mirror is display-only.

## Proven root cause (from the shipped code)

- `UserRepositoryImpl.computeAdminStats()` walked the users
  collection in pages; when the FIRST page fetch failed (quota), it
  returned `AdminDashboardStats()` — an all-zeros object
  indistinguishable from a real "zero accounts" answer. The panel
  rendered the zeros as truth.
- `getAdminUsersList()` likewise returned `emptyList()` on fetch
  failure — indistinguishable from an empty user base.
- The admin panel had NO fallback source: unlike profiles (r25/r29/
  r30), its reads were Firestore-only.

## Design

Same pattern as the r25 directory plane, scoped to the panel:

1. **Server — new Edge Function `admin-directory`**
   (`WesalAndroid/supabase/functions/admin-directory/index.ts`):
   - Pattern A like every plane function: `verify_jwt=false`
     (config.toml entry added), Firebase ID token verified in-code
     via `_shared/phone.ts`, service-role reads, `{ok:…}` envelope,
     `plane_stats` metering.
   - **Admin-only, enforced server-side**: after token verification
     the caller uid must be one of the two admin uids — 10001
     `fxKvKnbnksPqZyO7rQjTzxIKzzP2`, 10002
     `D6Z812za9ZNUW0kAt7SaFD3a9UN2` — everyone else gets
     `403 {ok:false,error:"forbidden"}`. The client-side panel gate
     is unchanged and remains a convenience only.
   - `action:"stats"` — aggregates over `profile_mirrors` +
     `presence_state`: total, verified, registered windows
     (24h / 2d / 7d / 30d, from `created_at_ms`, `> 0` rows only),
     online now (`is_online` + heartbeat inside the app's 360s
     read-side freshness window, heartbeat > 0), offline =
     total − online, active windows (24h / 7d / 30d from
     `last_seen_ms`). Any failed count → whole call fails
     (`store_unavailable`) rather than returning partial numbers.
   - `action:"users"` — paginated (limit clamped 1..100, offset),
     ordered newest-registration-first, optional search (all-digits
     → `numeric_id` equality; otherwise display-name / publicId
     ilike). Each row carries the profile-mirror display fields +
     `createdAtMs` + presence (online honours the row's
     `online_hidden`, last-seen honours `last_seen_hidden`). Returns
     the filtered `total` alongside the page.
   - **Privacy**: no phone number, no phone hash, no email, no ban /
     moderation field is ever returned — only display/identity
     fields the admin UI already shows admins from Firestore.

2. **Mirror extension — registration time (ADDITIVE ONLY)**
   `profile_mirrors` had NO registration-time column (only
   `updated_at`, the mirror write time), so registered-window stats
   were impossible honestly. Added:
   - SQL: `alter table … add column if not exists created_at_ms
     bigint not null default 0` — end of `schema.sql` ("Stage 5
     (r32)") + deployable copy `admin_directory_schema.sql`.
     Existing rows keep working (0 = unknown, excluded from the
     windows exactly like Firestore docs with `createdAt = 0`).
   - `profile-mirror` function: accepts `profile.createdAtMs`,
     stores it **write-stable** (a stored value only moves up to the
     max a publish carried — a publish that read 0 can never erase
     it), and returns `createdAtMs` in `get` rows.
   - Client publisher: `SupabaseDirectoryClient.upsertOwnMirror`
     now sends `user.createdAt` (the Firestore doc field);
     `ProfileMirrorRow` gains `createdAtMs` (default 0) and
     `fetchMirrors` parses it. No other publish/read behavior
     changed. NOTE: the profile-mirror REDEPLOY also activates the
     r30-prepared `MAX_MEDIA_TEXT = 500_000` cap that has been
     sitting in the repo undeployed (the pending profile-mirror
     todo) — flagged here and in the deploy script so it is a
     decision, not a surprise.

3. **Client wiring — failure-visible loads + pure merge logic**
   - New pure logic `core/util/AdminMirrorFallbackLogic.kt`:
     `statsDisplay(firestore, mirror)` / `usersDisplay(firestore,
     mirror)` under the pinned contract — a LOADED Firestore value
     always wins (null is the only failure signal; an empty/zero
     loaded answer is a real answer); the mirror fills only on
     failure; ban/hidden/deleted are marked unavailable in mirror
     mode; both-failed ⇒ null / `ListSource.UNAVAILABLE`.
   - `UserRepositoryImpl`: the stats walk and the users-list fetch
     were extracted VERBATIM into failure-visible privates
     (`fetchStatsUsers()` — null only on first-page failure, later
     page failures keep the long-standing partial behavior;
     `fetchAdminUsersFromFirestore()` — null only when the main
     query failed; the owner-10001 top-up keeps its tolerance).
     `computeAdminStats()` / `getAdminUsersList()` keep their exact
     existing contracts on top of them. New interface methods:
     `loadAdminStats()`, `loadAdminUsers(limit)` (mirror paged in
     server-capped pages of 100; a failed page fails the mirror load
     rather than presenting a partial list as complete),
     `searchAdminMirrorUsers(query)`. All three keep the existing
     `getCurrentAdminPermissions().hasAnyAccess()` gate.
   - New transport `SupabaseAdminDirectoryClient` over the shared
     `SupabaseFunctionCaller` (PRESENCE_PROFILES traffic class —
     same health/pin machinery as the directory plane).
   - Admin panel (`AdminVerificationScreen`): `refreshAll` /
     `refreshUsersOnly` now use the failure-aware loads. New VM
     state: `statsFromMirror`, `statsUnavailableFields`,
     `statsUnavailable`, `usersFromMirror`, `usersUnavailable`.
     Rendering: mirror mode shows an Arabic «من المرآة الاحتياطية»
     note in the overview, statistics, and users sections;
     unavailable statistics render **«—»** and are not tappable
     (overview KPIs included); both-failed shows an honest
     «تعذر تحميل…» note and — for stats — leaves any previously
     loaded numbers on screen instead of zeroing them. While the
     users list is mirror-sourced, the panel search is served by
     the mirror search instead of failing into an empty result.
     Admin ACTIONS (verify/ban/frame/inspect…) are untouched: they
     still run against Firestore and fail honestly there during an
     outage, exactly as before.

## Tests

`R32LogicTest` — 10 tests pinning the merge contract (Firestore
wins incl. loaded-zeros; mirror fills + unsupported set is exactly
{BANNED, HIDDEN, DELETED}; both-failed stats ⇒ null; loaded-empty
mirror is shown as mirror zeros, not unavailable; users list
Firestore-wins incl. loaded-empty; both-failed ⇒ UNAVAILABLE).
Server functions validated by esbuild transpile (no deno on this
VM, as in previous rounds).

## Deploy steps for the coordinator (NOT run by this build)

Needs the standing transient-token session (Database RW + Edge
Functions RW for `wqfoeyxwofkabcpdvzzb`, supplied by the owner,
deleted after use):

```bash
export SUPABASE_ACCESS_TOKEN=<token>
cd WesalAndroid/supabase
./deploy_admin_directory.sh
```

The script: (1) applies `admin_directory_schema.sql`; (2) deploys
`admin-directory`; (3) redeploys `profile-mirror` (createdAtMs +
the r30 media-cap note above); (4) unauthenticated probes expecting
the 401 envelope. Full procedure + acceptance checks (incl. the
non-admin 403 check) in `supabase/R32_DEPLOY_RUNBOOK.md`. Then the
client round can be merged/released as usual; the fallback lights
up with no further client change. Recommended order: deploy the
server half BEFORE or WITH the client release — either way is safe
(dark-safe client), but the fallback only works once both halves
exist.

## Honest limits — what the mirror cannot support

- **Banned / hidden-from-search / deleted counts**: NOT served and
  NOT faked. The mirror deliberately carries no moderation fields
  (design §3.4); in mirror mode the panel shows «—» for these three.
- **Totals are mirror totals**: `profile_mirrors` only contains
  accounts whose r25+ clients have published a mirror (own-profile
  snapshot refresh points). An account that has not run an r25+
  build since is absent from mirror totals and lists. Firestore
  remains the registry of record; mirror numbers are labelled as
  mirror-sourced in the UI.
- **Registered windows undercount until republishing**: rows
  published before r32 carry `created_at_ms = 0` and are excluded
  from the today/2d/week/month windows (the total still counts
  them). The windows become accurate per-account as each owner's
  r32+ client republishes its own profile. There is NO backfill —
  none was faked.
- **Verified count** reads the mirror's raw `is_verified` flag; the
  Firestore path counts through `toWesalUser`'s expiry-aware
  effective verification, so during an outage the mirror's verified
  count can differ slightly for badges that expired but whose
  owners have not republished since.
- **Online-now edge**: the mirror requires a stamped heartbeat
  (> 0) inside 360 s; the Firestore read path additionally treats
  a never-stamped doc flag as online (legacy `heartbeat == 0`
  quirk in `PresenceWriteGate.isWithinFreshnessWindow`). Counts
  can differ by that edge during an outage.
- **Mirror users are display rows**: fields the mirror does not
  carry (email, ban state, sessions, private data) are empty on
  fallback list rows; the panel's per-user actions and the full
  inspect view still read Firestore and will fail honestly during
  the outage — unchanged behavior, now labelled by the mirror note.
- **Stats walk partial-page behavior** (pre-existing): if a LATER
  stats page fails, Firestore stats compute over the loaded pages
  and count as "loaded" — the mirror does not engage. Unchanged
  from r4-era behavior; only the first-page (total-failure) case
  was the fabricated-zeros bug.

## Regression discipline

Diff scope is limited to: the admin screen, the two extracted
repository fetches (+ new methods), the directory publisher (+1
field), models (+1 field, +1 data class), the interface (+3
methods), the new logic/client/function files, and the supabase
schema/config/runbook/script. Healthy-day behavior is byte-identical
by construction: the mirror is consulted only after a Firestore
load has already failed, and the extracted fetches are verbatim
moves (same queries, same mapping, same counting). Untouched: r18
dedupe + welcome-chat lock, r20–r22 call work, r23–r28 plane
switching, r29/r30 profile fallbacks, r31 link switch, message
plane, presence publishing cadence. Package name, Firebase project,
google-services.json unchanged; nothing paid.

## Commit hygiene note

`supabase/config.toml` already carried an UNCOMMITTED stray change
(the cancelled whatsapp-assistant `verify_jwt` entry) before this
round. The r32 `[functions.admin-directory]` entry was appended in
the same file; the commit stages ONLY the admin-directory hunk of
config.toml (via a selective patch), leaving the stray entry
uncommitted in the working tree, untouched.
