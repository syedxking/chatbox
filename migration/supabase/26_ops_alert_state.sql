-- 26 · ops alert state
-- =====================
-- /api/ops-alert re-runs the Operations reports on a timer and mails when a
-- service *flips* into err. Without a memory of the previous run it could only
-- choose between "never mail" and "mail every five minutes", so the previous
-- state of each service lives here.
--
-- One row per service, overwritten on every run. `notified_at` records when the
-- mail actually went out, which is what stops a retried invocation from sending
-- the same alert twice.
--
-- The table is server-only: RLS is on with no policies at all, and both anon
-- and authenticated are revoked. Only the service role (which /api/ops and
-- /api/ops-alert already hold) can read or write it.

create table if not exists public.ops_alert_state (
  service     text primary key,
  state       text not null,
  summary     text,
  changed_at  timestamptz not null default now(),
  notified_at timestamptz
);

alter table public.ops_alert_state enable row level security;

revoke all on public.ops_alert_state from public;
revoke all on public.ops_alert_state from anon, authenticated;
grant all on public.ops_alert_state to service_role;

notify pgrst, 'reload schema';
