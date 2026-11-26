-- 06_claim_legacy_profile — one atomic claim: link the Clerk account, then
-- re-point everything it owns onto the migrated profile id.
--
-- A Clerk user signs in with a brand-new `sub`. Before linking they may have
-- already created rows (a friendship, a group message) keyed by that sub. This
-- function folds those rows into the legacy profile so each person has exactly
-- one identity in the database, instead of two half-populated ones.
--
-- Service-role only: it runs as definer so it can rewrite rows the caller's
-- RLS would not allow, and it must never be callable from the browser.
--
-- The whole body runs in the caller's transaction: if any step fails, nothing
-- is linked (api/link.js and tools/verify-link.mjs both rely on that).

create or replace function public.claim_legacy_profile(p_sub text, p_legacy_uid text)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_target   public.profiles;
  v_counts   jsonb := '{}'::jsonb;
  v_existed  boolean;
  n          integer;
  f          record;
  other      text;
  pair_a     text;
  pair_b     text;
begin
  if coalesce(trim(p_sub), '') = '' then
    raise exception 'p_sub is required';
  end if;
  if coalesce(trim(p_legacy_uid), '') = '' then
    raise exception 'p_legacy_uid is required';
  end if;

  select * into v_target
  from public.profiles
  where id = p_legacy_uid and deleted_at is null;

  if not found then
    raise exception 'legacy profile % not found', p_legacy_uid;
  end if;
  if v_target.clerk_uid is not null and v_target.clerk_uid <> p_sub then
    raise exception 'legacy profile % is already linked to another account', p_legacy_uid;
  end if;

  select exists (select 1 from public.profiles where id = p_sub) into v_existed;

  update public.profiles set clerk_uid = p_sub where id = p_legacy_uid;

  /* ── friendships: rename the sub side, then restore the (user_a < user_b) ──
     Unique index + CHECK friendships_order both need normalising, and a pair
     that already exists must collapse into one row. */
  n := 0;
  for f in
    select * from public.friendships
    where user_a = p_sub or user_b = p_sub
    order by id
  loop
    other := case when f.user_a = p_sub then f.user_b else f.user_a end;

    if other = p_legacy_uid then
      delete from public.friendships where id = f.id;
    else
      pair_a := least(p_legacy_uid, other);
      pair_b := greatest(p_legacy_uid, other);
      if exists (
        select 1 from public.friendships g
        where g.user_a = pair_a and g.user_b = pair_b and g.id <> f.id
      ) then
        delete from public.friendships where id = f.id;
      else
        update public.friendships set user_a = pair_a, user_b = pair_b where id = f.id;
        n := n + 1;
      end if;
    end if;
  end loop;
  if n > 0 then v_counts := v_counts || jsonb_build_object('friendships', n); end if;

  update public.messages set sender_id = p_legacy_uid where sender_id = p_sub;
  get diagnostics n = row_count;
  if n > 0 then v_counts := v_counts || jsonb_build_object('messages_sent', n); end if;

  update public.messages set receiver_id = p_legacy_uid where receiver_id = p_sub;
  get diagnostics n = row_count;
  if n > 0 then v_counts := v_counts || jsonb_build_object('messages_received', n); end if;

  /* group_members has a (group_id, user_id) primary key: drop the incoming
     duplicate membership before renaming, or the update would collide. */
  delete from public.group_members gm
  where gm.user_id = p_sub
    and exists (
      select 1 from public.group_members g2
      where g2.group_id = gm.group_id and g2.user_id = p_legacy_uid
    );
  update public.group_members set user_id = p_legacy_uid where user_id = p_sub;
  get diagnostics n = row_count;
  if n > 0 then v_counts := v_counts || jsonb_build_object('group_memberships', n); end if;

  update public.group_messages set sender_id = p_legacy_uid where sender_id = p_sub;
  get diagnostics n = row_count;
  if n > 0 then v_counts := v_counts || jsonb_build_object('group_messages_sent', n); end if;

  update public.friend_requests set sender_id = p_legacy_uid where sender_id = p_sub;
  get diagnostics n = row_count;
  if n > 0 then v_counts := v_counts || jsonb_build_object('friend_requests_sent', n); end if;

  update public.friend_requests set receiver_id = p_legacy_uid where receiver_id = p_sub;
  get diagnostics n = row_count;
  if n > 0 then v_counts := v_counts || jsonb_build_object('friend_requests_received', n); end if;

  update public.reports set reporter_id = p_legacy_uid where reporter_id = p_sub;
  update public.warnings set user_id = p_legacy_uid where user_id = p_sub;
  update public.warnings set issued_by = p_legacy_uid where issued_by = p_sub;
  update public.notifications set user_id = p_legacy_uid where user_id = p_sub;
  update public.contacts set user_id = p_legacy_uid where user_id = p_sub;
  update public.announcements set created_by = p_legacy_uid where created_by = p_sub;
  update public.groups set created_by = p_legacy_uid where created_by = p_sub;

  /* The temporary profile row created before linking is now empty: every
     reference above points at the legacy id. Removing it keeps one identity
     per person instead of leaving a ghost in the public mirror. */
  delete from public.profiles where id = p_sub and id <> p_legacy_uid;

  return jsonb_build_object(
    'legacy_uid', p_legacy_uid,
    'sub', p_sub,
    'repointed', v_counts,
    'temp_profile_removed', v_existed,
    'already_linked', coalesce(v_target.clerk_uid = p_sub, false)
  );
end;
$$;

revoke all on function public.claim_legacy_profile(text, text) from public, anon, authenticated;
grant execute on function public.claim_legacy_profile(text, text) to service_role;

comment on function public.claim_legacy_profile(text, text) is
  'Links a Clerk sub to its migrated Firebase profile and re-points rows created under the sub. Service role only.';
