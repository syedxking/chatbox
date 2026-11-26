-- 09_friendship_update — let either friend write the pair row.
--
-- Accepting a request upserts the friendship. PostgREST implements that as
-- INSERT ... ON CONFLICT DO UPDATE, which RLS checks against the UPDATE
-- policies as well, and 01 only ever gave friendships SELECT/INSERT/DELETE.
-- The repair path that re-creates friends after a reconcile hit this.
--
-- Update is still limited to the pair: a row can only be touched by one of its
-- two members, and the columns are not otherwise constrained by 01.

drop policy if exists friendships_update on public.friendships;
create policy friendships_update on public.friendships
  for update
  using (public.current_profile_id() in (user_a, user_b))
  with check (public.current_profile_id() in (user_a, user_b));
