-- 19_typing_and_group_members — typing indicators + kicking a member.
--
-- 1. Typing had no table at all: the Realtime-Database writes from the old
--    stack were dropped, so "… is typing" could never appear. One row per
--    (scope, room, person), replaced while the person types and removed when
--    they stop; a row older than a few seconds is ignored by the reader.
--
-- 2. group_members_delete only allowed `user_id = current_profile_id()` (the
--    person leaving) or an app admin. The group creator — the only kind of
--    group admin the UI has — could not remove anybody, so Remove did nothing.
--
-- Additive and idempotent.

create table if not exists public.typing (
  scope      text not null check (scope in ('chat', 'group')),
  scope_id   text not null,
  user_id    text not null,
  name       text,
  updated_at timestamptz not null default now(),
  primary key (scope, scope_id, user_id)
);

alter table public.typing enable row level security;

grant select, insert, update, delete on public.typing to authenticated;

/* A typing row belongs to one conversation. For a direct chat the id is
   "<a>_<b>", so both participants' ids appear in it; for a group the caller
   must be a member. The regex guard keeps a chat id from being cast to uuid. */
create or replace function public.can_see_typing(p_scope text, p_scope_id text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select case
    when coalesce(public.current_profile_id(), '') = '' then false
    when p_scope = 'chat' then position(public.current_profile_id() in p_scope_id) > 0
    when p_scope = 'group'
      and p_scope_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then public.is_group_member(p_scope_id::uuid)
    else false
  end;
$$;

drop policy if exists typing_select on public.typing;
create policy typing_select on public.typing
  for select
  using (
    user_id = coalesce(public.current_profile_id(), '')
    or public.can_see_typing(scope, scope_id)
    or public.is_admin()
  );

drop policy if exists typing_insert on public.typing;
create policy typing_insert on public.typing
  for insert
  with check (
    user_id = public.current_profile_id()
    and public.can_see_typing(scope, scope_id)
  );

drop policy if exists typing_update on public.typing;
create policy typing_update on public.typing
  for update
  using (user_id = public.current_profile_id())
  with check (user_id = public.current_profile_id());

drop policy if exists typing_delete on public.typing;
create policy typing_delete on public.typing
  for delete
  using (user_id = public.current_profile_id());

drop policy if exists group_members_delete_creator on public.group_members;
create policy group_members_delete_creator on public.group_members
  for delete
  using (public.is_group_creator(group_id));

-- A row older than this is stale even if the tab died without cleaning up;
-- the reader applies the same window.
create index if not exists typing_scope_idx on public.typing (scope, scope_id, updated_at desc);

notify pgrst, 'reload schema';
