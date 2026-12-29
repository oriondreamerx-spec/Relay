-- ============================================================================
-- Dawn（晨光）Phase 1 数据库迁移脚本
-- 目标：多账户 user_id 隔离 + 历史数据无损归属 + 3 处全局唯一约束修复 + user_settings 加密表 + RLS
--
-- 【执行前必做】：
--   1. 先在 Supabase Auth 手动创建所有者账户，复制其 User UID (UUID)
--   2. 将本文件中全部 2 处 '<OWNER_UUID>' 替换为真实的 UUID（保留外侧单引号）
--   3. 建议先备份数据库，再在 Supabase SQL Editor 整段执行
-- ============================================================================

create extension if not exists pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. 为现有全部 7 张业务与萌宠表增加可空 user_id 列（幂等安全）
-- ----------------------------------------------------------------------------
alter table if exists public.matters       add column if not exists user_id uuid references auth.users(id) on delete cascade;
alter table if exists public.people        add column if not exists user_id uuid references auth.users(id) on delete cascade;
alter table if exists public.tasks         add column if not exists user_id uuid references auth.users(id) on delete cascade;
alter table if exists public.context_logs  add column if not exists user_id uuid references auth.users(id) on delete cascade;
alter table if exists public.stream_events add column if not exists user_id uuid references auth.users(id) on delete cascade;
alter table if exists public.pet_state     add column if not exists user_id uuid references auth.users(id) on delete cascade;
alter table if exists public.pet_memories  add column if not exists user_id uuid references auth.users(id) on delete cascade;

-- ----------------------------------------------------------------------------
-- 2. 将所有历史单人数据无损归属给所有者账户
-- ----------------------------------------------------------------------------
do $$
declare
  v_owner uuid := '<OWNER_UUID>'::uuid;
begin
  if not exists (select 1 from auth.users where id = v_owner) then
    raise exception 'OWNER_UUID (%) 在 auth.users 中不存在，请先在 Supabase Auth 创建所有者账户并替换占位符！', v_owner;
  end if;

  update public.matters       set user_id = v_owner where user_id is null;
  update public.people        set user_id = v_owner where user_id is null;
  update public.tasks         set user_id = v_owner where user_id is null;
  update public.context_logs  set user_id = v_owner where user_id is null;
  update public.stream_events set user_id = v_owner where user_id is null;
  update public.pet_state     set user_id = v_owner where user_id is null;
  update public.pet_memories  set user_id = v_owner where user_id is null;
end $$;

-- ----------------------------------------------------------------------------
-- 3. 锁定 user_id 为 NOT NULL，并设置默认值为当前认证用户 auth.uid()
-- ----------------------------------------------------------------------------
alter table public.matters       alter column user_id set not null, alter column user_id set default auth.uid();
alter table public.people        alter column user_id set not null, alter column user_id set default auth.uid();
alter table public.tasks         alter column user_id set not null, alter column user_id set default auth.uid();
alter table public.context_logs  alter column user_id set not null, alter column user_id set default auth.uid();
alter table public.stream_events alter column user_id set not null, alter column user_id set default auth.uid();
alter table public.pet_state     alter column user_id set not null, alter column user_id set default auth.uid();
alter table public.pet_memories  alter column user_id set not null, alter column user_id set default auth.uid();

-- ----------------------------------------------------------------------------
-- 4. 【关键防撞车】修复 3 处单用户遗留的全局 UNIQUE 约束/唯一索引
--    确保不同账户可以：
--    - 各自创建同名协作人（例如两人都建「张老师」）
--    - 各自初始化独立的 pet_state（singleton_key = 'default'）
--    - 各自生成同一周的 pet_memories 秘密日记（相同的 period_key）
-- ----------------------------------------------------------------------------
do $$
declare
  item record;
  r record;
begin
  for item in
    select * from (values
      ('people',       'name'),
      ('pet_state',    'singleton_key'),
      ('pet_memories', 'period_key')
    ) as t(tbl_name, col_name)
  loop
    -- 4.1 清理单列 UNIQUE 约束
    for r in
      select c.conname
      from pg_constraint c
      join pg_class cl on cl.oid = c.conrelid
      join pg_namespace ns on ns.oid = cl.relnamespace
      join pg_attribute a on a.attrelid = cl.oid and a.attnum = c.conkey[1]
      where ns.nspname = 'public'
        and cl.relname = item.tbl_name
        and c.contype = 'u'
        and array_length(c.conkey, 1) = 1
        and a.attname = item.col_name
    loop
      execute format('alter table public.%I drop constraint if exists %I', item.tbl_name, r.conname);
    end loop;

    -- 4.2 清理可能独立存在的单列 UNIQUE INDEX（非主键、非约束绑定）
    for r in
      select idx_cl.relname as idx_name
      from pg_index i
      join pg_class tbl_cl on tbl_cl.oid = i.indrelid
      join pg_namespace ns on ns.oid = tbl_cl.relnamespace
      join pg_class idx_cl on idx_cl.oid = i.indexrelid
      join pg_attribute a on a.attrelid = tbl_cl.oid and a.attnum = i.indkey[0]
      left join pg_constraint c on c.conindid = i.indexrelid
      where ns.nspname = 'public'
        and tbl_cl.relname = item.tbl_name
        and i.indisunique = true
        and i.indisprimary = false
        and i.indnatts = 1
        and c.oid is null
        and a.attname = item.col_name
    loop
      execute format('drop index if exists public.%I', r.idx_name);
    end loop;
  end loop;
end $$;

-- 升级为租户级复合唯一索引
create unique index if not exists uq_people_user_name          on public.people (user_id, name);
create unique index if not exists uq_pet_state_user_singleton  on public.pet_state (user_id, singleton_key);
create unique index if not exists uq_pet_memories_user_period  on public.pet_memories (user_id, period_key);

-- ----------------------------------------------------------------------------
-- 5. 补充多租户高频查询索引
-- ----------------------------------------------------------------------------
create index if not exists idx_matters_user_status   on public.matters (user_id, status);
create index if not exists idx_people_user_id        on public.people (user_id);
create index if not exists idx_tasks_user_status     on public.tasks (user_id, status);
create index if not exists idx_context_logs_user_id  on public.context_logs (user_id, created_at desc);
create index if not exists idx_stream_events_user_id on public.stream_events (user_id, created_at desc);
create index if not exists idx_pet_memories_user_id  on public.pet_memories (user_id, created_at desc);

-- ----------------------------------------------------------------------------
-- 6. 新建 user_settings 表（账户偏好 + 4 槽位模型路由 + AES-256-GCM 加密 API Key）
-- ----------------------------------------------------------------------------
create table if not exists public.user_settings (
  user_id              uuid primary key references auth.users(id) on delete cascade,
  display_name         text,
  timezone             text not null default 'Asia/Shanghai',
  provider_preset      text not null default 'deepseek'
                       check (provider_preset in ('gemini', 'deepseek', 'qwen', 'custom_openai')),

  -- 4 个独立模型槽位：{ "provider": "deepseek"|"gemini"|"qwen"|"custom_openai", "model": "...", "base_url": "..." }
  fast_model           jsonb not null default '{"provider":"deepseek","model":"deepseek-chat","base_url":"https://api.deepseek.com/v1"}'::jsonb,
  smart_model          jsonb not null default '{"provider":"deepseek","model":"deepseek-chat","base_url":"https://api.deepseek.com/v1"}'::jsonb,
  vision_model         jsonb default null,
  asr_model            jsonb default null,

  -- 按 provider 键存储 AES-256-GCM 密文：{ "gemini": "v1:iv:tag:cipher", "deepseek": "...", "qwen": "...", "custom_openai": "..." }
  api_keys_encrypted   jsonb not null default '{}'::jsonb,

  -- 预留给 Phase 2（Mac/Windows 本地高精度技能引擎桥接开关）
  skill_bridge_enabled boolean not null default false,

  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);

-- 自动维护 updated_at 时间戳
create or replace function public.touch_user_settings_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_user_settings_updated_at on public.user_settings;
create trigger trg_user_settings_updated_at
  before update on public.user_settings
  for each row execute function public.touch_user_settings_updated_at();

-- 为所有者账户初始化默认 Gemini 预设（空 model 字段代表自动读取服务端 GEMINI_HELIUM_MODEL / GEMINI_NEON_MODEL）
insert into public.user_settings (user_id, provider_preset, fast_model, smart_model)
values (
  '<OWNER_UUID>'::uuid,
  'gemini',
  '{"provider":"gemini","model":"","base_url":""}'::jsonb,
  '{"provider":"gemini","model":"","base_url":""}'::jsonb
)
on conflict (user_id) do nothing;

-- 【极高安全级】禁止浏览器端（anon / authenticated）直连读写 user_settings，仅允许后端 service_role 操作
alter table public.user_settings enable row level security;
revoke all on public.user_settings from anon, authenticated;

-- ----------------------------------------------------------------------------
-- 7. 为全部 7 张业务与萌宠表启用严格 RLS（auth.uid() = user_id）
-- ----------------------------------------------------------------------------
do $$
declare
  tbl text;
begin
  foreach tbl in array array[
    'matters',
    'people',
    'tasks',
    'context_logs',
    'stream_events',
    'pet_state',
    'pet_memories'
  ] loop
    execute format('alter table public.%I enable row level security', tbl);

    execute format('drop policy if exists %I on public.%I', tbl || '_tenant_select', tbl);
    execute format('drop policy if exists %I on public.%I', tbl || '_tenant_insert', tbl);
    execute format('drop policy if exists %I on public.%I', tbl || '_tenant_update', tbl);
    execute format('drop policy if exists %I on public.%I', tbl || '_tenant_delete', tbl);

    execute format(
      'create policy %I on public.%I for select to authenticated using (auth.uid() = user_id)',
      tbl || '_tenant_select', tbl
    );
    execute format(
      'create policy %I on public.%I for insert to authenticated with check (auth.uid() = user_id)',
      tbl || '_tenant_insert', tbl
    );
    execute format(
      'create policy %I on public.%I for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id)',
      tbl || '_tenant_update', tbl
    );
    execute format(
      'create policy %I on public.%I for delete to authenticated using (auth.uid() = user_id)',
      tbl || '_tenant_delete', tbl
    );
  end loop;
end $$;

-- ----------------------------------------------------------------------------
-- 8. 确保 Supabase Realtime 覆盖全部同步表（幂等）
-- ----------------------------------------------------------------------------
do $$
declare
  tbl text;
begin
  foreach tbl in array array['tasks', 'matters', 'people', 'context_logs', 'pet_state'] loop
    if not exists (
      select 1
      from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = tbl
    ) then
      execute format('alter publication supabase_realtime add table public.%I', tbl);
    end if;
  end loop;
end $$;
