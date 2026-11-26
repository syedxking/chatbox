-- 08_legacy_unique_indexes — make the legacy_id keys usable for upserts.
--
-- 02 created the legacy-id indexes as partial (`where legacy_id is not null`).
-- PostgREST resolves an `on_conflict=` target against real unique indexes and
-- cannot see inside a partial one, so every upsert on these tables failed with
-- 42P10 ("no unique or exclusion constraint matching the ON CONFLICT
-- specification"). A plain unique index already allows any number of NULLs, so
-- the partial predicate bought nothing.
--
-- Recreated under the same names, so no other file has to change.

drop index if exists public.friendships_legacy_id_idx;
create unique index if not exists friendships_legacy_id_idx
  on public.friendships (legacy_id);

drop index if exists public.friend_requests_legacy_id_idx;
create unique index if not exists friend_requests_legacy_id_idx
  on public.friend_requests (legacy_id);
