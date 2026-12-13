-- 导入 11.16–11.22 晚自习（主安排 + 统计/化学小课）
-- 来源：11.16-11.19 晚自习各老师工作安排.docx、小课.docx
--
-- 幂等：按 week_start 删掉该周后整周重建。⚠️ 重跑会覆盖该周手工改动。
--
-- 小课与主安排的冲突见各行 notes，原样导入（文档即计划记录），不替用户做取舍。

begin;

delete from night_study_weeks where week_start = date '2026-11-16';

with w as (
  insert into night_study_weeks
    (week_start, week_end, title, exam_notes, general_tasks, teacher_tasks, room_plan, source_file)
  values (
    date '2026-11-16', date '2026-11-22',
    '11.16 – 11.19 晚自习各老师工作安排（含统计小课）',
    E'本周（11.16 – 11.20）：物理 Group Project Infographic（11/16，7.5%）\n'
    '下周（11.23 – 11.27）：会计 Group Presentation（11/23，10%）、统计 CT4（11/23，7.5%）、生物 Research Essay（11/23，10%）、传媒 Essay（11/26，15%）\n'
    '提前准备：11/30 EAP Academic Interview 30%（35 人）、化学 Practical Test 10%、经济 Research Essay 10%、物理 Group Presentation Video 7.5%。',
    E'周一、周四不排大课，学管在场自习；周二 Hanrui、周三 Shikai 到场，其余老师线上跟进。\n'
    '在群里发本周晚自习通知，提醒会计同学周三带 Group Presentation 来看作品。\n'
    '把本周课上的 PPT 和资料整理好，发到各自科目的辅导群。\n'
    '另有统计小课（Shikai 1 组、Hanrui 3 组）与化学小课，时间 18:30–20:30，见课次列表。',
    '[
      {"teacher":"Hanrui","time":"周二 18:00 统计考前课 1h","task":"统计 CT4（11/23，7.5%，28 人）考前大课：讲重难点，强调考什么。"},
      {"teacher":"Hanrui","time":"周二 19:10 统计课 1h","task":"统计 Group Project（12/7，12.5%）讲解：要求、评分标准。"},
      {"teacher":"Hanrui","time":"周二 20:10 之后","task":"答疑统计和微积分。"},
      {"teacher":"Shikai","time":"周三 18:00–20:30 看作品","task":"会计 Group Presentation（11/23 交，14 人）看作品：按组看，每组 10–15 分钟，给修改建议；其余时间答疑。"},
      {"teacher":"Shikai","time":"本周","task":"在群里发物理 Group Presentation Video（11/30 交）的要求和评分标准。"},
      {"teacher":"Ryan / Gris","time":"本周","task":"本周不排课。等 EAP Academic Interview（11/30）的形式出来以后再排课。"},
      {"teacher":"Clara","time":"本周","task":"跟进传媒 Essay 提纲（11/26 交）；跟进传媒、地理 Group Presentation（12/7、12/8）。"},
      {"teacher":"Shelley","time":"本周","task":"跟进经济 Research Essay 提纲（11/30 交）；跟进艺术史 Curation Assessment（12/7）。"}
    ]'::jsonb,
    '[
      {"date":"2026-11-16","r106":"全程讨论","r109":"全程静音","r110":"全程静音"},
      {"date":"2026-11-17","r106":"18:00 统计 · Hanrui；19:10 统计 · Hanrui","r109":"20:10 起转静音","r110":"全程静音"},
      {"date":"2026-11-18","r106":"全程会计看 presentation 作品 · Shikai","r109":"讨论","r110":"全程静音"},
      {"date":"2026-11-19","r106":"全程讨论","r109":"全程静音","r110":"全程静音"},
      {"date":"2026-11-20","r106":"不安排晚自习（仅小课）","r109":"不安排晚自习","r110":"不安排晚自习"}
    ]'::jsonb,
    '11.16-11.19 晚自习各老师工作安排.docx + 小课.docx'
  )
  returning id
),
roster as (
  select full_name, id from profiles where role = 'student'
)
insert into night_study_sessions
  (week_id, session_date, start_time, end_time, room, kind, subject,
   program_subject_id, milestone_id, teacher_name, teacher_id, topic, notes, student_ids)
select w.id, v.session_date, v.start_time, v.end_time, v.room, v.kind, v.subject,
       v.program_subject_id, v.milestone_id, v.teacher_name,
       (select p.id from profiles p where p.full_name ilike v.teacher_name and p.role <> 'student' limit 1),
       v.topic, v.notes,
       coalesce((select array_agg(r.id order by x.ord)
                   from unnest(v.students) with ordinality as x(nm, ord)
                   join roster r on r.full_name = x.nm), '{}'::uuid[])
from w, (values
  -- ───── 主安排（11.16-11.19 文档）─────
  (date '2026-11-17', time '18:00', time '19:00', '106', 'exam_prep', 'Statistics', 62, 296, 'Hanrui',
   '统计 CT4（11/23，7.5%，28 人）考前大课：讲重难点，强调考什么', null, '{}'::text[]),
  (date '2026-11-17', time '19:10', time '20:10', '106', 'review',    'Statistics', 62, 278, 'Hanrui',
   '统计 Group Project（12/7，12.5%）讲解：要求、评分标准', null, '{}'::text[]),
  (date '2026-11-17', time '20:10', time '20:30', '106', 'qa',        'Statistics', 62, null, 'Hanrui',
   '答疑统计和微积分', null, '{}'::text[]),
  (date '2026-11-18', time '18:00', time '20:30', '106', 'workshop',  'Accounting', 52, 188, 'Shikai',
   '会计 Group Presentation（11/23 交，10%，14 人）看作品：按组看，每组 10–15 分钟，给修改建议；其余时间答疑',
   '⚠️ 与同日 18:30–20:30 的统计小课（同为 Shikai、同在 106）时间重叠，文档未说明如何兼顾', '{}'::text[]),

  -- ───── 小课（小课.docx）─────
  (date '2026-11-17', time '18:30', time '20:30', '小教室', 'exam_prep', 'Statistics', 62, 296, 'Shikai',
   'Shikai 组 第 1 次：统计 CT4 重点', null, '{张可嘉,叶羽萱,周和璇}'::text[]),
  (date '2026-11-18', time '18:30', time '20:30', '106', 'exam_prep', 'Statistics', 62, 296, 'Shikai',
   'Shikai 组 第 2 次：统计 CT4 重点',
   '⚠️ 与同日 18:00–20:30 会计看作品（同为 Shikai、同在 106）冲突', '{张可嘉,叶羽萱,周和璇}'::text[]),
  (date '2026-11-18', time '18:30', time '20:30', '小教室', 'exam_prep', 'Statistics', 62, 296, 'hanrui',
   'Hanrui 1 组 第 1 次：统计 CT4 基础题型', null, '{陶政言,谢来格,虞霖涛,王栩哲}'::text[]),
  (date '2026-11-19', time '18:30', time '20:30', '106', 'exam_prep', 'Statistics', 62, 296, 'Shikai',
   'Shikai 组 第 3 次：统计 CT4 重点',
   '主文档称 11/19 的 106 为「全程讨论」，小课占用同一间', '{张可嘉,叶羽萱,周和璇}'::text[]),
  (date '2026-11-19', time '18:30', time '20:30', '小教室', 'exam_prep', 'Statistics', 62, 296, 'hanrui',
   'Hanrui 3 组（只上这一次）：统计 CT4 重点', null, '{梁钦舒,朱锶语,赵紫萱,张希珃,汤佳琦}'::text[]),
  (date '2026-11-19', time '18:30', time '20:30', null, 'workshop', 'Chemistry', 56, null, null,
   '化学小课', '文档写「化学小课（）」——授课老师写的是「化学老师 yt」（profiles 无此账号）、学生名单与教室均空缺', '{}'::text[]),
  (date '2026-11-20', time '18:30', time '20:30', '公司', 'exam_prep', 'Statistics', 62, 296, 'hanrui',
   'Hanrui 2 组（只上这一次）：统计 CT4 重点和练习', '接送：赵思涵、hanrui', '{李菲,赵思涵,陈秋彤,张馨元}'::text[]),
  (date '2026-11-21', time '14:30', time '16:30', '公司', 'exam_prep', 'Statistics', 62, 296, 'hanrui',
   'Hanrui 1 组 第 2 次：统计 CT4 重点练习',
   '⚠️ 文档写「11.21 周日下午」，但 2026-11-21 是周六——日期与星期对不上，此处按日期 11/21 导入；接送：陶政言、虞霖涛、hanrui',
   '{陶政言,谢来格,虞霖涛,王栩哲}'::text[])
) as v(session_date, start_time, end_time, room, kind, subject,
       program_subject_id, milestone_id, teacher_name, topic, notes, students);

commit;
