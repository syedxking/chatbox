-- 16_moderate_columns_only — an admin moderates; an admin does not rewrite
-- someone's identity.
--
-- 14 gave admins FOR UPDATE on profiles with a single guard (the role must not
-- change). That still let an admin rename a user, change the address they sign
-- in with, or replace their photo. This narrows the policy to the moderation
-- columns: every other column of the new row must be identical to the old row.
-- The comparison is to_jsonb(row) minus the moderation columns, so a column
-- added later is protected by default instead of silently writable.
--
-- 14's insert side had the same shape of problem: profiles_insert_self only
-- checked that the row was yours, so a brand-new account could insert itself
-- as owner and then pass every other check in the schema. Self-insert is now
-- member-only; api/link.js writes profiles with the service role, which
-- bypasses RLS and is unaffected.
--
-- Additive and idempotent: safe to run twice.

create or replace function public.is_moderation_only(p_new jsonb, p_id text)
returns boolean
language sql
stable
security definer
set search_path = 'public'
as $$
  select coalesce((
    select (
      p_new
        - 'suspended' - 'suspended_until' - 'suspension_reason'
        - 'suspended_at' - 'suspended_by'
        - 'banned' - 'blocked' - 'ban_reason'
    ) is not distinct from (
      to_jsonb(p)
        - 'suspended' - 'suspended_until' - 'suspension_reason'
        - 'suspended_at' - 'suspended_by'
        - 'banned' - 'blocked' - 'ban_reason'
    )
    from public.profiles p
    where p.id = p_id
  ), false)
$$;

revoke all on function public.is_moderation_only(jsonb, text) from public;
grant execute on function public.is_moderation_only(jsonb, text) to authenticated;

drop policy if exists profiles_moderate_admin on public.profiles;
create policy profiles_moderate_admin on public.profiles
  for update using (public.is_admin())
  with check (
    public.is_admin()
    and (public.is_owner() or public.is_moderation_only(to_jsonb(profiles), profiles.id))
  );

drop policy if exists profiles_insert_self on public.profiles;
create policy profiles_insert_self on public.profiles
  for insert with check (
    id = auth.jwt() ->> 'sub'
    and role = 'member'
  );

notify pgrst, 'reload schema';
