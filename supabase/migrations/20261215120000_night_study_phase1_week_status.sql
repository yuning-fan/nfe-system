-- ============================================================
-- 晚自习闭环 · 阶段 1：周状态机 + 节次 origin/scale
-- 设计：docs/06_Roadmap/晚自习闭环_排课到核销_设计.md § 一、§ 二、§ 三
--
--   周：draft（随便改）→ published（已发群）→ closed（课时锁定，admin 才能解锁）
--   节：origin = planned / extra（加课批下来的，阶段 3 用）
--       scale  = big / small（显式存，不靠 student_ids 长度猜——名单可以后补，性质不能猜）
--
-- 「发布后改课要留痕」：设计稿原想复用 schedule_changes，但那张表是 1 对 1 的
-- （schedule_id 外键指向 schedules、只有一个 new_start_time），装不下晚自习的改动。
-- 阶段 0 已给 night_study_sessions 挂了 fn_audit（字段级 diff），这里再加 updated_at，
-- 页面据此标出「发布后改过 / 发布后新增」，详情查审计日志。
--
-- 读取方（风险引擎、时间线、巡查点名、家长报告等 7 处）一个都不用改：
-- 新列都有默认值，读取方也不按 status 过滤。
-- ============================================================

-- 1. 周状态
alter table public.night_study_weeks
  add column if not exists status text not null default 'draft',
  add column if not exists published_at timestamptz,
  add column if not exists published_by uuid,
  add column if not exists closed_at timestamptz;

do $$ begin
  alter table public.night_study_weeks
    add constraint night_study_weeks_status_check check (status in ('draft','published','closed'));
exception when duplicate_object then null; end $$;

-- night_study_weeks 原本没有指向 profiles 的外键，这是第一条，不会引入嵌套查询歧义
do $$ begin
  alter table public.night_study_weeks
    add constraint night_study_weeks_published_by_fkey
    foreign key (published_by) references public.profiles(id) on delete set null;
exception when duplicate_object then null; end $$;

-- 存量 12 周（9/7–11/23）都已经以 Word 发过群，记为已发布；不记为 closed——
-- 那几周的课时还是在 Excel 里结的，没走过系统结算。
update public.night_study_weeks
   set status = 'published', published_at = coalesce(published_at, created_at)
 where status = 'draft' and week_start < date '2026-12-14';


-- 2. 节次 origin / scale / updated_at
alter table public.night_study_sessions
  add column if not exists origin text not null default 'planned',
  add column if not exists scale text not null default 'big',
  add column if not exists updated_at timestamptz default now();

do $$ begin
  alter table public.night_study_sessions
    add constraint night_study_sessions_origin_check check (origin in ('planned','extra'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.night_study_sessions
    add constraint night_study_sessions_scale_check check (scale in ('big','small'));
exception when duplicate_object then null; end $$;

-- 存量：有名单的是小课（现有数据里没有「名单为空的小课」，11/19 化学小课名单已补到 4 人）
update public.night_study_sessions
   set scale = 'small'
 where scale = 'big' and cardinality(student_ids) > 0;

-- 存量 updated_at 对齐 created_at，免得全部显示成「发布后改过」
update public.night_study_sessions set updated_at = created_at where updated_at > created_at;

create or replace function public.fn_touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists trg_night_study_sessions_touch on public.night_study_sessions;
create trigger trg_night_study_sessions_touch
  before update on public.night_study_sessions
  for each row execute function public.fn_touch_updated_at();


-- 3. 状态守卫（只拦浏览器来的请求；service_role / postgres 维护不受影响）
--    3a. 周：closed → 其它状态（解锁）只有 admin
create or replace function public.fn_night_study_week_guard()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if current_user in ('authenticated','anon')
     and old.status = 'closed' and new.status is distinct from 'closed'
     and coalesce(public.current_user_role(), '') <> 'admin'
  then
    raise exception '本周已结算，只有管理员能解锁' using errcode = '42501';
  end if;
  return new;
end $$;

drop trigger if exists trg_night_study_week_guard on public.night_study_weeks;
create trigger trg_night_study_week_guard
  before update on public.night_study_weeks
  for each row execute function public.fn_night_study_week_guard();

--    3b. 节：所在周已结算则不能增删改（admin 也一样，要改先解锁——解锁本身记审计）
--        按日期找周，不按 week_id：week_id 只做归属，改日期跨周时可能是旧值
create or replace function public.fn_night_study_session_lock()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  d date;
begin
  if current_user not in ('authenticated','anon') then
    return coalesce(new, old);
  end if;
  foreach d in array array_remove(array[
      case when tg_op <> 'INSERT' then old.session_date end,
      case when tg_op <> 'DELETE' then new.session_date end], null)
  loop
    if exists (select 1 from night_study_weeks w
                where w.week_start = date_trunc('week', d)::date and w.status = 'closed') then
      raise exception '% 所在周已结算，不能再改课（需管理员先解锁）', d using errcode = '42501';
    end if;
  end loop;
  return coalesce(new, old);
end $$;

drop trigger if exists trg_night_study_session_lock on public.night_study_sessions;
create trigger trg_night_study_session_lock
  before insert or update or delete on public.night_study_sessions
  for each row execute function public.fn_night_study_session_lock();
