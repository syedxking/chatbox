-- ── friend-request notifications ─────────────────────────────
-- The app delivers a friend request by writing a notification row into the
-- receiver's inbox, but notifications_insert_own only accepts rows whose
-- user_id is the caller. Every send therefore failed with 42501 *after* the
-- friend_requests row had already been inserted: the request existed in the
-- table while the receiver never saw a card, and the sender got an error.
--
-- Allow exactly the delivery write: a pending friend_request notification
-- written by a caller who really does have a pending request for that user.
drop policy if exists notifications_insert_friend_request on public.notifications;
create policy notifications_insert_friend_request on public.notifications
  for insert with check (
    type = 'friend_request'
    and status = 'pending'
    and sender_id = public.current_profile_id()
    and exists (
      select 1
      from public.friend_requests r
      where r.sender_id = notifications.sender_id
        and r.receiver_id = notifications.user_id
        and r.status = 'pending'
    )
  );
