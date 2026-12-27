-- ============================================================
-- Dawn（晨光手账）萌宠系统 V2 — Supabase 数据库迁移脚本
-- 特点：仅新增 2 张专属表，零侵入原有 5 张核心业务表
-- 可直接在 Supabase SQL Editor 中全选运行
-- ============================================================

create extension if not exists "pgcrypto";

-- 复用或创建通用的 updated_at 自动更新触发器函数
create or replace function public.update_updated_at_column()
returns trigger as $$
begin
  new.updated_at = now();
  return new;
end;
$$ language plpgsql;

-- 1. 萌宠全局养成状态表（单人工作台维护 1 条核心记录）
create table if not exists public.pet_state (
  id uuid default gen_random_uuid() primary key,
  singleton_key text unique not null default 'default',
  active_pet_id text not null default 'shiba_mochi'
    check (active_pet_id in ('shiba_mochi', 'orange_cat_mochi', 'capybara_mochi')),
  pet_names jsonb not null default '{
    "shiba_mochi": "柴团子",
    "orange_cat_mochi": "橘团子",
    "capybara_mochi": "卡皮团子"
  }'::jsonb,
  snacks_balance integer not null default 0 check (snacks_balance >= 0),
  total_snacks_earned integer not null default 0 check (total_snacks_earned >= 0),
  unlocked_pets text[] not null default array['shiba_mochi'],
  unlocked_accessories text[] not null default array['none', 'sprout', 'sunglasses', 'scarf'],
  equipped_accessories jsonb not null default '{
    "shiba_mochi": "none",
    "orange_cat_mochi": "none",
    "capybara_mochi": "none"
  }'::jsonb,
  companion_days integer not null default 1 check (companion_days >= 1),
  last_active_date date not null default current_date,
  snooze_mode boolean not null default false,
  -- 缓存当日时段 Helium 动态台词，格式：{ "date": "2026-12-27", "slot": "afternoon", "pet_id": "shiba_mochi", "text": "..." }
  cached_greeting jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists trg_pet_state_updated_at on public.pet_state;
create trigger trg_pet_state_updated_at
  before update on public.pet_state
  for each row execute function public.update_updated_at_column();

-- 初始化默认记录（幂等）
insert into public.pet_state (singleton_key)
values ('default')
on conflict (singleton_key) do nothing;

-- 2. 萌宠每周秘密日记表（每周至多 1 篇，按 period_key 唯一防重）
create table if not exists public.pet_memories (
  id uuid default gen_random_uuid() primary key,
  period_key text unique not null,          -- ISO 周标识，例: "2026-W52"
  period_label text not null,               -- 可读区间，例: "12月21日 - 12月27日"
  pet_id text not null,                     -- 执笔宠物 ID
  pet_name text not null,                   -- 执笔时宠物昵称快照
  mood_tag text not null default '晴 · 暖融融',
  title text not null,
  content text not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_pet_memories_created_at
  on public.pet_memories(created_at desc);

-- 开启 Supabase Realtime（用于多标签页与后续跨端实时同步宠物状态与零食动效）
do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'pet_state'
  ) then
    alter publication supabase_realtime add table public.pet_state;
  end if;
end $$;
