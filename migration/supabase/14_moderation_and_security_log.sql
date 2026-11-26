-- 14_moderation_and_security_log — two gaps the two-account test found.
--
-- 1. security_logs had a single policy, admin-only FOR ALL. The anti-devtools
--    guard in src/core/security.js writes a row as the *member* who triggered
--    it, so every insert failed with 42501 and the admin Security log panel
--    stayed empty forever. Members may now insert their own event (uid must be
--    their own profile id); SELECT stays admin-only, so nobody can read the
--    log or anyone else's events.
--
-- 2. profiles_update_self allows `is_owner()` only, so the admin console's
--    suspend dialog worked for owners and silently updated 0 rows for admins.
--    Admins may now moderate any row, but a role change still requires an
--    owner — an admin cannot promote themselves or anyone else.
--
-- Additive and idempotent: safe to run twice.

drop policy if exists security_logs_insert_self on public.security_logs;
create policy security_logs_insert_self on public.security_logs
  for insert with check (
    public.current_profile_id() is not null
    and uid = public.current_profile_id()
  );

drop policy if exists profiles_moderate_admin on public.profiles;
create policy profiles_moderate_admin on public.profiles
  for update using (public.is_admin())
  with check (
    public.is_admin()
    and (
      public.is_owner()
      or role = (select p.role from public.profiles p where p.id = profiles.id)
    )
  );

notify pgrst, 'reload schema';
