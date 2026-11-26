-- 21 · typing cleanup
-- =====================
-- A typing row exists only while someone is typing: clients delete it on stop
-- and on leaving the room (src/social/presence.js, src/app/88-groups.js). Two
-- gaps remain, and this job closes them — a tab that dies mid-sentence writes
-- nothing on the way out, and a delete lost to a dropped connection never
-- arrives.
--
-- pg_cron does the delete in-database: no endpoint, no cold start, no Vercel
-- cron quota. 10 minutes is far beyond the 6 s freshness window the clients
-- use (TYPING_TTL_MS), so nothing live is ever removed.
--
-- There is deliberately no index on `updated_at`: the table holds one small
-- row per person typing, so the sweep scans a couple of pages anyway and an
-- index would only add a write to the hot path. Databases that got one from
-- the first version of this file drop it in 23_drop_typing_updated_at_index.sql.

create extension if not exists pg_cron;

select cron.schedule(
  'typing-purge',
  '*/15 * * * *',
  $$delete from public.typing where updated_at < now() - interval '10 minutes'$$
);
