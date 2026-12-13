-- ============================================================
-- 晚自习闭环 · 阶段 0：安全前置
-- 设计：docs/06_Roadmap/晚自习闭环_排课到核销_设计.md § 六、§ 七
--
-- 背景：要给外部老师（Shelley / Clara / Tiffany）开账号。开之前：
--   profiles             INSERT CHECK(true) + UPDATE USING(true)
--                        → 任何登录用户一条请求就能把自己（或任何人）改成 admin
--   night_study_weeks    ALL USING(true) CHECK(true)
--   night_study_sessions ALL USING(true) CHECK(true)
--                        → 任何登录用户能改/删别人的课、改发布状态
--   night_study_*        无 audit 触发器 → 算钱的数据被改了查不到是谁
--
-- 本迁移：
--   1. profiles：收紧 INSERT/UPDATE 策略 + 敏感列守卫触发器（role/status/id）
--   2. night_study_*：读 = 非学生的登录账号；写 = admin/manager
--   3. night_study_*：挂 fn_audit（A 层，全记）
--   4. 回填 night_study_sessions.teacher_id：现有行一次性 + 新员工入库时自动
--
-- 不在本迁移里建三位老师的 profiles 行（2026-12-14 与用户确认）：
--   员工账号由 staff-admin 的 create 动作建——先建 auth 用户，再用其 id 写 profiles。
--   profiles 没有指向 auth.users 的外键，迁移预插的行 id 会和之后建的 auth 用户对不上。
--   改为：用户在员工管理页建账号（角色 tutor，姓名填 Shelley / Clara / Tiffany），
--   第 4 节的触发器在 profiles 入库时按姓名自动回填历史课的 teacher_id。
--
-- 写入方核对（2026-12-14）：
--   profiles 前端写入只有两处，都是改学生行：
--     StudentDetail.tsx:91      avatar_url
--     useStudentStore.ts:438    full_name / phone
--   其余（建号/改角色/启停用）全部走 staff-admin Edge Function（service_role，不受 RLS 约束）。
--   night_study_* 写入只在 lib/nightStudy.ts，由晚自习排课页调用，
--   该页只挂在 admin 控制台和学管（manager）工作台下。
-- ============================================================


-- ------------------------------------------------------------
-- 1. profiles
-- ------------------------------------------------------------

-- 1a. 清掉宽松/重复的旧策略
drop policy if exists "Allow insert for authenticated users"      on public.profiles;
drop policy if exists "Allow update for authenticated users"      on public.profiles;
drop policy if exists "authenticated update own profile"          on public.profiles;
drop policy if exists "Allow read access for authenticated users" on public.profiles;  -- 与下一条重复
-- 保留 "authenticated select profiles"（SELECT USING true）：全站下拉/姓名显示都靠它

-- 1b. INSERT：只有 admin（前端没有直接 insert profiles 的路径，建号走 Edge Function）
drop policy if exists "profiles insert admin" on public.profiles;
create policy "profiles insert admin" on public.profiles
  for insert to authenticated
  with check (public.current_user_role() = 'admin');

-- 1c. UPDATE：本人行 / admin 任意行 / admin·manager 改学生行
--     WITH CHECK 与 USING 同条件：manager 不能把学生行改成非学生
drop policy if exists "profiles update scoped" on public.profiles;
create policy "profiles update scoped" on public.profiles
  for update to authenticated
  using (
    id = auth.uid()
    or public.current_user_role() = 'admin'
    or (public.is_elevated() and role = 'student')
  )
  with check (
    id = auth.uid()
    or public.current_user_role() = 'admin'
    or (public.is_elevated() and role = 'student')
  );

-- DELETE：不建策略 = 拒绝（与现状一致）

-- 1d. 敏感列守卫：role / status / id 只有 admin 或服务端能改
--     策略只能管「能不能改这一行」，管不了「能改哪一列」；本人行的 UPDATE 放开了，
--     不加这一层的话本人仍能把自己的 role 改成 admin。
--     必须 SECURITY INVOKER：要靠 current_user 区分「浏览器来的请求」(authenticated/anon)
--     和「服务端」(service_role / postgres)。DEFINER 会把 current_user 换成函数属主。
create or replace function public.fn_profiles_guard_sensitive()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if current_user in ('authenticated', 'anon')
     and coalesce(public.current_user_role(), '') <> 'admin'
     and (new.role   is distinct from old.role
       or new.status is distinct from old.status
       or new.id     is distinct from old.id)
  then
    raise exception '无权修改 role / status / id（仅管理员可在员工管理页操作）'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_profiles_guard_sensitive on public.profiles;
create trigger trg_profiles_guard_sensitive
  before update on public.profiles
  for each row execute function public.fn_profiles_guard_sensitive();


-- ------------------------------------------------------------
-- 2. night_study_weeks / night_study_sessions
--    读：所有非学生的登录账号（巡查点名、风险引擎、家长报告、时间线都要读；
--        外部老师也要看课表）
--    写：admin / manager（排课页只挂在这两处）
--    阶段 2/3 老师的核销、加课申请写 teaching_logs / session_requests，不写这两张表。
-- ------------------------------------------------------------
drop policy if exists "ns_weeks select"    on public.night_study_weeks;
drop policy if exists "ns_weeks write"     on public.night_study_weeks;
drop policy if exists "ns_sessions select" on public.night_study_sessions;
drop policy if exists "ns_sessions write"  on public.night_study_sessions;

create policy "ns_weeks select staff" on public.night_study_weeks
  for select to authenticated
  using (coalesce(public.current_user_role(), 'student') <> 'student');

create policy "ns_weeks write elevated" on public.night_study_weeks
  for all to authenticated
  using (public.is_elevated())
  with check (public.is_elevated());

create policy "ns_sessions select staff" on public.night_study_sessions
  for select to authenticated
  using (coalesce(public.current_user_role(), 'student') <> 'student');

create policy "ns_sessions write elevated" on public.night_study_sessions
  for all to authenticated
  using (public.is_elevated())
  with check (public.is_elevated());


-- ------------------------------------------------------------
-- 3. 审计：A 层全记（增/改/删 + 字段级 diff），无脱敏列
-- ------------------------------------------------------------
drop trigger if exists trg_audit_night_study_weeks on public.night_study_weeks;
create trigger trg_audit_night_study_weeks
  after insert or update or delete on public.night_study_weeks
  for each row execute function public.fn_audit('id', '', '');

drop trigger if exists trg_audit_night_study_sessions on public.night_study_sessions;
create trigger trg_audit_night_study_sessions
  after insert or update or delete on public.night_study_sessions
  for each row execute function public.fn_audit('id', '', '');


-- ------------------------------------------------------------
-- 4. 回填 night_study_sessions.teacher_id
--    匹配：姓名去空格后不区分大小写相等（库里 shikai/hanrui 小写，文档写 Shikai/Hanrui）。
--    用相等而不是 ilike 模式：避免 "Ann" 匹配上 "Anna"、或姓名里带 % _ 被当通配符。
--    只填 teacher_id 为空的行，不覆盖已有关联。
-- ------------------------------------------------------------

-- 4a. 现有数据一次性回填（同名多人时不填，留给人工）
update public.night_study_sessions s
   set teacher_id = p.id
  from public.profiles p
 where s.teacher_id is null
   and s.teacher_name is not null
   and p.role <> 'student'
   and lower(btrim(p.full_name)) = lower(btrim(s.teacher_name))
   and (select count(*) from public.profiles p2
         where p2.role <> 'student'
           and lower(btrim(p2.full_name)) = lower(btrim(s.teacher_name))) = 1;

-- 4b. 新员工入库 / 员工改名时自动回填
--     staff-admin create 是 upsert，走 INSERT 分支触发。
--     DEFINER：触发方可能是 admin 前端改名，回填要写 night_study_sessions，不依赖调用方的写权限。
create or replace function public.fn_backfill_night_study_teacher()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.role = 'student' or new.full_name is null then
    return new;
  end if;
  -- 同名员工已存在则不自动填，避免挂错人
  if exists (select 1 from profiles p
              where p.id <> new.id and p.role <> 'student'
                and lower(btrim(p.full_name)) = lower(btrim(new.full_name))) then
    return new;
  end if;
  update night_study_sessions
     set teacher_id = new.id
   where teacher_id is null
     and lower(btrim(teacher_name)) = lower(btrim(new.full_name));
  return new;
end;
$$;

drop trigger if exists trg_backfill_night_study_teacher on public.profiles;
create trigger trg_backfill_night_study_teacher
  after insert or update of full_name, role on public.profiles
  for each row execute function public.fn_backfill_night_study_teacher();
