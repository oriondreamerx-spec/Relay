-- ============================================================================
-- Dawn（晨光）本地技能运行时底座 — Supabase 幂等建表与旧测试技能清理脚本
-- 说明：可反复安全执行；保证 public.user_skills 结构与 RLS 符合底座封口标准
-- ============================================================================

create table if not exists public.user_skills (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references auth.users(id) on delete cascade,
  skill_id       text not null,
  enabled        boolean not null default true,
  display_order  integer not null default 100,
  -- 存非涉密技能展示与个性化偏好（网站密码、Cookie 等留在用户本机）
  config_meta    jsonb not null default '{}'::jsonb,
  granted_at     timestamptz not null default now(),
  expires_at     timestamptz default null,
  updated_at     timestamptz not null default now()
);

create unique index if not exists uq_user_skills_user_skill
  on public.user_skills (user_id, skill_id);

create index if not exists idx_user_skills_user_enabled
  on public.user_skills (user_id, enabled);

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

revoke all on public.user_skills from anon;
revoke insert, update, delete on public.user_skills from authenticated;
grant select on public.user_skills to authenticated;

-- ----------------------------------------------------------------------------
-- 【清理 Phase 2 预埋的旧测试技能授权】
-- 底座封口后保持“零预埋业务技能”的纯净状态，后续按需发放真实技能
-- ----------------------------------------------------------------------------
delete from public.user_skills
where skill_id in ('batch_download_grades', 'grade_audit_and_notice');
