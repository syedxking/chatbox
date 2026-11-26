-- 20_group_message_sender_name — label group messages without a lookup.
--
-- The group thread renders `senderName` next to each bubble (the direct-message
-- table gets it from the profile cache). group_messages had no column for it,
-- so every group send was rejected with "Could not find the 'senderName'
-- column" — groups could be created but never used.
--
-- Denormalized on purpose: it is the name at send time, like the reply quote.

alter table public.group_messages
  add column if not exists sender_name text;

notify pgrst, 'reload schema';
