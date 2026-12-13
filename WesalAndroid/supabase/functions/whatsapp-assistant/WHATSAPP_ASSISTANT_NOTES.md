# WhatsApp assistant — research & design notes

Feature: «مساعد وِصال» living on the WESAL WhatsApp Business number
**+201013545227** (Zavu sender `kd73bkrwc88xf1w7r5q3myfp918k00jt`,
channel `md7fnkfhpz1ew93rn0s5txz8818k00r3`). People message the number;
a Supabase Edge Function (`whatsapp-assistant`, this folder) answers via
Gemini — WESAL support + general Q&A — and replies through Zavu.

Sections marked **[DOCUMENTED]** come from Zavu's own docs/skills
(sources at the bottom). Sections marked **[ASSUMED]** are decisions
made in code where the docs are silent or the choice was ours.

---

## 1. Webhook registration — VERDICT: API works (not dashboard-only) [DOCUMENTED]

Sender webhooks are part of the sender resource and can be configured
three ways: dashboard, SDK, or plain REST. For the EXISTING WESAL
sender, one call does it (Bearer = the same Zavu API key the app
backend already holds as the `ZAVU_API_KEY` secret):

```bash
curl -X PATCH https://api.zavu.dev/v1/senders/kd73bkrwc88xf1w7r5q3myfp918k00jt \
  -H "Authorization: Bearer $ZAVU_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "webhookUrl": "https://wqfoeyxwofkabcpdvzzb.supabase.co/functions/v1/whatsapp-assistant",
    "webhookEvents": ["message.inbound"],
    "webhookActive": true
  }'
```

Notes that matter:

- Only `message.inbound` is subscribed. `conversation.new` also fires
  for a first message (the same message then ALSO arrives as
  `message.inbound`) — subscribing to both would double-process, so it
  is deliberately left out.
- The webhook signing secret is returned when the webhook is created
  (and on secret regeneration, `POST /v1/senders/{id}/webhook/secret`)
  and shown only once. Capture it from the PATCH response and store it
  as the Supabase function secret `ZAVU_WEBHOOK_SECRET`.
- Dashboard alternative (exact click-path from the docs): Dashboard →
  select the project → open the WESAL **Sender's settings** → **Add
  Webhook** → enter the function URL above, select `message.inbound` →
  Save (the signing secret is shown there).
- There is also a newer project-wide **v2 webhook**
  (`PUT https://api.zavu.dev/v2/webhook`, one webhook per project,
  events from every sender). We do NOT use it: the v1 sender webhook is
  scoped to exactly this number, which is what the assistant is.
  (The function's parser still tolerates the v2 envelope — see §2.)

## 2. Inbound payload schema [DOCUMENTED]

Envelope (v1 sender webhook):

```json
{
  "id": "evt_1705312200000_abc123",
  "type": "message.inbound",
  "timestamp": 1705312200000,
  "senderId": "kd73bkrwc88xf1w7r5q3myfp918k00jt",
  "projectId": "prj_...",
  "data": { }
}
```

`data` for `message.inbound` (fields the function reads in **bold**):

| Field | Meaning |
|---|---|
| **messageId** | Zavu message ID — the idempotency key |
| **from** | Sender: E.164 phone, or a BSUID (`US.…`) for WhatsApp username contacts who hid their number. Pass it back verbatim as `to` when replying — Zavu accepts both |
| **to** | Our own number (+201013545227) |
| **channel** | `whatsapp` (also sms/telegram/… on other senders) |
| **messageType** | `text`, `image`, `video`, `audio`, `document`, `sticker`, `location`, `contact` |
| **text** | Text body, or the media caption when present |
| contactId | Stable Zavu contact id (present on inbound; absent on reactions) |
| conversationId | Inbox thread id |
| profileName | Sender's WhatsApp profile name |
| providerTimestamp | Provider receive time (Unix ms) |
| content | Media/location/reply context for non-text types |

Other event types on the same webhook (not subscribed, and ignored by
the handler if they ever arrive): `message.queued`, `message.sent`,
`message.delivered`, `message.read`, `message.failed`,
`message.unsupported`, `conversation.new`, `template.status_changed`,
`contact.identity_linked`.

Replying [DOCUMENTED]: `POST /v1/messages` with the event's top-level
`senderId` in the `Zavu-Sender` header and `data.from` as `to` — the
function falls back to the known WESAL sender id when an event carries
no `senderId` (the v2 envelope omits it).

Retries [DOCUMENTED]: a non-2xx answer is retried up to 5 attempts
total (1 min, 5 min, 15 min, 1 hour), each re-signed. This is why the
handler ACKs fast and marks idempotency BEFORE doing any work.

v2 envelope differences [DOCUMENTED]: the event name field is `event`
(its `type` field is the TRANSPORT, e.g. `"whatsapp"` — the parser
prefers `event` whenever present), `from`/`to` also appear at the top
level, and `data` carries the same event data without `senderId`. The
parser accepts both shapes.

## 3. Signature verification [DOCUMENTED]

Header: `X-Zavu-Signature: t=<unix_seconds>[,v1=<hex>][,v2=<hex>]`

- `v1` = `HMAC_SHA256(secret, rawBody)`
- `v2` = `HMAC_SHA256(secret, "{t}.{rawBody}")` — current scheme; new
  senders default to it, older ones stay on `v1` until migrated
  (migration goes through `v1+v2`; a direct v1↔v2 jump is a 400).
- Verify against the RAW body, prefer `v2` when present, reject when
  `|now − t| > 300s`, compare in constant time. A legacy header with a
  bare hex digest (no `t=`) is the oldest v1 form over the body.
- The secret (`whsec_…`) is per-webhook, shown once at creation or
  rotation.

Implemented exactly so in `verifyZavuSignature()` — with one
[ASSUMED] softening: verification only runs when the
`ZAVU_WEBHOOK_SECRET` function secret exists. During initial setup
(secret not yet captured from the registration response) deliveries
are accepted unverified and a warning is logged per delivery, so the
assistant can go live before the secret is wired; once the secret is
set, a bad signature gets a 401 (the documented receiver behaviour)
and everything else still returns 200.

## 4. Behaviour rules implemented [ASSUMED — owner spec]

- **Never touch the OTP flow.** The exact keyword «ابدأ» (after
  normalising diacritics, tatweel, hamza variants, Arabic-Indic digits
  and stray punctuation) returns 200 with no reply. Codes are sent by
  `send-phone-code` exactly as before; the assistant also never asks
  anyone for a password or a verification code (system-prompt rule).
- **Ignored, 200, no reply:** any non-`message.inbound` event; any
  non-WhatsApp channel; messages from +201013545227 itself or where
  `from == to`; media with no caption; empty text.
- **Idempotency:** `wa_assistant_seen.message_id` is inserted
  synchronously before the ACK. Duplicate → stop. If the mark itself
  errors (not a duplicate), the message is skipped rather than risking
  a double reply.
- **Memory:** `wa_assistant_chats.turns` keeps the last 10
  user/assistant entries; a row idle for >24h starts fresh (Meta's
  window — a reply after 24h of silence could not be delivered as a
  free-form message anyway). Only the last 6 entries go to Gemini.
- **Chat key:** normally the sender's E.164 (the `phone_e164` column).
  Zavu warns `from` can flip between phone and BSUID for one person
  and recommends keying on `contactId`; for BSUID senders the row is
  keyed `cid:<contactId>` so their memory/cap stay stable, while the
  reply still goes to the event's `from` verbatim.
- **Caps:** 50 AI replies per sender per Africa/Cairo day (counter in
  the chat row). At the cap, ONE note per day says the daily limit is
  reached; the note itself doesn't consume the counter. Fallback and
  cap texts are fixed friendly Arabic lines; Gemini failures never
  leak raw errors. Replies are truncated at 1,500 chars.
- **Platform ceiling to remember:** Zavu's free plan includes 2,000
  messages/month across the project — OTP codes and assistant replies
  share that pool.

## 5. Latency budget [ASSUMED — owner requirement «عاوز رده سريع»]

Target: typical end-to-end reply ≈ **3–5 seconds** from the inbound
message. Where the time goes and what the code does about it:

| Stage | Budget | Design |
|---|---|---|
| Webhook ACK | < ~300 ms | One single-row insert (idempotency) + optional HMAC; everything else runs in `EdgeRuntime.waitUntil` |
| History + cap | ~100–200 ms | ONE select on `wa_assistant_chats` (turns + counter + cap-note day in a single row) |
| Gemini | ~1.5–3.5 s typical | Primary `gemini-3.5-flash`; 6 s per-model timeout, 15 s total deadline across the chain; `maxOutputTokens` 600; only the last 6 turns of context; lean system prompt |
| Zavu send | ~300–800 ms | Single POST, same call `send-phone-code` already makes |
| Persist | ~100 ms | ONE upsert after a successful send (failed sends store nothing) |

Zavu→function network delivery and Meta's own delivery time are
outside this budget and outside our control.

## 6. Files

- `functions/whatsapp-assistant/index.ts` — the webhook function
  (verify_jwt=false; see `config.toml`).
- `whatsapp_assistant_schema.sql` — the two tables, RLS on, no public
  policies (service role only).
- `deploy_whatsapp_assistant.sh` — applies the SQL and deploys the
  function via the Management API using `SUPABASE_ACCESS_TOKEN` from
  the environment (the r25 activation routes), then prints the Zavu
  registration step from §1.

## Sources

- Webhooks guide (sender + project webhooks, dashboard & API paths):
  https://www.zavu.dev/docs/guides/receiving-messages/webhooks
- Event types & payload examples (message.inbound, BSUID, retries):
  https://www.zavu.dev/docs/guides/receiving-messages/events
- Webhook setup skill (payload fields, reply routing, signature
  algorithm + reference verifiers, retry table):
  https://github.com/zavudev/zavu-skills/blob/HEAD/skills/webhook-setup/SKILL.md
- v2 project webhook (envelope, signature, registration):
  https://www.zavu.dev/docs/api-v2/webhook
- Senders concept (PATCH /v1/senders/{id} webhook update, secret
  regeneration): https://www.zavu.dev/docs/concepts/senders
- Signature migration (v1/v2 schemes, tolerant verifier):
  https://www.zavu.dev/docs/guides/receiving-messages/signature-migration
