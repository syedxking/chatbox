-- 24 · typing-purge status for the Operations panel
-- ================================================
-- The panel reports each service from /api/ops, which holds the service role
-- key. `cron.job` and `cron.job_run_details` live in the cron schema and are not
-- exposed through PostgREST, so the panel cannot see whether the sweep in
-- 21_typing_cleanup.sql is scheduled, when it last ran or whether it succeeded.
--
-- This function answers that in one row: the job (name, schedule, active), the
-- newest run (status, start, end, message) and the current row count of the
-- table it sweeps (so "DELETE 0" is readable as "nothing stale, table empty").
-- SECURITY DEFINER because cron's tables are owned by the extension; EXECUTE is
-- granted to service_role only, so no signed-in browser can call it.

create or replace function public.typing_cron_status()
returns jsonb
language sql
stable
security definer
set search_path = public, cron
as $$
  select jsonb_build_object(
    'job', (
      select jsonb_build_object('name', j.jobname, 'schedule', j.schedule, 'active', j.active)
      from cron.job j
      where j.jobname = 'typing-purge'
      limit 1
    ),
    'lastRun', (
      select jsonb_build_object(
        'status', d.status,
        'startedAt', d.start_time,
        'finishedAt', d.end_time,
        'message', d.return_message
      )
      from cron.job_run_details d
      join cron.job j on j.jobid = d.jobid
      where j.jobname = 'typing-purge'
      order by d.start_time desc
      limit 1
    ),
    'typingRows', (select count(*) from public.typing),
    'checkedAt', now()
  );
$$;

revoke all on function public.typing_cron_status() from public;
revoke all on function public.typing_cron_status() from anon, authenticated;
grant execute on function public.typing_cron_status() to service_role;

notify pgrst, 'reload schema';
