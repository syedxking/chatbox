-- 17_reactions_and_pins — reactions on someone else's message were dropped.
--
-- messages_receipt_update lets the receiver run an UPDATE, but the BEFORE
-- trigger pinned every column except `status`, so a reaction (or a pin) on a
-- received message returned 200 while changing nothing: the UI showed no
-- reaction and nothing errored. The trigger now also accepts the two fields a
-- chat participant is meant to change, and still refuses everything else.
--
-- group_messages had no UPDATE policy at all, so member reactions there failed
-- with 42501. A member may now update the row, and a guard trigger again pins
-- every column except reactions/pinned.
--
-- Additive and idempotent: safe to run twice.

create or replace function public.guard_message_receipt_update()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_status    text := new.status;
  v_reactions jsonb := new.reactions;
  v_pinned    boolean := new.pinned;
  v_pinned_by text := new.pinned_by;
begin
  if public.current_profile_id() = old.receiver_id then
    new := old;
    if v_status in ('delivered', 'seen') then
      new.status := v_status;
    end if;
    if v_reactions is distinct from old.reactions then
      new.reactions := v_reactions;
    end if;
    if v_pinned is distinct from old.pinned then
      new.pinned := v_pinned;
      new.pinned_by := v_pinned_by;
    end if;
  end if;
  return new;
end;
$$;

-- ── group messages: members may react / pin, nothing else ─────
drop policy if exists group_messages_react on public.group_messages;
create policy group_messages_react on public.group_messages
  for update
  using (public.is_group_member(group_id))
  with check (public.is_group_member(group_id));

create or replace function public.guard_group_message_update()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_reactions jsonb := new.reactions;
  v_pinned    boolean := new.pinned;
begin
  if public.is_group_member(old.group_id) then
    new := old;
    new.reactions := v_reactions;
    new.pinned := v_pinned;
  end if;
  return new;
end;
$$;

drop trigger if exists group_messages_guard_update on public.group_messages;
create trigger group_messages_guard_update
  before update on public.group_messages
  for each row execute function public.guard_group_message_update();

notify pgrst, 'reload schema';
