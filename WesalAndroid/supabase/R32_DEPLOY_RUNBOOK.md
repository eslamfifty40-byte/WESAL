# R32 deploy runbook — admin-directory (admin panel outage mirror)

The r32 client ships DARK-SAFE: the admin panel consults
`admin-directory` only when a Firestore load has already FAILED, and
every failure of the function itself degrades to the honest
"unavailable" state — never to a fabricated number. Nothing below is
required for the app to behave exactly as r31 on a healthy day.
Running this runbook is what lights the mirror fallback.

## The one owner step

Deployments need a Supabase access token with **Database read+write
and Edge Functions read+write** for project `wqfoeyxwofkabcpdvzzb`
(the standing transient-token arrangement — Dashboard → Account →
Access Tokens → Generate, permissions selected explicitly; the stored
connector credential is read-only-narrow and cannot deploy). Per the
standing arrangement the owner supplies the token transiently in a
deploy session (read from stdin / environment, held in memory, never
stored), and it is deleted in the same session afterwards.

## Steps (scripted)

```bash
export SUPABASE_ACCESS_TOKEN=<token>
cd WesalAndroid/supabase
./deploy_admin_directory.sh
```

The script performs, in order:

1. **SQL** — applies `admin_directory_schema.sql` via the Management
   API database endpoint: ONE additive statement,
   `alter table public.profile_mirrors add column if not exists
   created_at_ms bigint not null default 0`. Idempotent. (The same
   section lives at the end of `schema.sql` as "Stage 5 (r32)".)
2. **Deploy `admin-directory`** (new) — multipart deploy route,
   `verify_jwt: false`, files `index.ts` + `../_shared/phone.ts` +
   `../_shared/msg.ts`; then verifies ACTIVE + verify_jwt=false.
3. **Redeploy `profile-mirror`** — same route. This publishes the
   r32 `createdAtMs` support AND, riding along, the r30-prepared
   `MAX_MEDIA_TEXT = 500_000` media cap (documented in the repo
   source since r30; the client has been written against it since
   r30, withholding over-cap media — after this redeploy such media
   publishes properly instead of as "").
4. **Smoke probes** — unauthenticated POSTs to both functions must
   flip to / stay at `401 {"ok":false,"error":"unauthenticated"}`.

Manual equivalent (Dashboard SQL Editor + CLI) works too: paste
`admin_directory_schema.sql` into the SQL Editor, then
`supabase functions deploy admin-directory profile-mirror
--project-ref wqfoeyxwofkabcpdvzzb`.

## Acceptance checks (after deploy)

- Unauthenticated POST to `admin-directory` → 401 envelope (script
  step 4 covers this).
- POST with a NON-admin Firebase ID token → `403
  {"ok":false,"error":"forbidden"}` (the two-uid allowlist is
  enforced inside the function).
- POST `{action:"stats"}` with an admin token (10001/10002) → 200
  with the stats object; `{action:"users"}` → 200 with rows + total.
- In-app (r32 client, admin account): statistics + account lists are
  byte-identical to r31 while Firestore is healthy; during a
  Firestore outage they fill from the mirror with the «من المرآة
  الاحتياطية» note, and banned/hidden/deleted show «—».
- `profile_mirrors.created_at_ms` begins populating as r32 clients
  publish their own profiles (own-profile snapshot refresh points);
  no backfill exists or is faked — pre-r32 rows keep 0 until their
  owner's client republishes.

## Rollback

- Client side: the fallback is consulted only on Firestore failure;
  shipping any later client without it restores r31 behaviour.
- Server side: `admin-directory` can be deleted from the dashboard
  with zero effect on the rest of the plane (the client degrades to
  the honest unavailable state). The `created_at_ms` column is
  additive and inert if left in place; `profile-mirror` can be
  redeployed from the previous revision if ever needed.
