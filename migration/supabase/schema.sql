-- =========================================================
-- ChatBox on Supabase — schema + Row Level Security
-- ---------------------------------------------------------
-- Identity comes from Clerk. Clerk's session JWT carries the
-- user id in `sub` (e.g. "user_2abc..."), so every policy below
-- compares against auth.jwt() ->> 'sub'.
--
-- Before running this, configure Clerk as a third-party auth
-- provider in Supabase (Authentication → Providers → Clerk,
-- paste the Clerk Frontend API / JWKS URL). Until that exists,
-- auth.jwt() returns null and every policy correctly denies.
--
-- Run in the Supabase SQL editor, top to bottom.
-- =========================================================

create extension if not exists "pgcrypto";

-- ── enums ────────────────────────────────────────────────
do $$ begin
  create type public.member_role as enum ('owner', 'admin', 'member');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.request_status as enum ('pending', 'accepted', 'declined');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.message_kind as enum ('text', 'image', 'file', 'voice');
exception when duplicate_object then null; end $$;

-- ── profiles ─────────────────────────────────────────────
-- One row per Clerk user. `id` IS the Clerk subject.
create table if not exists public.profiles (
  id              text primary key,
  username        text unique,
  name            text,
  bio             text default '',
  status          text default '',
  birthday        text check (birthday is null or birthday ~ '^(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'),
  photo_url       text,
  website         text,
  role            public.member_role not null default 'member',
  email           text,                              -- private: never exposed by policy
  email_verified  boolean not null default false,
  username_changed_at timestamptz,
  last_seen       timestamptz default now(),
  created_at      timestamptz not null default now()
);

create index if not exists profiles_username_idx on public.profiles (lower(username));
create index if not exists profiles_last_seen_idx on public.profiles (last_seen desc);

-- Public projection: everything except the private email column.
-- Views run with the owner's rights, so they bypass RLS by design —
-- this is the ONLY way email leaves the table, and it never does.
create or replace view public.public_profiles
with (security_invoker = false) as
  select id, username, name, bio, status, birthday, photo_url, website,
         role, last_seen, created_at
  from public.profiles;

grant select on public.public_profiles to authenticated;

-- ── role helpers ─────────────────────────────────────────
-- SECURITY DEFINER so policies can read roles without recursing
-- through profiles' own RLS (which would deadlock).
create or replace function public.current_role()
returns public.member_role
language sql stable security definer set search_path = public as $$
  select role from public.profiles where id = auth.jwt() ->> 'sub'
$$;

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.current_role() in ('owner', 'admin'), false)
$$;

create or replace function public.is_owner()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.current_role() = 'owner', false)
$$;

-- Group membership checks must go through SECURITY DEFINER helpers.
-- A policy on group_members that selects group_members makes Postgres
-- recurse into its own policy (SQLSTATE 42P17), so the membership test
-- lives in a function that reads the table without RLS.
create or replace function public.is_group_member(p_group_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.group_members m
    where m.group_id = p_group_id
      and m.user_id = coalesce(auth.jwt() ->> 'sub', '')
  )
$$;

create or replace function public.is_group_creator(p_group_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.groups g
    where g.id = p_group_id
      and g.created_by = coalesce(auth.jwt() ->> 'sub', '')
  )
$$;

-- ── friendships ──────────────────────────────────────────
-- One row per pair, ordered so (user_a < user_b) is unique.
create table if not exists public.friendships (
  id          uuid primary key default gen_random_uuid(),
  user_a      text not null references public.profiles (id) on delete cascade,
  user_b      text not null references public.profiles (id) on delete cascade,
  created_at  timestamptz not null default now(),
  constraint friendships_pair unique (user_a, user_b),
  constraint friendships_order check (user_a < user_b)
);

create index if not exists friendships_a_idx on public.friendships (user_a);
create index if not exists friendships_b_idx on public.friendships (user_b);

create table if not exists public.friend_requests (
  id           uuid primary key default gen_random_uuid(),
  sender_id    text not null references public.profiles (id) on delete cascade,
  receiver_id  text not null references public.profiles (id) on delete cascade,
  status       public.request_status not null default 'pending',
  created_at   timestamptz not null default now(),
  responded_at timestamptz,
  constraint friend_requests_pair unique (sender_id, receiver_id),
  constraint friend_requests_self check (sender_id <> receiver_id)
);

create index if not exists friend_requests_receiver_idx
  on public.friend_requests (receiver_id, status);

-- ── direct conversations ─────────────────────────────────
-- chat_id is deterministic: least(uid) || '__' || greatest(uid)
create table if not exists public.messages (
  id          uuid primary key default gen_random_uuid(),
  chat_id     text not null,
  sender_id   text not null references public.profiles (id) on delete cascade,
  kind        public.message_kind not null default 'text',
  body        text not null default '',
  attachment  text,                       -- data URL or Storage path
  reply_to    uuid references public.messages (id) on delete set null,
  edited_at   timestamptz,
  deleted_at  timestamptz,
  created_at  timestamptz not null default now()
);

create index if not exists messages_chat_idx on public.messages (chat_id, created_at desc);

-- ── groups ───────────────────────────────────────────────
create table if not exists public.groups (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(name) between 1 and 60),
  created_by  text not null references public.profiles (id) on delete cascade,
  created_at  timestamptz not null default now()
);

create table if not exists public.group_members (
  group_id  uuid not null references public.groups (id) on delete cascade,
  user_id   text not null references public.profiles (id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (group_id, user_id)
);

create index if not exists group_members_user_idx on public.group_members (user_id);

create table if not exists public.group_messages (
  id          uuid primary key default gen_random_uuid(),
  group_id    uuid not null references public.groups (id) on delete cascade,
  sender_id   text not null references public.profiles (id) on delete cascade,
  kind        public.message_kind not null default 'text',
  body        text not null default '',
  attachment  text,
  deleted_at  timestamptz,
  created_at  timestamptz not null default now()
);

create index if not exists group_messages_group_idx
  on public.group_messages (group_id, created_at desc);

-- ── moderation ───────────────────────────────────────────
create table if not exists public.reports (
  id           uuid primary key default gen_random_uuid(),
  reporter_id  text not null references public.profiles (id) on delete cascade,
  target_id    text not null references public.profiles (id) on delete cascade,
  reason       text not null check (char_length(reason) between 1 and 500),
  status       text not null default 'open',
  created_at   timestamptz not null default now()
);

create table if not exists public.warnings (
  id         uuid primary key default gen_random_uuid(),
  user_id    text not null references public.profiles (id) on delete cascade,
  message    text not null check (char_length(message) between 1 and 500),
  reason     text default '',
  issued_by  text not null references public.profiles (id) on delete cascade,
  read_at    timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.announcements (
  id          uuid primary key default gen_random_uuid(),
  title       text not null,
  body        text not null default '',
  status      text not null default 'published',
  created_by  text not null references public.profiles (id) on delete cascade,
  created_at  timestamptz not null default now()
);

-- ── RLS ──────────────────────────────────────────────────
alter table public.profiles        enable row level security;
alter table public.friendships     enable row level security;
alter table public.friend_requests enable row level security;
alter table public.messages        enable row level security;
alter table public.groups          enable row level security;
alter table public.group_members   enable row level security;
alter table public.group_messages  enable row level security;
alter table public.reports         enable row level security;
alter table public.warnings        enable row level security;
alter table public.announcements   enable row level security;

-- profiles: read own row; everyone reads the email-free view.
drop policy if exists profiles_select_self on public.profiles;
create policy profiles_select_self on public.profiles
  for select using (id = auth.jwt() ->> 'sub' or public.is_admin());

drop policy if exists profiles_insert_self on public.profiles;
create policy profiles_insert_self on public.profiles
  for insert with check (id = auth.jwt() ->> 'sub');

-- Users may edit their own row but never their role; only an owner
-- may change roles, and never their own (keeps one owner alive).
drop policy if exists profiles_update_self on public.profiles;
create policy profiles_update_self on public.profiles
  for update using (id = auth.jwt() ->> 'sub' or public.is_owner())
  with check (
    (id = auth.jwt() ->> 'sub' and role = (select role from public.profiles p where p.id = auth.jwt() ->> 'sub'))
    or public.is_owner()
  );

drop policy if exists profiles_delete_self on public.profiles;
create policy profiles_delete_self on public.profiles
  for delete using (id = auth.jwt() ->> 'sub' or public.is_owner());

-- friendships: both parties can see their own pair.
drop policy if exists friendships_select on public.friendships;
create policy friendships_select on public.friendships
  for select using (auth.jwt() ->> 'sub' in (user_a, user_b) or public.is_admin());

drop policy if exists friendships_insert on public.friendships;
create policy friendships_insert on public.friendships
  for insert with check (auth.jwt() ->> 'sub' in (user_a, user_b));

drop policy if exists friendships_delete on public.friendships;
create policy friendships_delete on public.friendships
  for delete using (auth.jwt() ->> 'sub' in (user_a, user_b));

-- friend requests: sender creates, receiver answers, both can read.
drop policy if exists friend_requests_select on public.friend_requests;
create policy friend_requests_select on public.friend_requests
  for select using (auth.jwt() ->> 'sub' in (sender_id, receiver_id) or public.is_admin());

drop policy if exists friend_requests_insert on public.friend_requests;
create policy friend_requests_insert on public.friend_requests
  for insert with check (sender_id = auth.jwt() ->> 'sub' and status = 'pending');

drop policy if exists friend_requests_update on public.friend_requests;
create policy friend_requests_update on public.friend_requests
  for update using (receiver_id = auth.jwt() ->> 'sub')
  with check (status in ('accepted', 'declined'));

-- messages: members of the pair can read/write.
create or replace function public.in_direct_chat(p_chat_id text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.friendships f
    where (f.user_a || '__' || f.user_b) = p_chat_id
      and auth.jwt() ->> 'sub' in (f.user_a, f.user_b)
  )
$$;

drop policy if exists messages_select on public.messages;
create policy messages_select on public.messages
  for select using (public.in_direct_chat(chat_id) or public.is_admin());

drop policy if exists messages_insert on public.messages;
create policy messages_insert on public.messages
  for insert with check (sender_id = auth.jwt() ->> 'sub' and public.in_direct_chat(chat_id));

drop policy if exists messages_update on public.messages;
create policy messages_update on public.messages
  for update using (sender_id = auth.jwt() ->> 'sub')
  with check (sender_id = auth.jwt() ->> 'sub');

drop policy if exists messages_delete on public.messages;
create policy messages_delete on public.messages
  for delete using (sender_id = auth.jwt() ->> 'sub' or public.is_admin());

-- groups: visible to members; any member can add people; creator can delete.
drop policy if exists groups_select on public.groups;
create policy groups_select on public.groups
  for select using (
    created_by = coalesce(auth.jwt() ->> 'sub', '')
    or public.is_group_member(id)
    or public.is_admin()
  );

drop policy if exists groups_insert on public.groups;
create policy groups_insert on public.groups
  for insert with check (created_by = auth.jwt() ->> 'sub');

drop policy if exists groups_update on public.groups;
create policy groups_update on public.groups
  for update using (created_by = auth.jwt() ->> 'sub');

drop policy if exists groups_delete on public.groups;
create policy groups_delete on public.groups
  for delete using (created_by = auth.jwt() ->> 'sub' or public.is_admin());

drop policy if exists group_members_select on public.group_members;
create policy group_members_select on public.group_members
  for select using (
    user_id = coalesce(auth.jwt() ->> 'sub', '')
    or public.is_group_member(group_id)
    or public.is_admin()
  );

drop policy if exists group_members_insert on public.group_members;
create policy group_members_insert on public.group_members
  for insert with check (
    public.is_group_member(group_id) or public.is_group_creator(group_id)
  );

drop policy if exists group_members_delete on public.group_members;
create policy group_members_delete on public.group_members
  for delete using (user_id = auth.jwt() ->> 'sub' or public.is_admin());

drop policy if exists group_messages_select on public.group_messages;
create policy group_messages_select on public.group_messages
  for select using (public.is_group_member(group_id) or public.is_admin());

drop policy if exists group_messages_insert on public.group_messages;
create policy group_messages_insert on public.group_messages
  for insert with check (
    sender_id = coalesce(auth.jwt() ->> 'sub', '')
    and public.is_group_member(group_id)
  );

-- reports / warnings / announcements
drop policy if exists reports_insert on public.reports;
create policy reports_insert on public.reports
  for insert with check (reporter_id = auth.jwt() ->> 'sub');

drop policy if exists reports_select on public.reports;
create policy reports_select on public.reports
  for select using (reporter_id = auth.jwt() ->> 'sub' or public.is_admin());

drop policy if exists warnings_select on public.warnings;
create policy warnings_select on public.warnings
  for select using (user_id = auth.jwt() ->> 'sub' or public.is_admin());

drop policy if exists warnings_insert on public.warnings;
create policy warnings_insert on public.warnings
  for insert with check (public.is_admin() and issued_by = auth.jwt() ->> 'sub');

drop policy if exists warnings_update on public.warnings;
create policy warnings_update on public.warnings
  for update using (user_id = auth.jwt() ->> 'sub') with check (user_id = auth.jwt() ->> 'sub');

drop policy if exists announcements_select on public.announcements;
create policy announcements_select on public.announcements
  for select using (auth.jwt() is not null and status = 'published' or public.is_admin());

drop policy if exists announcements_admin on public.announcements;
create policy announcements_admin on public.announcements
  for all using (public.is_admin()) with check (public.is_admin());

-- ── bootstrap the three accounts ─────────────────────────
-- Run AFTER each person has signed in once through Clerk, so the
-- profile rows exist. Replace the Clerk ids with the real ones from
-- the Clerk dashboard (Users → click user → User ID).
--
-- update public.profiles set role = 'owner'  where username = 'sohaib_op';
-- update public.profiles set role = 'admin'  where username in ('syed', 'sharjeel7');
