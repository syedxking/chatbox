-- 10_message_receipts — the receiver may stamp delivery, nothing else.
--
-- Unread badges read messages.status, and the receiver's unread listener stamps
-- 'delivered'. Before this, the only UPDATE policy on messages belonged to the
-- sender, so every receipt was silently denied. A receiver policy on its own
-- would also let a receiver rewrite the body of a message they merely received,
-- so a BEFORE UPDATE trigger pins every column except `status` for that caller.

drop policy if exists messages_receipt_update on public.messages;
create policy messages_receipt_update on public.messages
  for update
  using (receiver_id = public.current_profile_id())
  with check (receiver_id = public.current_profile_id());

/* Receivers can only move a message forward to delivered/seen. Restoring NEW
   from OLD (instead of listing columns) keeps future columns locked too: a
   column added to this table later cannot leak into a receipt update.

   auth.uid() is the wrong identity here — Clerk subs live in the JWT `sub`
   claim, so this must go through current_profile_id(). */
create or replace function public.guard_message_receipt_update()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_status text := new.status;
begin
  if public.current_profile_id() = old.receiver_id then
    new := old;
    if v_status in ('delivered', 'seen') then
      new.status := v_status;
    end if;
  end if;
  return new;
end;
$$;

/* Trigger functions need no EXECUTE grant to fire; revoking it keeps the
   function out of the REST surface. */
revoke all on function public.guard_message_receipt_update() from public, anon, authenticated;

drop trigger if exists guard_message_receipt_update on public.messages;
create trigger guard_message_receipt_update
  before update on public.messages
  for each row execute function public.guard_message_receipt_update();
