-- 22 · friend-request retry
-- ==========================
-- Sending a request to someone whose earlier request was declined failed with
-- "new row violates row-level security policy for table notifications".
--
-- The pair keeps exactly one friend_requests row (unique on the two ids), so a
-- retry cannot insert a new request and must re-open the declined one. Two
-- policies were in the way:
--   · friend_requests_update only lets the *receiver* write accepted/declined,
--     so the sender could not put the row back to pending;
--   · notifications_insert_friend_request demanded a *pending* request, so the
--     inbox card was refused even when the request row did exist.
--
-- Both now accept the legit delivery/retry writes. The checks stay scoped to
-- the caller: you can only re-open a request you are part of, and only deliver
-- a card for a request you are the sender of.

drop policy if exists friend_requests_reopen on public.friend_requests;
create policy friend_requests_reopen on public.friend_requests
  for update
  using (sender_id = public.current_profile_id() or receiver_id = public.current_profile_id())
  with check (sender_id = public.current_profile_id() and status = 'pending');

drop policy if exists notifications_insert_friend_request on public.notifications;
create policy notifications_insert_friend_request on public.notifications
  for insert with check (
    type = 'friend_request'
    and sender_id = public.current_profile_id()
    and exists (
      select 1
      from public.friend_requests r
      where r.sender_id = notifications.sender_id
        and r.receiver_id = notifications.user_id
    )
  );

/* A retry re-writes the same inbox row (same request_id), which PostgREST does
   as an upsert: the update half needs the sender to be allowed to touch it. */
drop policy if exists notifications_update_friend_request on public.notifications;
create policy notifications_update_friend_request on public.notifications
  for update
  using (type = 'friend_request' and sender_id = public.current_profile_id())
  with check (type = 'friend_request' and sender_id = public.current_profile_id());
