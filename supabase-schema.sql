-- ============================================================
-- Devils Desktop — Supabase schema (free tier)
-- Paste this into: Supabase Dashboard -> SQL Editor -> Run
-- Safe to re-run (idempotent where possible).
-- ============================================================

-- ---------- conversations ----------
create table if not exists conversations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) default auth.uid(),
  title text not null default 'New conversation',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table conversations enable row level security;

drop policy if exists "conv_select_own" on conversations;
create policy "conv_select_own" on conversations
  for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "conv_insert_own" on conversations;
create policy "conv_insert_own" on conversations
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "conv_update_own" on conversations;
create policy "conv_update_own" on conversations
  for update to authenticated
  using ((select auth.uid()) = user_id);

create index if not exists conversations_user_updated_idx
  on conversations (user_id, updated_at desc);

-- ---------- messages ----------
create table if not exists messages (
  id bigint generated always as identity primary key,
  conversation_id uuid not null references conversations(id) on delete cascade,
  user_id uuid not null references auth.users(id) default auth.uid(),
  kind text not null,
  payload jsonb not null,
  created_at timestamptz not null default now()
);

alter table messages enable row level security;

drop policy if exists "msg_select_own" on messages;
create policy "msg_select_own" on messages
  for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "msg_insert_own" on messages;
create policy "msg_insert_own" on messages
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

-- Leading-column indexes per RLS best practice:
-- (conversation_id, created_at) serves per-conversation message lists,
-- (user_id) serves the RLS policy filter itself.
create index if not exists messages_conversation_created_idx
  on messages (conversation_id, created_at);
create index if not exists messages_user_idx
  on messages (user_id);

-- Touch trigger: keep conversations.updated_at fresh when messages arrive.
-- SECURITY DEFINER + explicit auth.uid() check + pinned search_path,
-- per Supabase security guidance.
create or replace function public.touch_conversation()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update conversations
     set updated_at = now()
   where id = new.conversation_id
     and user_id = (select auth.uid());
  return new;
end;
$$;

drop trigger if exists messages_touch_conversation on messages;
create trigger messages_touch_conversation
  after insert on messages
  for each row execute function public.touch_conversation();

-- ---------- scheduled_tasks ----------
create table if not exists scheduled_tasks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) default auth.uid(),
  goal text not null,
  interval_minutes int not null default 60
    check (interval_minutes >= 1),
  next_run_at timestamptz not null default now(),
  last_run_at timestamptz,
  enabled boolean not null default true,
  created_at timestamptz not null default now()
);

alter table scheduled_tasks enable row level security;

drop policy if exists "task_select_own" on scheduled_tasks;
create policy "task_select_own" on scheduled_tasks
  for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "task_insert_own" on scheduled_tasks;
create policy "task_insert_own" on scheduled_tasks
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "task_update_own" on scheduled_tasks;
create policy "task_update_own" on scheduled_tasks
  for update to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "task_delete_own" on scheduled_tasks;
create policy "task_delete_own" on scheduled_tasks
  for delete to authenticated
  using ((select auth.uid()) = user_id);

create index if not exists scheduled_tasks_user_idx
  on scheduled_tasks (user_id);

-- ---------- audit_events (append-only: no update/delete policies) ----------
create table if not exists audit_events (
  id bigint generated always as identity primary key,
  user_id uuid references auth.users(id) default auth.uid(),
  event text not null,
  details jsonb,
  ts timestamptz not null default now()
);

alter table audit_events enable row level security;

drop policy if exists "audit_select_own" on audit_events;
create policy "audit_select_own" on audit_events
  for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "audit_insert_own" on audit_events;
create policy "audit_insert_own" on audit_events
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

create index if not exists audit_events_user_ts_idx
  on audit_events (user_id, ts desc);

-- Done. Enable in Auth -> Providers -> Email: turn ON "Email OTP" /
-- passwordless sign-in before using the app's sign-in.
