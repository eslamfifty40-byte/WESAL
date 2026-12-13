# FIXLOG — Supabase phone-verification backend (round 4, Supabase phase)

Date: 2026-11-27. Supabase project: `wqfoeyxwofkabcpdvzzb` (eu-central-1),
URL `https://wqfoeyxwofkabcpdvzzb.supabase.co`. Firebase project stays
`idyllic-axon-mw1rw` — Firebase remains the app's base (auth, Firestore,
rules); Supabase hosts ONLY the phone-verification backend, because the
Firebase project is a Google-managed project where Cloud Functions cannot
be deployed (no human owner, APIs cannot be enabled, no service-account
keys). No secrets are recorded in this file.

## Files created (repo tree, NOT committed)

- `WesalAndroid/supabase/schema.sql`
- `WesalAndroid/supabase/config.toml` — `verify_jwt = false` for both
  functions (they authenticate Firebase ID tokens themselves; Supabase's
  JWT gate would reject Firebase tokens).
- `WesalAndroid/supabase/functions/_shared/phone.ts` — shared helpers
  mirroring `firebase/functions/src/index.ts`: Firebase ID-token
  verification (RS256, Google JWKS, iss/aud = idyllic-axon-mw1rw),
  `phoneHash = sha256 hex(E.164)` (same hash space as the client's
  `PhoneUtils.sha256Hash`), `codeHash = sha256(code + phoneHash)`,
  E.164 normalization identical to `normalizePhoneE164Server` (Egypt +20
  default, EG national validation `^1[0125][0-9]{8}$`), constants:
  TTL 10 min, resend interval 60 s, max 5 sends/hour/phone, max 5 attempts.
- `WesalAndroid/supabase/functions/send-phone-code/index.ts`
- `WesalAndroid/supabase/functions/verify-phone-code/index.ts`

## Schema — APPLIED

Applied via Management API `POST /v1/projects/{ref}/database/query` →
HTTP 201.

- `phone_verifications(phone_hash PK, code_hash, firebase_uid, expires_at,
  attempts default 0, last_sent_at, send_count default 1,
  send_window_start)` — RLS enabled, NO anon/authenticated policies
  (service-role only). Verified: anon PostgREST read returns `[]` (RLS
  filters all rows).
- `verified_phones(phone_hash PK, firebase_uid UNIQUE, phone_e164,
  verified_at default now())` — RLS enabled; SELECT policy for anon +
  authenticated (contacts discovery); writes only via service role.

## Secret — SET

`ZAVU_API_KEY` set via Management API `POST /v1/projects/{ref}/secrets` →
HTTP 201; confirmed present in the project secret list (name only).

## Deploy — SUCCESS

Supabase CLI 3.4.0 installed at `~/workspace/tools/supabase` (GitHub release
tarball). Both functions deployed from `WesalAndroid/`:

- `send-phone-code` — ACTIVE, version 1, verify_jwt = false.
- `verify-phone-code` — ACTIVE, version 1, verify_jwt = false.

## Tests

- **(a) Bogus Firebase ID token → PASS.** POST send-phone-code with
  `idToken: "bogus.token.value"` → HTTP 401
  `{"ok":false,"error":"unauthenticated",...}`. Same for
  verify-phone-code → 401.
- **(b) Direct Zavu transport test → BLOCKED (account config, not code).**
  POST https://api.zavu.dev/v1/messages with the exact `sendCodeViaZavu`
  shape (`{to, channel, text}`, Bearer key, production Arabic OTP text) to
  the owner's number +201122072195:
  - channel `whatsapp` → **HTTP 400**
    `{"code":"invalid_request","message":"No default sender configured. Please specify a sender via the Zavu-Sender header."}`
  - channel `sms` → **HTTP 400**, identical error.
  The request shape itself was accepted (no schema/field error) — the Zavu
  account simply has NO sender configured. **Owner action needed:** in the
  Zavu dashboard, configure a sender (Connections/Senders — e.g. link the
  WhatsApp Business number or an SMS sender) and either set it as the
  account DEFAULT (then the deployed functions work unchanged) or tell us
  the sender ID so a `Zavu-Sender` header can be added to `sendCodeViaZavu`
  in both the Supabase and Firebase implementations. Until then,
  send-phone-code will store the code row and return
  `503 delivery_failed` — no code can actually be delivered.
- **(c) PostgREST anon read → PASS.** GET
  `/rest/v1/verified_phones?select=phone_hash` with the anon key →
  HTTP 200 `[]`.

Not tested (needs a real Firebase ID token + a configured Zavu sender):
the full send→verify round trip. The gate logic, hashing, rate limits and
uniqueness semantics are line-for-line ports of the reviewed Firebase
implementation.

### Semantic notes vs the Firebase version

- Send REQUIRES a valid Firebase ID token (the Firebase `sendPhoneCode`
  recorded the uid only when signed in; here the gate/linking flows are
  always signed in, and the uid binding is what lets verify reject codes
  requested from another session — `403 session_mismatch`).
- Verify deletes the verification row when the attempt budget is exhausted
  and after a successful bind (Firebase marked `used` instead; net effect
  identical for the client).
- `verified_phones` enforces one uid ↔ one number: if an account verifies
  a NEW number, its registry binding MOVES to the new number (old
  phone_hash row for that uid is deleted). A number bound to a DIFFERENT
  uid → `409 phone_in_use`, checked before the code is consumed.

## Client-facing contract (for the Android rewire)

Base URL: `https://wqfoeyxwofkabcpdvzzb.supabase.co`

Anon key (public client key, safe to embed in the app):
`eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6IndxZm9leXh3b2ZrYWJjcGR2enpiIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU3MzgwMjAsImV4cCI6MjExMTMxNDAyMH0.8rm4kiKBuN-ZNAUR32ao0YOLZfms77juHk3UFRlLzKs`

Function calls: `POST {base}/functions/v1/send-phone-code` and
`POST {base}/functions/v1/verify-phone-code`, headers:
`Authorization: Bearer <anon key>`, `apikey: <anon key>`,
`Content-Type: application/json`. The Firebase ID token goes in the JSON
body (NOT the Authorization header — that slot carries the anon key).

### send-phone-code

Request: `{ "phone": "+201122072195", "idToken": "<Firebase ID token>" }`
(phone may be in any locally-typed form; it is normalized server-side.)

- 200: `{ "ok": true, "channel": "whatsapp" | "sms", "expiresInSeconds": 600 }`
- 400 `{ "ok": false, "error": "invalid_phone", "message": "…" }`
- 401 `{ "ok": false, "error": "unauthenticated", "message": "…" }`
- 429 `{ "ok": false, "error": "rate_limited_resend" | "rate_limited_hourly", "message": "…" }`
- 503 `{ "ok": false, "error": "delivery_failed", "message": "…" }`
- 500 `{ "ok": false, "error": "server_error", "message": "…" }`

### verify-phone-code

Request: `{ "phone": "+201122072195", "code": "123456", "idToken": "<Firebase ID token>" }`

- 200: `{ "ok": true, "phoneHash": "<sha256 hex of E.164>" }`
- 400 `error`: `invalid_phone` | `invalid_code_format` | `code_expired` |
  `too_many_attempts` | `invalid_code`
- 401 `error`: `unauthenticated`
- 403 `error`: `session_mismatch`
- 404 `error`: `code_not_found`
- 409 `error`: `phone_in_use` (number bound to another account)
- 500 `error`: `server_error`

Error bodies always have the shape
`{ "ok": false, "error": "<code>", "message": "<Arabic user message>" }`
(401/403 messages are English; all user-facing validation messages are the
same Arabic strings as the Firebase implementation).

### Gate + contacts discovery reads (PostgREST, anon key)

- Gate check for the signed-in user: GET
  `{base}/rest/v1/verified_phones?select=phone_hash,phone_e164&firebase_uid=eq.<uid>`
  → `[]` = not verified; one row = verified.
- Contacts discovery: GET
  `{base}/rest/v1/verified_phones?select=firebase_uid,phone_hash&phone_hash=in.(<hash1>,<hash2>,…)`
  with the same hashes the client already computes via
  `PhoneUtils.sha256Hash`.

### Phone-only signup (no Gmail)

Unchanged from the agreed design: Firebase Anonymous sign-in (already
enabled) → send/verify against the anonymous uid's ID token → the
registry binds the number to that uid → profile completion proceeds;
linking a Google credential later keeps the same uid, so the binding
survives.

## Remaining blockers

1. **Zavu sender not configured** (owner, dashboard) — blocks actual code
   delivery; see test (b).
2. Android client still calls the Firebase callables — rewire to the
   contract above (separate task).
3. The Firebase functions implementation remains undeployable on the
   managed project; keep both implementations' Zavu shape in sync if the
   `Zavu-Sender` header becomes necessary.

## Addendum 2026-11-27 06:44 — Zavu sender configured, transport PROVEN
- Zavu account had NO sender (POST /v1/messages -> 400 "No default sender configured"). Owner's own number could not be used (not a project number). Created sender via API: POST /v1/senders {"name":"WESAL","enableSmsOneway":true,"setAsDefault":true} -> id kd70wjb4gqwdjh3v91pptys87n8k0f5v, channels ["sms_oneway"], isDefault true.
- Live transport test: POST /v1/messages {to:+201122072195, channel:"sms_oneway", Arabic OTP text, code 246810} -> message jx76g9j4kqd9e5g2g9zwjh7zcd8k1kk4, status queued -> DELIVERED (providerMessageId sms-6b090a94c120e, charged cost 0 on the free plan). Owner confirmed receipt by SMS.
- send-phone-code updated: sendCodeViaZavu now attempts only "sms_oneway" (the sender's sole channel; WhatsApp needs a linked WhatsApp Business number — future) and redeployed successfully (v2). WhatsApp-first behaviour is retired until a WABA sender exists.
