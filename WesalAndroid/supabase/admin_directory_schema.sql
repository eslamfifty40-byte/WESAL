-- =====================================================================
-- Round 32 (Stage 5): admin-directory support — ADDITIVE ONLY.
-- This is the deployable copy of the "Stage 5 (r32)" section at the
-- end of schema.sql. Idempotent: safe to run more than once.
-- One new optional column on profile_mirrors; existing rows keep
-- working (created_at_ms = 0 = "registration time unknown"). No
-- destructive change, no data rewrite, RLS posture unchanged.
-- =====================================================================
alter table public.profile_mirrors
  add column if not exists created_at_ms bigint not null default 0;
