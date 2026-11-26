-- 11_in_direct_chat — accept the chat id the app actually writes.
--
-- 01 and 04 matched `user_a || '__' || user_b` in one fixed order. The app
-- builds a direct conversation id as the two uids sorted and joined with a
-- single underscore (src/app/80-chat.js), so every direct message fell outside
-- the policy and RLS hid the whole conversation.
--
-- Match either order, and keep the older double-underscore form so rows
-- written before this fix stay readable. Same signature and return type, so
-- the messages policies keep referencing it unchanged.

create or replace function public.in_direct_chat(p_chat_id text)
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $$
  select exists (
    select 1
    from public.friendships f
    where public.current_profile_id() in (f.user_a, f.user_b)
      and p_chat_id in (
        f.user_a || '_'  || f.user_b,
        f.user_b || '_'  || f.user_a,
        f.user_a || '__' || f.user_b,
        f.user_b || '__' || f.user_a
      )
  )
$$;
