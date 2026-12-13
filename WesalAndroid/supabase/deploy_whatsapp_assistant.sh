#!/usr/bin/env bash
# Deploy the «مساعد وِصال» WhatsApp assistant backend:
#   1. whatsapp_assistant_schema.sql  (wa_assistant_seen + wa_assistant_chats)
#   2. the whatsapp-assistant Edge Function (verify_jwt = false)
# via the Supabase Management API — the same routes used for the r25
# activation (see hidden_audit/FIXLOG_R25.md ACTIVATION addendum).
#
# Usage:
#   SUPABASE_ACCESS_TOKEN=<token> ./deploy_whatsapp_assistant.sh
#
# The token needs Database read+write and Edge Functions read+write on
# the project. It is read from the environment ONLY: never hardcode it
# here, and this script never echoes it.
set -euo pipefail

REF="wqfoeyxwofkabcpdvzzb"
SLUG="whatsapp-assistant"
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
echo "==> Step 1/3: applying whatsapp_assistant_schema.sql"
SQL_FILE="whatsapp_assistant_schema.sql"
[ -f "$SQL_FILE" ] || fail "missing $SQL_FILE"

# Build the {"query": ...} JSON body without ever printing the token.
if command -v python3 >/dev/null 2>&1; then
  BODY=$(python3 -c 'import json,sys; print(json.dumps({"query": open(sys.argv[1]).read()}))' "$SQL_FILE")
elif command -v jq >/dev/null 2>&1; then
  BODY=$(jq -n --rawfile q "$SQL_FILE" '{query: $q}')
else
  fail "need python3 or jq to build the SQL request body"
fi

HTTP=$(curl -s -o /tmp/wa_sql_resp.json -w "%{http_code}" -X POST \
  "${API}/database/query" \
  -H "$AUTH" -H "Content-Type: application/json" \
  -d "$BODY")
if [ "$HTTP" = "200" ] || [ "$HTTP" = "201" ]; then
  echo "    SUCCESS (HTTP $HTTP): tables wa_assistant_seen + wa_assistant_chats applied"
else
  echo "    Response body:" >&2; cat /tmp/wa_sql_resp.json >&2; echo >&2
  fail "schema apply returned HTTP $HTTP"
fi

# ----------------------------------------------------------------------
echo "==> Step 2/3: deploying Edge Function '${SLUG}' (verify_jwt=false)"
FN_DIR="functions/${SLUG}"
[ -f "${FN_DIR}/index.ts" ] || fail "missing ${FN_DIR}/index.ts"
[ -f "functions/_shared/phone.ts" ] || fail "missing functions/_shared/phone.ts"

METADATA="{\"name\":\"${SLUG}\",\"entrypoint_path\":\"index.ts\",\"verify_jwt\":false}"
HTTP=$(curl -s -o /tmp/wa_fn_resp.json -w "%{http_code}" -X POST \
  "${API}/functions/deploy?slug=${SLUG}" \
  -H "$AUTH" \
  -F "metadata=${METADATA};type=application/json" \
  -F "file=@${FN_DIR}/index.ts;filename=index.ts" \
  -F "file=@functions/_shared/phone.ts;filename=../_shared/phone.ts")
if [ "$HTTP" = "200" ] || [ "$HTTP" = "201" ]; then
  echo "    SUCCESS (HTTP $HTTP): function deployed"
else
  echo "    Response body:" >&2; cat /tmp/wa_fn_resp.json >&2; echo >&2
  fail "function deploy returned HTTP $HTTP"
fi

# ----------------------------------------------------------------------
echo "==> Step 3/3: verifying the function is ACTIVE with verify_jwt=false"
HTTP=$(curl -s -o /tmp/wa_fn_get.json -w "%{http_code}" \
  "${API}/functions/${SLUG}" -H "$AUTH")
[ "$HTTP" = "200" ] || fail "verify GET returned HTTP $HTTP"
grep -q '"ACTIVE"' /tmp/wa_fn_get.json \
  && echo "    SUCCESS: status ACTIVE" \
  || echo "    WARNING: status field not ACTIVE in response — check the dashboard"
if grep -q '"verify_jwt":false' /tmp/wa_fn_get.json; then
  echo "    SUCCESS: verify_jwt=false"
else
  echo "    WARNING: verify_jwt not confirmed false — check the dashboard"
fi

rm -f /tmp/wa_sql_resp.json /tmp/wa_fn_resp.json /tmp/wa_fn_get.json

cat <<EOF

All deploy steps done. Function URL:
  https://${REF}.supabase.co/functions/v1/${SLUG}

REMAINING SETUP (one-time, see WHATSAPP_ASSISTANT_NOTES.md next to the
function for the full notes):
  1. Register the webhook on the WESAL Zavu sender (API, Bearer is the
     Zavu API key — the same one held in the ZAVU_API_KEY secret):
       curl -X PATCH https://api.zavu.dev/v1/senders/kd73bkrwc88xf1w7r5q3myfp918k00jt \\
         -H "Authorization: Bearer \$ZAVU_API_KEY" \\
         -H "Content-Type: application/json" \\
         -d '{"webhookUrl":"https://${REF}.supabase.co/functions/v1/${SLUG}","webhookEvents":["message.inbound"],"webhookActive":true}'
  2. The response carries the webhook signing secret (shown once).
     Store it as the ZAVU_WEBHOOK_SECRET secret of this function so
     signatures get verified; until then the function runs unverified
     and logs a warning per delivery.
EOF
