-- 07_notifications_payload — give the friend-request inbox its own columns.
--
-- 02 introduced notifications as a generic reader (title/body/href). The rows
-- the app actually writes are friend requests: one document per request,
-- addressed by the request's composite id and carrying enough denormalised
-- data to render the row without a join.
--
-- Additive only. The unique index is what lets the facade upsert an inbox row
-- by (user_id, request_id) instead of failing with 42P10.
--
-- Run after 04_clerk_identity.sql (policies here use public.current_profile_id()).

alter table public.notifications
  add column if not exists request_id  text,
  add column if not exists sender_id   text,
  add column if not exists sender_name text,
  add column if not exists receiver_id text,
  add column if not exists type        text,
  add column if not exists status      text;

-- request_id is NULL on plain info notifications, and a unique index treats
-- NULLs as distinct, so those rows are unaffected by the constraint.
create unique index if not exists notifications_user_request_idx
  on public.notifications (user_id, request_id);

/* The sender writes into the receiver's inbox, so row ownership (user_id)
   cannot be the check — the sender has to prove that it is itself. Without
   this policy the friend-request notification insert is rejected by RLS. */
drop policy if exists notifications_insert on public.notifications;
create policy notifications_insert on public.notifications
  for insert
  with check (sender_id = public.current_profile_id());
