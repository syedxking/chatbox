-- 04_clerk_identity — let a Clerk sign-in reach the migrated Firebase row.
--
-- Every migrated row is still keyed by its Firebase uid. A Clerk user has a
-- different `sub`, so `id = auth.jwt()->>'sub'` can never match. This migration
-- adds one indirection: profiles.clerk_uid, and a lookup from the Clerk `sub`
-- to the profile id that every policy and helper then uses.
--
-- Additive only: nothing is dropped except the five helper functions, which are
-- recreated with the same names, signatures and return types.

alter table public.profiles add column if not exists clerk_uid text;
create unique index if not exists profiles_clerk_uid_key
  on public.profiles (clerk_uid) where clerk_uid is not null;

-- Email → legacy uid map. Server-only: RLS on, no policies, no grants. Only the
-- service role (the link endpoint) and SECURITY DEFINER functions may read it.
create table if not exists public.legacy_identities (
  email      text primary key,
  legacy_uid text not null
);
alter table public.legacy_identities enable row level security;
revoke all on public.legacy_identities from anon, authenticated;

/* The profile id behind the current JWT: the linked legacy row when the Clerk
   user has been linked, otherwise the id itself (a brand-new Clerk-only user
   whose profile row is keyed by its Clerk sub). */
create or replace function public.current_profile_id()
returns text
language sql
stable
security definer
set search_path to 'public'
as $$
  select p.id
  from public.profiles p
  where p.clerk_uid = (auth.jwt() ->> 'sub')
     or p.id      = (auth.jwt() ->> 'sub')
  order by (p.clerk_uid = (auth.jwt() ->> 'sub')) desc nulls last
  limit 1
$$;

create or replace function public."current_role"()
returns member_role
language sql
stable
security definer
set search_path to 'public'
as $$
  select role from public.profiles where id = public.current_profile_id()
$$;

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $$ select coalesce(public.current_role() in ('owner','admin'), false) $$;

create or replace function public.is_owner()
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $$ select coalesce(public.current_role() = 'owner', false) $$;

create or replace function public.is_group_member(p_group_id uuid)
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $$
  select exists (
    select 1 from public.group_members m
    where m.group_id = p_group_id
      and m.user_id = coalesce(public.current_profile_id(), '')
  )
$$;

create or replace function public.is_group_creator(p_group_id uuid)
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $$
  select exists (
    select 1 from public.groups g
    where g.id = p_group_id
      and g.created_by = coalesce(public.current_profile_id(), '')
  )
$$;

create or replace function public.in_direct_chat(p_chat_id text)
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $$
  select exists (
    select 1 from public.friendships f
    where (f.user_a || '__' || f.user_b) = p_chat_id
      and public.current_profile_id() in (f.user_a, f.user_b)
  )
$$;

/* Rewrite every policy that compared rows against the Firebase uid so it
   compares against the linked profile id instead. Done by loop so the 30+
   policies cannot drift out of sync with their names, commands or checks. */
do $$
declare
  r        record;
  newqual  text;
  newcheck text;
  using_s  text;
  check_s  text;
begin
  for r in
    select schemaname, tablename, policyname, cmd, qual, with_check
    from pg_policies
    where schemaname = 'public'
      and (qual like '%auth.jwt()%' or with_check like '%auth.jwt()%')
      and (qual like '%''sub''%' or with_check like '%''sub''%')
  loop
    newqual  := replace(r.qual,      '(auth.jwt() ->> ''sub''::text)', 'public.current_profile_id()');
    newcheck := replace(r.with_check, '(auth.jwt() ->> ''sub''::text)', 'public.current_profile_id()');
    -- UPDATE policies may legitimately carry only one of the two clauses;
    -- emitting an empty `with check ()` is a syntax error.
    using_s := case when newqual  is null then '' else 'using (' || newqual  || ')' end;
    check_s := case when newcheck is null then '' else 'with check (' || newcheck || ')' end;

    execute format('drop policy %I on %I.%I', r.policyname, r.schemaname, r.tablename);

    if r.cmd = 'ALL' then
      execute format('create policy %I on %I.%I for all to public %s %s',
                     r.policyname, r.schemaname, r.tablename, using_s, check_s);
    elsif r.cmd = 'SELECT' then
      execute format('create policy %I on %I.%I for select to public %s',
                     r.policyname, r.schemaname, r.tablename, using_s);
    elsif r.cmd = 'INSERT' then
      execute format('create policy %I on %I.%I for insert to public %s',
                     r.policyname, r.schemaname, r.tablename, check_s);
    elsif r.cmd = 'UPDATE' then
      execute format('create policy %I on %I.%I for update to public %s %s',
                     r.policyname, r.schemaname, r.tablename, using_s, check_s);
    elsif r.cmd = 'DELETE' then
      execute format('create policy %I on %I.%I for delete to public %s',
                     r.policyname, r.schemaname, r.tablename, using_s);
    end if;
  end loop;
end
$$;
