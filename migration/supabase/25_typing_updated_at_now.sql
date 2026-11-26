-- 25 · typing rows cannot be backdated
-- ====================================
-- The sweep in 21_typing_cleanup.sql removes rows with
-- `updated_at < now() - interval '10 minutes'`, and the insert policy in
-- 19_typing_and_group_members.sql only checks scope/ownership — not the
-- timestamp. A client holding a session can therefore write a row with any
-- `updated_at`, which hides a live indicator from readers or (with a future
-- timestamp) makes a dead tab's row immortal.
--
-- updated_at is the purge's clock, so the database owns it: the trigger
-- overwrites whatever the client sent on insert and on update. upsert already
-- sets it on conflict, and this makes the guarantee hold for plain inserts too.
--
-- Additive and idempotent.

create or replace function public.typing_set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists typing_updated_at_now on public.typing;
create trigger typing_updated_at_now
  before insert or update on public.typing
  for each row execute function public.typing_set_updated_at();
