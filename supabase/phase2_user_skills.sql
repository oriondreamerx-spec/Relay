-- ============================================================================
-- Dawn（晨光）Phase 2：账户级技能授权表（user_skills）
-- 作用：控制哪些账户在前端可以看到并调用特定技能（基础工作台全员相同，技能按账户分配）
--
-- 【执行前】：如需立刻给指定账号授权，可将文末 '<OWNER_UUID>' / '<WIFE_UUID>'
-- 替换为 Supabase Authentication -> Users 中的真实 UUID 并取消注释执行。
-- ============================================================================

create table if not exists public.user_skills (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references auth.users(id) on delete cascade,
  skill_id       text not null,
  enabled        boolean not null default true,
  display_order  integer not null default 100,
  -- 仅存非涉密展示/行为偏好（如自定义技能别名）；绝不在此存学校密码或成绩数据！
  config_meta    jsonb not null default '{}'::jsonb,
  granted_at     timestamptz not null default now(),
  expires_at     timestamptz default null,
  updated_at     timestamptz not null default now()
);

create unique index if not exists uq_user_skills_user_skill
  on public.user_skills (user_id, skill_id);

create index if not exists idx_user_skills_user_enabled
  on public.user_skills (user_id, enabled);

-- 自动维护 updated_at（固定 search_path 防安全告警）
create or replace function public.touch_user_skills_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_user_skills_updated_at on public.user_skills;
create trigger trg_user_skills_updated_at
  before update on public.user_skills
  for each row execute function public.touch_user_skills_updated_at();

-- 开启严格 RLS：普通登录用户仅可查看自己被授权的技能，不可私自给自己增删授权
alter table public.user_skills enable row level security;

drop policy if exists user_skills_self_select on public.user_skills;
create policy user_skills_self_select
  on public.user_skills
  for select
  to authenticated
  using (
    (select auth.uid()) = user_id
    and enabled = true
    and (expires_at is null or expires_at > now())
  );

-- 显式收紧权限：anon 零访问，authenticated 仅可 SELECT（受 RLS 约束），写入仅限 service_role / 管理员
revoke all on public.user_skills from anon;
revoke insert, update, delete on public.user_skills from authenticated;
grant select on public.user_skills to authenticated;

-- ----------------------------------------------------------------------------
-- 【可选初始化】为所有者（调试用）与爱人账户开通首发技能：batch_download_grades
-- 请替换真实 UUID 后取消注释执行：
-- ----------------------------------------------------------------------------
/*
insert into public.user_skills (user_id, skill_id, enabled, display_order)
values
  ('<OWNER_UUID>'::uuid, 'batch_download_grades', true, 10),
  ('<WIFE_UUID>'::uuid,  'batch_download_grades', true, 10)
on conflict (user_id, skill_id) do update
  set enabled = excluded.enabled,
      display_order = excluded.display_order;
*/
