#!/usr/bin/env bash
# Deploy the r32 admin-directory backend:
#   1. admin_directory_schema.sql  (profile_mirrors.created_at_ms — additive)
#   2. the admin-directory Edge Function (verify_jwt = false) — NEW
#   3. the profile-mirror Edge Function REDEPLOY (adds createdAtMs
#      publishing; this redeploy also activates the r30-prepared
#      MAX_MEDIA_TEXT = 500_000 media cap that has been sitting in the
#      repo undeployed — see hidden_audit/FIXLOG_R30.md)
# via the Supabase Management API — the same routes used for the r25
# activation (see hidden_audit/FIXLOG_R25.md ACTIVATION addendum).
#
# Usage:
#   SUPABASE_ACCESS_TOKEN=<token> ./deploy_admin_directory.sh
#
# The token needs Database read+write and Edge Functions read+write on
# the project. It is read from the environment ONLY: never hardcode it
# here, and this script never echoes it.
set -euo pipefail

REF="wqfoeyxwofkabcpdvzzb"
API="https://api.supabase.com/v1/projects/${REF}"
cd "$(dirname "$0")"

if [ -z "${SUPABASE_ACCESS_TOKEN:-}" ]; then
  echo "FAILURE: SUPABASE_ACCESS_TOKEN is not set." >&2
  echo "Export a token with Database + Edge Functions read/write for project ${REF} first." >&2
  exit 1
fi

AUTH="Authorization: Bearer ${SUPABASE_ACCESS_TOKEN}"

fail() { echo "FAILURE: $1" >&2; exit 1; }

# ----------------------------------------------------------------------
echo "==> Step 1/4: applying admin_directory_schema.sql (additive column)"
SQL_FILE="admin_directory_schema.sql"
[ -f "$SQL_FILE" ] || fail "missing $SQL_FILE"

if command -v python3 >/dev/null 2>&1; then
  BODY=$(python3 -c 'import json,sys; print(json.dumps({"query": open(sys.argv[1]).read()}))' "$SQL_FILE")
elif command -v jq >/dev/null 2>&1; then
  BODY=$(jq -n --rawfile q "$SQL_FILE" '{query: $q}')
else
  fail "need python3 or jq to build the SQL request body"
fi

HTTP=$(curl -s -o /tmp/r32_sql_resp.json -w "%{http_code}" -X POST \
  "${API}/database/query" \
  -H "$AUTH" -H "Content-Type: application/json" \
  -d "$BODY")
if [ "$HTTP" = "200" ] || [ "$HTTP" = "201" ]; then
  echo "    SUCCESS (HTTP $HTTP): profile_mirrors.created_at_ms present"
else
  echo "    Response body:" >&2; cat /tmp/r32_sql_resp.json >&2; echo >&2
  fail "schema apply returned HTTP $HTTP"
fi

# ----------------------------------------------------------------------
deploy_fn() {
  local slug="$1"
  local fn_dir="functions/${slug}"
  [ -f "${fn_dir}/index.ts" ] || fail "missing ${fn_dir}/index.ts"
  [ -f "functions/_shared/phone.ts" ] || fail "missing functions/_shared/phone.ts"
  [ -f "functions/_shared/msg.ts" ] || fail "missing functions/_shared/msg.ts"

  local metadata="{\"name\":\"${slug}\",\"entrypoint_path\":\"index.ts\",\"verify_jwt\":false}"
  local http
  http=$(curl -s -o /tmp/r32_fn_resp.json -w "%{http_code}" -X POST \
    "${API}/functions/deploy?slug=${slug}" \
    -H "$AUTH" \
    -F "metadata=${metadata};type=application/json" \
    -F "file=@${fn_dir}/index.ts;filename=index.ts" \
    -F "file=@functions/_shared/phone.ts;filename=../_shared/phone.ts" \
    -F "file=@functions/_shared/msg.ts;filename=../_shared/msg.ts")
  if [ "$http" = "200" ] || [ "$http" = "201" ]; then
    echo "    SUCCESS (HTTP $http): ${slug} deployed"
  else
    echo "    Response body:" >&2; cat /tmp/r32_fn_resp.json >&2; echo >&2
    fail "deploy of ${slug} returned HTTP $http"
  fi

  http=$(curl -s -o /tmp/r32_fn_get.json -w "%{http_code}" \
    "${API}/functions/${slug}" -H "$AUTH")
  [ "$http" = "200" ] || fail "verify GET for ${slug} returned HTTP $http"
  grep -q '"ACTIVE"' /tmp/r32_fn_get.json \
    && echo "    SUCCESS: ${slug} status ACTIVE" \
    || echo "    WARNING: ${slug} status field not ACTIVE — check the dashboard"
  if grep -q '"verify_jwt":false' /tmp/r32_fn_get.json; then
    echo "    SUCCESS: ${slug} verify_jwt=false"
  else
    echo "    WARNING: ${slug} verify_jwt not confirmed false — check the dashboard"
  fi
}

echo "==> Step 2/4: deploying Edge Function 'admin-directory' (verify_jwt=false)"
deploy_fn "admin-directory"

echo "==> Step 3/4: redeploying Edge Function 'profile-mirror' (createdAtMs + r30 media cap)"
deploy_fn "profile-mirror"

# ----------------------------------------------------------------------
echo "==> Step 4/4: unauthenticated smoke probes (expect the 401 envelope)"
for slug in admin-directory profile-mirror; do
  HTTP=$(curl -s -o /tmp/r32_probe.json -w "%{http_code}" -X POST \
    "https://${REF}.supabase.co/functions/v1/${slug}" \
    -H "Content-Type: application/json" \
    -d '{}')
  if [ "$HTTP" = "401" ] && grep -q '"unauthenticated"' /tmp/r32_probe.json; then
    echo "    SUCCESS: ${slug} answers 401 {ok:false,error:\"unauthenticated\"}"
  else
    echo "    WARNING: ${slug} probe returned HTTP $HTTP — body:" >&2
    cat /tmp/r32_probe.json >&2; echo >&2
  fi
done

rm -f /tmp/r32_sql_resp.json /tmp/r32_fn_resp.json /tmp/r32_fn_get.json /tmp/r32_probe.json

cat <<EOF

All deploy steps done. Function URLs:
  https://${REF}.supabase.co/functions/v1/admin-directory
  https://${REF}.supabase.co/functions/v1/profile-mirror

ACCEPTANCE (authenticated, from the r32 client on an admin account):
  1. Sign in as 10001 or 10002, open the admin panel — statistics and
     account lists behave exactly as before while Firestore is healthy
     (the mirror is never consulted on the healthy path).
  2. The mirror fills in only when a Firestore load FAILS: mirror
     numbers carry the «من المرآة الاحتياطية» note, and the
     banned / hidden / deleted rows show «—» (the mirror holds no
     moderation fields by design).
  3. A NON-admin Firebase account calling admin-directory directly
     must get 403 {ok:false,error:"forbidden"}.
  4. profile_mirrors.created_at_ms starts filling as r32 clients
     publish their own profiles; accounts whose clients never run
     r32+ keep created_at_ms = 0 and are excluded from the
     registered-window statistics (total still counts them).
Then DELETE the transient access token (Dashboard → Account →
Access Tokens), per the standing arrangement.
EOF
