-- 12_admin_report_updates — the two things the Supabase admin console needs
-- that the Firebase console took for granted.
--
-- 1. Timed suspensions. 02 added the `suspended` boolean, but nothing to say
--    until when or why. The console's suspend dialog writes these columns and
--    the app's restriction guard reads them.
-- 2. Closing a report. reports had SELECT/INSERT policies but no UPDATE, so an
--    admin could read the queue and could never resolve an item.
--
-- Additive and idempotent: safe to run twice.

-- ── profiles: timed-suspension + moderation notes ───────────
alter table public.profiles add column if not exists suspended_until timestamptz;
alter table public.profiles add column if not exists suspension_reason text not null default '';
alter table public.profiles add column if not exists ban_reason         text not null default '';
alter table public.profiles add column if not exists suspended_at       timestamptz;
alter table public.profiles add column if not exists suspended_by       text;

create index if not exists profiles_suspended_until_idx
  on public.profiles (suspended_until) where suspended_until is not null;

-- ── reports: admins may resolve / reopen ────────────────────
-- The owner/admin check goes through the SECURITY DEFINER helper from 01/04,
-- so this policy works for both a migrated row (clerk_uid lookup) and a
-- brand-new Clerk row.
drop policy if exists reports_update_admin on public.reports;
create policy reports_update_admin on public.reports
  for update using (public.is_admin()) with check (public.is_admin());

-- ── tell PostgREST the new columns/policy exist ─────────────
notify pgrst, 'reload schema';
