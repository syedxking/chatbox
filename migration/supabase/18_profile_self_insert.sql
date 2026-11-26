-- 18_profile_self_insert — a member could not save their own profile row.
--
-- profiles_insert_self compared the row id with `auth.jwt() ->> 'sub'`. Accounts
-- provisioned with a server-generated id (every profile whose id is not the
-- Clerk subject) therefore failed every setDoc() upsert with 42501: the app
-- logged "Could not save user profile", the verification flag never stuck, and
-- the onboarding card could not write the chosen name or handle.
--
-- The check now also accepts the row the caller *is*, through the same
-- SECURITY DEFINER helper every other policy uses.
--
-- Additive and idempotent: safe to run twice.

drop policy if exists profiles_insert_self on public.profiles;
create policy profiles_insert_self on public.profiles
  for insert
  with check (
    role = 'member'
    and (
      id = (auth.jwt() ->> 'sub')
      or id = public.current_profile_id()
    )
  );

notify pgrst, 'reload schema';
