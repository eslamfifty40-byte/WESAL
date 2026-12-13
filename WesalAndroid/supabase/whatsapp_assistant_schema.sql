-- «مساعد وِصال» on WhatsApp (whatsapp-assistant Edge Function).
--
-- Two service-role-only tables:
--   wa_assistant_seen  — idempotency marks, one row per inbound Zavu
--                        message id the webhook has accepted. A Zavu
--                        retry of the same delivery (or a re-delivery)
--                        hits the primary key and never produces a
--                        second reply.
--   wa_assistant_chats — one row per conversation partner: the last
--                        ~10 turns (jsonb), the per-day reply counter
--                        (50/day cap, Africa/Cairo day) and the day the
--                        cap note was last sent.
--
-- The chat key (phone_e164) is the sender's E.164 number in the normal
-- case; for WhatsApp username (BSUID) contacts it holds "cid:<zavu
-- contact id>" instead — see WHATSAPP_ASSISTANT_NOTES.md.
--
-- Idempotent: safe to re-run.

create table if not exists public.wa_assistant_seen (
  message_id text primary key,
  created_at timestamptz not null default now()
);

-- Lets a periodic cleanup delete old marks cheaply
-- (delete from wa_assistant_seen where created_at < now() - interval '7 days').
create index if not exists wa_assistant_seen_created_at_idx
  on public.wa_assistant_seen (created_at);

alter table public.wa_assistant_seen enable row level security;
-- No policies for anon/authenticated on purpose: only the service role
-- (used by the Edge Function, bypasses RLS) may touch this table.
revoke all on table public.wa_assistant_seen from anon, authenticated;

create table if not exists public.wa_assistant_chats (
  phone_e164    text primary key,
  turns         jsonb not null default '[]'::jsonb,
  replies_day   date,
  replies_count int  not null default 0,
  cap_note_day  date,
  updated_at    timestamptz not null default now()
);

alter table public.wa_assistant_chats enable row level security;
-- No policies for anon/authenticated on purpose: service role only.
revoke all on table public.wa_assistant_chats from anon, authenticated;
