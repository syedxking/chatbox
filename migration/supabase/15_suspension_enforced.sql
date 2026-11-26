-- 15_suspension_enforced — make a suspension actually stop writes.
--
-- The console suspends by setting profiles.suspended / suspended_until and the
-- app hides the composer, but nothing in the database looked at those columns:
-- a suspended account could still POST /rest/v1/messages directly and the row
-- was accepted (verified with a real Clerk JWT while suspended). The block was
-- purely cosmetic, i.e. anyone who read one network request could keep spamming.
--
-- is_suspended() honours the expiry, so a timed suspension lifts itself.
-- Messages, group messages and friend requests are the three write paths a
-- restricted account is supposed to lose; reports and profile edits stay open.
--
-- Additive and idempotent: safe to run twice.

create or replace function public.is_suspended()
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $$
  select coalesce((
    select (p.suspended and (p.suspended_until is null or p.suspended_until > now()))
           or p.banned or p.blocked
    from public.profiles p
    where p.id = public.current_profile_id()
  ), false)
$$;

drop policy if exists messages_insert on public.messages;
create policy messages_insert on public.messages
  for insert with check (
    sender_id = public.current_profile_id()
    and public.in_direct_chat(chat_id)
    and not public.is_suspended()
  );

drop policy if exists group_messages_insert on public.group_messages;
create policy group_messages_insert on public.group_messages
  for insert with check (
    sender_id = public.current_profile_id()
    and public.is_group_member(group_id)
    and not public.is_suspended()
  );

drop policy if exists friend_requests_insert on public.friend_requests;
create policy friend_requests_insert on public.friend_requests
  for insert with check (
    sender_id = public.current_profile_id()
    and status = 'pending'
    and not public.is_suspended()
  );

notify pgrst, 'reload schema';
