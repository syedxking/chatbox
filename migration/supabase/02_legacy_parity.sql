-- =========================================================
-- 02 · Legacy (Firestore) parity
-- ---------------------------------------------------------
-- The 01 schema was written for a greenfield Clerk+Supabase
-- app. The live ChatBox data carries a few extra fields and
-- three collections with no home yet, so this migration adds
-- the columns/tables the import needs. Additive only: no
-- existing column, policy or row is altered or dropped.
--
-- Apply after 01_schema.sql.
-- =========================================================

-- ── profiles: moderation flags + provenance ──────────────
alter table public.profiles add column if not exists legacy_uid text;
alter table public.profiles add column if not exists blocked   boolean not null default false;
alter table public.profiles add column if not exists suspended boolean not null default false;
alter table public.profiles add column if not exists banned    boolean not null default false;
alter table public.profiles add column if not exists online    boolean not null default false;

create unique index if not exists profiles_legacy_uid_idx
  on public.profiles (legacy_uid) where legacy_uid is not null;
create index if not exists profiles_banned_idx on public.profiles (banned) where banned;

-- ── direct messages: fields presence.js already writes ───
alter table public.messages add column if not exists legacy_id   text;
alter table public.messages add column if not exists receiver_id text;
alter table public.messages add column if not exists status      text not null default 'sent';
alter table public.messages add column if not exists reactions   jsonb not null default '{}'::jsonb;
alter table public.messages add column if not exists pinned      boolean not null default false;
alter table public.messages add column if not exists pinned_by   text;

create unique index if not exists messages_legacy_id_idx
  on public.messages (legacy_id) where legacy_id is not null;
create index if not exists messages_unread_idx
  on public.messages (receiver_id, status) where status <> 'seen';

-- ── group messages ──────────────────────────────────────
alter table public.group_messages add column if not exists legacy_id text;
alter table public.group_messages add column if not exists reactions jsonb not null default '{}'::jsonb;
alter table public.group_messages add column if not exists pinned    boolean not null default false;

create unique index if not exists group_messages_legacy_id_idx
  on public.group_messages (legacy_id) where legacy_id is not null;

-- ── groups ──────────────────────────────────────────────
alter table public.groups add column if not exists legacy_id text;
alter table public.groups add column if not exists photo_url text;

create unique index if not exists groups_legacy_id_idx
  on public.groups (legacy_id) where legacy_id is not null;

-- ── friendships / requests ──────────────────────────────
alter table public.friendships     add column if not exists legacy_id text;
alter table public.friend_requests add column if not exists legacy_id text;
alter table public.friend_requests add column if not exists sender_name text;

create unique index if not exists friendships_legacy_id_idx
  on public.friendships (legacy_id) where legacy_id is not null;
create unique index if not exists friend_requests_legacy_id_idx
  on public.friend_requests (legacy_id) where legacy_id is not null;

-- ── moderation ──────────────────────────────────────────
alter table public.reports add column if not exists legacy_id text;
alter table public.reports add column if not exists closed_by text;
alter table public.reports add column if not exists closed_at timestamptz;

alter table public.warnings add column if not exists legacy_id text;
alter table public.warnings add column if not exists issued_by_email text;
alter table public.warnings add column if not exists status text;

alter table public.announcements add column if not exists legacy_id text;
alter table public.announcements add column if not exists target text not null default 'all';
alter table public.announcements add column if not exists created_by_email text;
alter table public.announcements add column if not exists created_by_name text;

create unique index if not exists reports_legacy_id_idx
  on public.reports (legacy_id) where legacy_id is not null;
create unique index if not exists warnings_legacy_id_idx
  on public.warnings (legacy_id) where legacy_id is not null;
create unique index if not exists announcements_legacy_id_idx
  on public.announcements (legacy_id) where legacy_id is not null;

-- ── security log (admin console) ────────────────────────
create table if not exists public.security_logs (
  id          uuid primary key default gen_random_uuid(),
  legacy_id   text,
  type        text not null,
  uid         text,
  detail      text default '',
  page        text,
  status      text default 'open',
  handled_by  text,
  handled_at  timestamptz,
  created_at  timestamptz not null default now()
);

create unique index if not exists security_logs_legacy_id_idx
  on public.security_logs (legacy_id) where legacy_id is not null;
create index if not exists security_logs_created_idx on public.security_logs (created_at desc);

-- ── admin health snapshot (systemStatus/current) ────────
create table if not exists public.system_status (
  id          text primary key,
  ok          boolean not null default false,
  payload     jsonb not null default '{}'::jsonb,
  updated_by  text,
  updated_at  timestamptz not null default now()
);

-- ── notifications + contacts (were empty, created for parity)
create table if not exists public.notifications (
  id          uuid primary key default gen_random_uuid(),
  user_id     text not null references public.profiles (id) on delete cascade,
  kind        text not null default 'info',
  title       text not null default '',
  body        text default '',
  href        text,
  read_at     timestamptz,
  created_at  timestamptz not null default now()
);

create index if not exists notifications_user_idx on public.notifications (user_id, created_at desc);

create table if not exists public.contacts (
  user_id   text not null references public.profiles (id) on delete cascade,
  other_id  text not null references public.profiles (id) on delete cascade,
  blocked   boolean not null default false,
  muted     boolean not null default false,
  primary key (user_id, other_id)
);

-- ── RLS for the tables added here ───────────────────────
alter table public.security_logs enable row level security;
alter table public.system_status  enable row level security;
alter table public.notifications enable row level security;
alter table public.contacts      enable row level security;

drop policy if exists security_logs_admin on public.security_logs;
create policy security_logs_admin on public.security_logs
  for all using (public.is_admin()) with check (public.is_admin());

drop policy if exists system_status_read on public.system_status;
create policy system_status_read on public.system_status
  for select using (public.is_admin());
drop policy if exists system_status_write on public.system_status;
create policy system_status_write on public.system_status
  for all using (public.is_admin()) with check (public.is_admin());

drop policy if exists notifications_own on public.notifications;
create policy notifications_own on public.notifications
  for select using (user_id = auth.jwt() ->> 'sub' or public.is_admin());
drop policy if exists notifications_update_own on public.notifications;
create policy notifications_update_own on public.notifications
  for update using (user_id = auth.jwt() ->> 'sub')
  with check (user_id = auth.jwt() ->> 'sub');

drop policy if exists contacts_own on public.contacts;
create policy contacts_own on public.contacts
  for all using (user_id = auth.jwt() ->> 'sub' or public.is_admin())
  with check (user_id = auth.jwt() ->> 'sub');
