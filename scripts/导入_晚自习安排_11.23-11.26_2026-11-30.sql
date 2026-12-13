-- 导入 11.23–11.26 晚自习安排
-- 来源：11.23-11.26 晚自习各老师工作安排.docx（文件时间 2026-11-22 22:13）
--
-- 核对结果（2026-11-30）：文档里 14 个考核节点与 academic_milestones 逐条对上，
-- 科目 / 权重 / 截止日期全部一致，无差异。
--
-- 幂等：先按 week_start 删掉该周（sessions 随 week 级联删），再整周重建。
-- ⚠️ 重跑会覆盖该周的任何手工改动。
--
-- 只为「真的有老师上的课」建 session；纯静音自习 / 讨论不建行，教室安排进 room_plan。
-- 11.24（周二）全程讨论无老师、11.27（周五）不排课，故无 session。

begin;

delete from night_study_weeks where week_start = date '2026-11-23';

with w as (
  insert into night_study_weeks
    (week_start, week_end, title, exam_notes, general_tasks, teacher_tasks, room_plan, source_file)
  values (
    date '2026-11-23', date '2026-11-29',
    '11.23 – 11.26 晚自习各老师工作安排',
    E'本周（11.23 – 11.27）：会计 Group Presentation（11/23，10%）、统计 CT4（11/23，7.5%）、生物 Research Essay（11/23，10%）、传媒 Essay（11/26，15%）\n'
    '下周（11.30 – 12.4）：EAP Academic Interview（11/30，30%，35 人）、化学 Practical Test（11/30，10%）、经济 Research Essay（11/30，10%）、物理 Group Presentation Video（11/30，7.5%）\n'
    '12 月：12/7 统计 Group Project 12.5%、会计 Cash Flow Test 5%、艺术史 Curation Assessment 10%、经济 CT3 5%、传媒 Group Presentation 15%；12/8 地理 Group Presentation 10%。',
    E'时间 18:00–20:30，地点奥大国际学院 1 楼。11.27（周五）不安排晚自习。',
    '[
      {"teacher":"Shelley","time":"周一 18:00 经济课 1h","task":"经济 Research Essay（11/30 交）最后修改要点；CT3（12/7）考试要点。"},
      {"teacher":"Shelley","time":"周一 19:00 之后","task":"如果可以讲的话，就讲一下艺术史 Curation Assessment 10%"},
      {"teacher":"Shelley","time":"本周","task":"线上批注 Research Essay；跟进艺术史 Curation Assessment（12/7）。"},
      {"teacher":"Ryan","time":"周三 18:00 EAP 课 1h","task":"EAP Academic Interview（11/30，30%，35 人）讲解：形式、评分标准、常见问题、怎么准备。"},
      {"teacher":"Ryan","time":"周三 19:00 之后","task":"值班答疑，同学自己练习，不做模拟。"},
      {"teacher":"Ryan","time":"周四 18:00–20:30 模拟面试","task":"在 106 或小教室进行模拟面试，逐个进行。"},
      {"teacher":"Gris","time":"周四 18:00–20:30 模拟面试","task":"在 106 进行模拟面试，按 Ryan 的评分标准打分和点评。"},
      {"teacher":"Gris","time":"本周","task":"在群里答疑传媒 Essay（11/26 交）和 EAP。"},
      {"teacher":"Leia","time":"周四 18:00–20:30 模拟面试","task":"在 106 另一侧进行模拟面试，按 Ryan 的评分标准打分和点评。"},
      {"teacher":"Hanrui","time":"本周（线上）","task":"统计考试后可在群里跟进统计 Group Project（12/7，12.5%）各组进度。"},
      {"teacher":"Shikai","time":"本周（线上）","task":"会计 Cash Flow Test（12/7）在群里发要点。"},
      {"teacher":"Clara","time":"本周（线上）","task":"跟进传媒、地理 Group Presentation（12/7、12/8）。"}
    ]'::jsonb,
    '[
      {"date":"2026-11-23","r106":"18:00 经济 · Shelley；19:00 起转讨论","r109":"19:00 起转静音","r110":"全程静音"},
      {"date":"2026-11-24","r106":"全程讨论","r109":"全程静音","r110":"全程静音"},
      {"date":"2026-11-25","r106":"18:00 EAP · Ryan；19:00 起转讨论（口语练习）","r109":"19:00 起转静音","r110":"全程静音"},
      {"date":"2026-11-26","r106":"模拟面试 · Ryan、Leia、Gris","r109":"全程静音","r110":"静音，等候的同学在此准备"},
      {"date":"2026-11-27","r106":"不安排晚自习","r109":"不安排晚自习","r110":"不安排晚自习"}
    ]'::jsonb,
    '11.23-11.26 晚自习各老师工作安排.docx'
  )
  returning id
)
insert into night_study_sessions
  (week_id, session_date, start_time, end_time, room, kind, subject,
   program_subject_id, milestone_id, teacher_name, teacher_id, assistants, topic, notes)
select w.id, v.session_date, v.start_time, v.end_time, v.room, v.kind, v.subject,
       v.program_subject_id, v.milestone_id, v.teacher_name,
       -- profiles 里 shikai/hanrui 是小写，文档写大写，一律 ILIKE 匹配；
       -- Shelley / Clara 在 profiles 里没有账号，teacher_id 留空（与既往几周一致）
       (select p.id from profiles p where p.full_name ilike v.teacher_name and p.role <> 'student' limit 1),
       v.assistants, v.topic, v.notes
from w, (values
  (date '2026-11-23', time '18:00', time '19:00', '106', 'review',    'Economics',  58, 190, 'Shelley', null,
   '经济 Research Essay（11/30 交，10%）最后修改要点；CT3（12/7，5%）考试要点', null),
  (date '2026-11-23', time '19:00', time '20:30', '106', 'review',    'Art History', 53, 265, 'Shelley', null,
   '艺术史 Curation Assessment（12/7，10%）讲解', '文档写「如果可以讲的话」——待定，不一定开'),
  (date '2026-11-25', time '18:00', time '19:00', '106', 'exam_prep', 'EAP (English for Academic Purposes)', 57, 277, 'Ryan', null,
   'EAP Academic Interview（11/30，30%，35 人）讲解：形式、评分标准、常见问题、怎么准备', null),
  (date '2026-11-25', time '19:00', time '20:30', '106', 'qa',        'EAP (English for Academic Purposes)', 57, 277, 'Ryan', null,
   '值班答疑，同学自己练习，不做模拟', null),
  (date '2026-11-26', time '18:00', time '20:30', '106', 'workshop',  'EAP (English for Academic Purposes)', 57, 277, 'Ryan', 'Leia、Gris',
   'EAP Academic Interview 模拟面试，逐个进行；Leia、Gris 按 Ryan 的评分标准打分和点评',
   'Gris 在 106，Leia 在 106 另一侧，Ryan 可用 106 或小教室；110 供等候的同学准备')
) as v(session_date, start_time, end_time, room, kind, subject,
       program_subject_id, milestone_id, teacher_name, assistants, topic, notes);

-- ───── 小课（来源：小课.docx 最后一行）─────
insert into night_study_sessions
  (week_id, session_date, start_time, end_time, room, kind, subject,
   program_subject_id, milestone_id, teacher_name, teacher_id, topic, notes, student_ids)
select w.id, date '2026-11-23', time '18:30', time '20:30', '106', 'exam_prep', 'Statistics', 62, 296, 'hanrui',
       (select p.id from profiles p where p.full_name ilike 'hanrui' and p.role <> 'student' limit 1),
       'Hanrui 1 组 第 3 次（统计）',
       '⚠️ 与同日 18:00–19:00 经济课（Shelley，同在 106）重叠 18:30–19:00；另：主文档 11.23-11.26 完全未提及本场小课，而主文档（11/22）比小课文档（11/19）更新，是否仍开待确认。文档未写本次具体内容，CT4 当天（11/23）已考。',
       coalesce((select array_agg(r.id order by x.ord)
                   from unnest('{陶政言,谢来格,虞霖涛,王栩哲}'::text[]) with ordinality as x(nm, ord)
                   join profiles r on r.full_name = x.nm and r.role = 'student'), '{}'::uuid[])
from night_study_weeks w where w.week_start = date '2026-11-23';

commit;
