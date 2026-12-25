-- ============================================================
-- Relay (中枢) Supabase PostgreSQL Schema
-- 在 Supabase SQL Editor 中直接全选运行即可
-- ============================================================

-- 启用 UUID 扩展（Supabase 默认已启用）
create extension if not exists "pgcrypto";

-- 通用 updated_at 自动更新触发器函数
create or replace function update_updated_at_column()
returns trigger as $$
begin
  new.updated_at = now();
  return new;
end;
$$ language plpgsql;

-- 1. 事项/项目表（同时支持 SOP 模板存储）
create table if not exists matters (
  id uuid default gen_random_uuid() primary key,
  title text not null,
  status text not null default 'active' check (status in ('active', 'completed', 'archived')),
  is_template boolean not null default false,
  template_steps jsonb default '[]'::jsonb, -- 当 is_template=true 时存储标准步骤数组
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_matters_status on matters(status);
create index if not exists idx_matters_template on matters(is_template);

drop trigger if exists trg_matters_updated_at on matters;
create trigger trg_matters_updated_at
  before update on matters
  for each row execute function update_updated_at_column();

-- 2. 协作人表（带别名数组防重复）
create table if not exists people (
  id uuid default gen_random_uuid() primary key,
  name text not null unique,
  aliases text[] not null default '{}',
  role_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_people_name on people(name);

drop trigger if exists trg_people_updated_at on people;
create trigger trg_people_updated_at
  before update on people
  for each row execute function update_updated_at_column();

-- 3. 核心任务表（4 状态机）
create table if not exists tasks (
  id uuid default gen_random_uuid() primary key,
  title text not null,
  matter_id uuid references matters(id) on delete set null,
  person_id uuid references people(id) on delete set null,
  status text not null default 'todo' check (status in ('todo', 'waiting', 'done', 'archived')),
  waiting_type text check (waiting_type in ('external', 'approval')),
  is_today_focus boolean not null default false,
  due_time timestamptz,
  due_time_label text,
  waiting_since timestamptz,
  follow_up_date date,
  first_seen_date date not null default current_date,
  completed_at timestamptz,
  cancel_reason text,
  note text,
  sort_order integer,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_tasks_status on tasks(status);
create index if not exists idx_tasks_matter_id on tasks(matter_id);
create index if not exists idx_tasks_person_id on tasks(person_id);
create index if not exists idx_tasks_due_time on tasks(due_time) where due_time is not null;
create index if not exists idx_tasks_waiting_since on tasks(waiting_since) where status = 'waiting';
create index if not exists idx_tasks_completed_at on tasks(completed_at) where status = 'done';

drop trigger if exists trg_tasks_updated_at on tasks;
create trigger trg_tasks_updated_at
  before update on tasks
  for each row execute function update_updated_at_column();

-- 4. 全局输入与撤销快照表（Undo 引擎底座）
create table if not exists stream_events (
  id uuid default gen_random_uuid() primary key,
  raw_input text not null,
  ai_summary text,
  model_used text,
  patch_payload jsonb not null default '{}'::jsonb,
  rollback_snapshot jsonb not null default '{}'::jsonb,
  is_reverted boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists idx_stream_events_created_at on stream_events(created_at desc);

-- 5. 事项与协作人脉络时间线（Context Logs）
create table if not exists context_logs (
  id uuid default gen_random_uuid() primary key,
  matter_id uuid references matters(id) on delete cascade,
  person_id uuid references people(id) on delete set null,
  stream_event_id uuid references stream_events(id) on delete set null,
  content text not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_context_logs_matter_id on context_logs(matter_id);
create index if not exists idx_context_logs_person_id on context_logs(person_id);
create index if not exists idx_context_logs_created_at on context_logs(created_at desc);

-- 开启 Supabase Realtime（用于手机端与电脑端秒级同步）
alter publication supabase_realtime add table tasks;
alter publication supabase_realtime add table matters;
alter publication supabase_realtime add table people;
alter publication supabase_realtime add table context_logs;
