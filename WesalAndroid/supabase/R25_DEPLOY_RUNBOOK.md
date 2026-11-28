# R25 deploy runbook — Stages 3A + 4 server half

The r25 client ships DARK-SAFE: every new plane arm is health-gated
and falls back to Firestore, so nothing below is required for the app
to behave exactly as r24. Running this runbook is what lights the
presence/profile mirror arm and the call-signaling arm.

## The one owner step

Deployments need a Supabase access token with **Database read+write
and Edge Functions read+write** for project `wqfoeyxwofkabcpdvzzb`
(the "wesal-full" profile — Dashboard → Account → Access Tokens →
Generate, permissions selected explicitly; the stored connector
credential is read-only-narrow and cannot deploy). Per the standing
arrangement the owner supplies the token transiently in a deploy
session (read from stdin, held in memory, never stored).

With the token in hand, from a session that has the repo checked out:

```bash
export SUPABASE_ACCESS_TOKEN=<supplied transiently, never committed>
REF=wqfoeyxwofkabcpdvzzb
cd WesalAndroid/supabase
```

## 1. Apply the schema section

Run the "Stages 3A + 4" section at the end of `schema.sql` (it is
idempotent — `create table if not exists` / `add column if not
exists` / `create or replace function` throughout), either through
the Management API database query endpoint (the connector helper's
`query --sql-file` with a full-access token) or by pasting that
section into Dashboard → SQL Editor.

Verify afterwards:

```sql
select table_name from information_schema.tables
 where table_schema = 'public'
   and table_name in ('presence_state', 'call_signals', 'call_candidates');
-- expect 3 rows; profile_mirrors must now carry display_name etc.:
select column_name from information_schema.columns
 where table_name = 'profile_mirrors' and column_name = 'display_name';
-- expect 1 row
```

## 2. Deploy the seven functions

Multipart deploy route (the proven one — `POST
/v1/projects/wqfoeyxwofkabcpdvzzb/functions/deploy?slug=<slug>` with a
`metadata` part `{name, entrypoint_path: "index.ts", verify_jwt:
false}` and `file` parts `index.ts`, `../_shared/phone.ts`,
`../_shared/msg.ts`), or the Supabase CLI from this directory:

```bash
for f in profile-mirror presence-set presence-get \
         call-create call-update call-candidates call-poll; do
  ~/workspace/tools/supabase functions deploy "$f" --project-ref $REF
done
```

Verify: the functions list shows all seven ACTIVE with
`verify_jwt = false`.

## 3. Smoke test (two signed-in test accounts A and B)

With a Firebase ID token for A (and B) in hand:

```bash
B=https://wqfoeyxwofkabcpdvzzb.supabase.co/functions/v1
K=<the project's public anon key>
# presence round-trip
curl -s -X POST $B/presence-set -H "Authorization: Bearer $K" -H "apikey: $K" \
  -d "{\"idToken\":\"$TOKEN_A\",\"isOnline\":true,\"lastSeenMs\":$(date +%s)000}"
curl -s -X POST $B/presence-get -H "Authorization: Bearer $K" -H "apikey: $K" \
  -d "{\"idToken\":\"$TOKEN_B\",\"uids\":[\"$UID_A\"]}"
# expect A's row with isOnline=true

# profile mirror round-trip
curl -s -X POST $B/profile-mirror -H "Authorization: Bearer $K" -H "apikey: $K" \
  -d "{\"idToken\":\"$TOKEN_A\",\"op\":\"upsert\",\"profile\":{\"displayName\":\"Smoke A\"}}"
curl -s -X POST $B/profile-mirror -H "Authorization: Bearer $K" -H "apikey: $K" \
  -d "{\"idToken\":\"$TOKEN_B\",\"op\":\"get\",\"uids\":[\"$UID_A\"]}"
# expect displayName "Smoke A" and NO phoneHash field in B's view

# call signaling round-trip (A calls B)
curl -s -X POST $B/call-create -H "Authorization: Bearer $K" -H "apikey: $K" \
  -d "{\"idToken\":\"$TOKEN_A\",\"call\":{\"callId\":\"smoke-1\",\"calleeId\":\"$UID_B\",\"offerSdp\":\"v=0 smoke\",\"startedAtMs\":$(date +%s)000}}"
curl -s -X POST $B/call-poll -H "Authorization: Bearer $K" -H "apikey: $K" \
  -d "{\"idToken\":\"$TOKEN_B\",\"mode\":\"inbox\"}"
# expect smoke-1 in B's inbox
curl -s -X POST $B/call-update -H "Authorization: Bearer $K" -H "apikey: $K" \
  -d "{\"idToken\":\"$TOKEN_B\",\"callId\":\"smoke-1\",\"op\":\"ackRing\"}"
curl -s -X POST $B/call-update -H "Authorization: Bearer $K" -H "apikey: $K" \
  -d "{\"idToken\":\"$TOKEN_A\",\"callId\":\"smoke-1\",\"op\":\"status\",\"status\":\"ENDED\",\"durationSeconds\":0}"
# then delete the smoke rows:
#   delete from call_signals where call_id = 'smoke-1';
```

## 4. Activation

Nothing else. The r25 client detects the functions on its own
(health probes succeed → the arms engage per class; the fleet kill
switches are the `presencePlane` / `callPlane` fields of
`system_config/message_plane` — set either to `"firestore"` to pin
that class to Firestore, delete the field to restore automatic).
