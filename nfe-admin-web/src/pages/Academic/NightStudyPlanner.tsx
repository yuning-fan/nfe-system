// 晚自习排课（学业管理 → 晚自习排课）：Gris / 学管按周排课，导出《晚自习各老师工作安排》Word。
// 排进来的课会出现在：学生学术报告「晚自习课程」、巡查点名页「今晚课程」。
// 周状态：草稿（随便改）→ 确认并发布（先跑冲突检查，有撞车不让发）→ 已发布（复制群消息）→ 结算（锁定，admin 才能解锁）。
// 已排的课可以拖到别的格子改日期 / 教室（只在本周内）；已结算的周不能拖。
// 设计见 docs/06_Roadmap/晚自习闭环_排课到核销_设计.md。
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Modal, Select, AutoComplete, Dropdown, message } from 'antd';
import type { MenuProps } from 'antd';
import {
  IconChevronLeft, IconChevronRight, IconPlus, IconCopy, IconTrash, IconLoader2, IconSend, IconMessage2, IconDots,
} from '@tabler/icons-react';
import { useAuthStore } from '../../store/useAuthStore';
import NightStudyBoard from './NightStudyBoard';
import { supabase } from '../../lib/supabase';
import { nzToday } from '../../lib/nzDate';
import {
  KIND_LABEL, ROOM_HINT, WEEK_STATUS_LABEL, WEEK_STATUS_PILL, roomsForWeek, subjCn,
  addDays, mondayOf, weekdayOf, md, hm, defaultWeekTitle,
  loadWeek, saveWeek, saveSession, deleteSession, copyFromPrevWeek, loadTeacherOptions, loadSubjectStudents, exportWeekDocx,
  publishWeek, closeWeek, unlockWeek, changedAfterPublish, checkConflicts, groupMessage, smallClassOrdinal,
  type NightWeek, type NightSession, type NightSessionInput, type TeacherTask, type RoomNote, type WeekStatus, type Conflict,
} from '../../lib/nightStudy';

interface SubjectOpt { id: number; name: string; program: string; }
interface NodeOpt { id: number; title: string; parent_id: number | null; program_subject_id: number | null; due_date: string | null; weight_percent: number | null; }

const emptySession = (date: string, room: string | null): NightSessionInput => ({
  session_date: date, start_time: '18:00', end_time: '19:00', room, kind: 'exam_prep',
  subject: null, program_subject_id: null, milestone_id: null,
  teacher_name: null, teacher_id: null, assistants: null, topic: '', notes: null, student_ids: null,
  origin: 'planned', scale: 'big',
});

/** 节次去掉库里自带的列，剩下的就是可以回写的字段 */
const toInput = (s: NightSession): NightSessionInput => {
  const { id: _i, created_at: _c, week_id: _w, updated_at: _u, ...v } = s; // eslint-disable-line @typescript-eslint/no-unused-vars
  return v;
};

// 卡片左边框按类型着色，代替原来的类型标签
const KIND_COLOR: Record<string, string> = {
  exam_prep: '#c0392b', review: '#d68910', qa: '#2e86c1', workshop: '#229954', intro: '#95a5a6', admin: '#95a5a6',
};

const CSS = `
.ns-grid { width: 100%; min-width: 760px; border-collapse: collapse; table-layout: fixed; }
.ns-grid th { padding: 6px 8px; text-align: left; font-size: 12px; font-weight: 600; color: var(--color-text-secondary); }
.ns-grid td { border-top: 1px solid var(--color-border-tertiary); }
.ns-day { padding: 8px; vertical-align: top; font-size: 13px; }
.ns-cell { padding: 5px; vertical-align: top; height: 52px; }
.ns-cell.ns-over { background: var(--color-bg-secondary); outline: 2px dashed var(--color-primary); outline-offset: -3px; }
.ns-cell .ns-add { visibility: hidden; display: flex; gap: 10px; }
.ns-cell:hover .ns-add { visibility: visible; }
.ns-card { border: 1px solid var(--color-border-secondary); border-left-width: 3px; border-radius: 5px; padding: 3px 6px; margin-bottom: 4px;
  background: var(--color-bg-primary); font-size: 12px; line-height: 1.4; cursor: pointer; }
.ns-card[draggable="true"] { cursor: grab; }
.ns-card.ns-dragging { opacity: .35; }
.ns-card.ns-conflict { border-color: var(--color-danger); box-shadow: 0 0 0 1px var(--color-danger); }
.ns-one { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ns-tag { font-size: 10px; padding: 0 4px; border-radius: 3px; margin-right: 3px; background: var(--color-bg-secondary); color: var(--color-text-secondary); }
.ns-tag.warn { color: var(--color-warning, #b7791f); }
.ns-link { background: none; border: none; padding: 0; font-size: 11px; color: var(--color-text-tertiary); cursor: pointer; }
.ns-link:hover { color: var(--color-primary); }
.ns-chip { border: none; cursor: pointer; }
`;

export default function NightStudyPlanner() {
  const [monday, setMonday] = useState(() => mondayOf(nzToday()));
  const [week, setWeek] = useState<NightWeek | null>(null);
  const [sessions, setSessions] = useState<NightSession[]>([]);
  const [loading, setLoading] = useState(false);
  const [subjects, setSubjects] = useState<SubjectOpt[]>([]);
  const [nodes, setNodes] = useState<NodeOpt[]>([]);
  const [teachers, setTeachers] = useState<{ name: string; id: string | null }[]>([]);
  const [editing, setEditing] = useState<{ id?: number; v: NightSessionInput } | null>(null);
  const [planOpen, setPlanOpen] = useState(false);
  const [planExpanded, setPlanExpanded] = useState(false);
  const [conflictsOpen, setConflictsOpen] = useState(false);
  const [msgOpen, setMsgOpen] = useState(false);
  const [noteEdit, setNoteEdit] = useState<string | null>(null);   // `${date}|${room}`
  const [dragId, setDragId] = useState<number | null>(null);
  const [overKey, setOverKey] = useState<string | null>(null);
  const [stuNames, setStuNames] = useState<Map<string, string>>(new Map());
  const profile = useAuthStore(st => st.profile);
  const isAdmin = profile?.role === 'admin';

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const r = await loadWeek(monday);
      setWeek(r.week); setSessions(r.sessions);
    } catch (e: any) { message.error(e.message || '加载失败'); }
    finally { setLoading(false); }
  }, [monday]);
  useEffect(() => { reload(); }, [reload]);

  // 小课名单里的学生姓名（冲突提示、群消息、看板都要用）
  useEffect(() => {
    const ids = [...new Set(sessions.flatMap(s => s.student_ids || []))].filter(id => !stuNames.has(id));
    if (!ids.length) return;
    supabase.from('profiles').select('id, full_name').in('id', ids).then(({ data, error }) => {
      if (error) { message.error(`学生姓名加载失败：${error.message}`); return; }
      setStuNames(m => { const n = new Map(m); (data || []).forEach(p => n.set(p.id, p.full_name || '')); return n; });
    });
  }, [sessions]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    (async () => {
      const [{ data: subs }, { data: ns }, t] = await Promise.all([
        supabase.from('program_subjects').select('id, subject_name, programs(name)').order('subject_name'),
        supabase.from('academic_milestones').select('id, title, parent_id, program_subject_id, due_date, weight_percent').order('due_date'),
        loadTeacherOptions(),
      ]);
      setSubjects((subs || []).map((s: any) => ({ id: s.id, name: s.subject_name, program: (Array.isArray(s.programs) ? s.programs[0] : s.programs)?.name || '' })));
      setNodes((ns || []) as NodeOpt[]);
      setTeachers(t);
    })();
  }, []);

  const roomNotes = useMemo(() => (week?.room_plan as unknown as RoomNote[]) || [], [week]);
  const rooms = useMemo(() => roomsForWeek(sessions, roomNotes), [sessions, roomNotes]);
  const status: WeekStatus = (week?.status as WeekStatus) || 'draft';
  const locked = status === 'closed';
  const nameOf = useCallback((id: string) => stuNames.get(id) || '?', [stuNames]);
  const conflicts = useMemo(() => checkConflicts(sessions, nameOf), [sessions, nameOf]);
  const errCount = conflicts.filter(c => c.level === 'error').length;
  const warnCount = conflicts.length - errCount;
  const errorIds = useMemo(() => new Set(conflicts.filter(c => c.level === 'error').flatMap(c => c.ids)), [conflicts]);
  const tasks = (week?.teacher_tasks as unknown as TeacherTask[]) || [];

  // 显示周一到周四；周五及以后有课/有备注才显示
  const days = useMemo(() => {
    const base = [0, 1, 2, 3].map(i => addDays(monday, i));
    const extra = [4, 5, 6].map(i => addDays(monday, i))
      .filter(d => sessions.some(s => s.session_date === d) || roomNotes.some(n => n.date === d));
    return [...base, ...extra];
  }, [monday, sessions, roomNotes]);

  const onCopy = () => {
    Modal.confirm({
      title: '复制上周安排',
      content: sessions.length
        ? `本周已有 ${sessions.length} 节课，复制会在此基础上追加上周的全部课程（日期 +7 天）。确定吗？`
        : '把上周的全部课程和教室安排复制到本周（日期 +7 天），之后再逐节修改。考试清单和老师任务不复制。',
      onOk: async () => {
        try { const n = await copyFromPrevWeek(monday); message.success(n ? `已复制 ${n} 节课` : '上周没有可复制的课程'); reload(); }
        catch (e: any) { message.error(e.message || '复制失败'); }
      },
    });
  };

  const onPublish = () => {
    const errs = conflicts.filter(c => c.level === 'error');
    const warns = conflicts.filter(c => c.level === 'warn');
    if (!sessions.length) { message.warning('本周还没有排课'); return; }
    if (errs.length) {
      Modal.error({ title: `有 ${errs.length} 处撞车，改完才能发布`, width: 620, content: <ConflictList items={errs} /> });
      return;
    }
    Modal.confirm({
      title: '确认并发布本周安排？', width: 620, okText: '发布',
      content: <div>
        <p>共 {sessions.length} 节课。发布后老师就按这版安排时间了：之后再改的课会标出「发布后改过」，记入操作日志。</p>
        {!!warns.length && <><p style={{ marginTop: 8, fontWeight: 600 }}>以下提醒不挡发布：</p><ConflictList items={warns} /></>}
      </div>,
      onOk: async () => {
        try { await publishWeek(monday, profile?.id ?? null); message.success('已发布'); await reload(); setMsgOpen(true); }
        catch (e: any) { message.error(e.message || '发布失败'); }
      },
    });
  };
  const onClose = () => Modal.confirm({
    title: '结算本周？', okText: '结算',
    content: '结算后本周课程锁定，不能再增删改；要改需要管理员解锁。',
    onOk: async () => { try { await closeWeek(monday); message.success('已结算'); reload(); } catch (e: any) { message.error(e.message || '结算失败'); } },
  });
  const onUnlock = () => Modal.confirm({
    title: '解锁本周？', okText: '解锁',
    content: '解锁后回到「已发布」，可以再改课。解锁会记入操作日志。',
    onOk: async () => { try { await unlockWeek(monday); message.success('已解锁'); reload(); } catch (e: any) { message.error(e.message || '解锁失败'); } },
  });

  const openEdit = (s: NightSession) => {
    if (locked) { message.info('本周已结算，需管理员解锁后才能改'); return; }
    setEditing({ id: s.id, v: toInput(s) });
  };

  // 拖拽：落到别的格子 = 改日期 / 教室，其余字段不动。先改本地再写库，失败就重新拉
  const onDrop = async (date: string, room: string | null) => {
    setOverKey(null);
    const s = sessions.find(x => x.id === dragId);
    setDragId(null);
    if (!s || locked || (s.session_date === date && (s.room || null) === room)) return;
    setSessions(list => list.map(x => (x.id === s.id ? { ...x, session_date: date, room } : x)));
    try {
      await saveSession({ ...toInput(s), session_date: date, room }, s.id);
      message.success(`已移到 ${md(date)} ${weekdayOf(date)} · ${room || '未定教室'}`);
    } catch (e: any) { message.error(e.message || '移动失败'); }
    reload();
  };
  const dropProps = (date: string, room: string | null) => {
    if (locked) return {};
    const key = `${date}|${room ?? ''}`;
    return {
      onDragOver: (e: React.DragEvent) => { if (dragId == null) return; e.preventDefault(); if (overKey !== key) setOverKey(key); },
      onDragLeave: (e: React.DragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOverKey(k => (k === key ? null : k)); },
      onDrop: (e: React.DragEvent) => { e.preventDefault(); onDrop(date, room); },
    };
  };

  const setRoomNote = async (date: string, room: string, text: string) => {
    setNoteEdit(null);
    const list = [...roomNotes];
    const i = list.findIndex(n => n.date === date);
    const cur: any = i >= 0 ? { ...list[i] } : { date };
    cur[`r${room}`] = text || null;
    if (i >= 0) list[i] = cur; else list.push(cur);
    list.sort((a, b) => a.date.localeCompare(b.date));
    try { await saveWeek(monday, { room_plan: list as any }); reload(); }
    catch (e: any) { message.error(e.message || '保存失败'); }
  };

  const today = nzToday();
  const thisMonday = mondayOf(today);

  // 次要操作收进「⋯」菜单，顶栏只留一个随状态变的主按钮
  const more: MenuProps['items'] = [
    { key: 'plan', label: '编辑周计划', onClick: () => setPlanOpen(true) },
    ...(status === 'draft' ? [{ key: 'copy', label: '复制上周', onClick: onCopy }] : []),
    { key: 'word', label: status === 'draft' ? '导出 Word 预览' : '导出 Word', onClick: () => { exportWeekDocx(monday, week, sessions).catch(e => message.error(e.message || '导出失败')); } },
    ...(status === 'published' ? [{ type: 'divider' as const }, { key: 'close', label: '结算本周', onClick: onClose }] : []),
    ...(locked && isAdmin ? [{ type: 'divider' as const }, { key: 'unlock', label: '解锁（管理员）', onClick: onUnlock }] : []),
  ];

  const planLine = [
    week?.exam_notes?.split('\n').find(l => l.trim()),
    tasks.length ? `老师任务 ${tasks.length} 条` : null,
    week?.general_tasks ? '有通用任务' : null,
  ].filter(Boolean).join(' · ');

  return (
    <div className="tabpage active">
      <style>{CSS}</style>

      {/* 顶栏：周切换 + 状态 + 冲突计数 ｜ 更多 + 主按钮 */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
        <button className="btn" style={{ padding: '4px 8px' }} onClick={() => setMonday(addDays(monday, -7))}><IconChevronLeft size={16} /></button>
        <div style={{ fontWeight: 600, fontSize: 15, minWidth: 120, textAlign: 'center' }}>{md(monday)} – {md(addDays(monday, 6))}</div>
        <button className="btn" style={{ padding: '4px 8px' }} onClick={() => setMonday(addDays(monday, 7))}><IconChevronRight size={16} /></button>
        {monday !== thisMonday && <button className="ns-link" style={{ fontSize: 12 }} onClick={() => setMonday(thisMonday)}>回到本周</button>}
        <span className={`pill ${WEEK_STATUS_PILL[status]}`} title={week?.published_at && status !== 'draft'
          ? `${new Date(week.published_at).toLocaleString('zh-CN')} 发布` : undefined}>{WEEK_STATUS_LABEL[status]}</span>
        {!locked && errCount > 0 && <button className="pill p-red ns-chip" onClick={() => setConflictsOpen(o => !o)}>{errCount} 处撞车</button>}
        {!locked && warnCount > 0 && <button className="pill p-gray ns-chip" onClick={() => setConflictsOpen(o => !o)}>{warnCount} 条提醒</button>}
        {loading && <IconLoader2 className="spinner" size={16} />}
        <div style={{ flex: 1 }} />
        <Dropdown menu={{ items: more }} trigger={['click']}>
          <button className="btn" style={{ padding: '4px 10px' }} title="更多操作"><IconDots size={16} /></button>
        </Dropdown>
        {status === 'draft' && <button className="btn btn-primary" onClick={onPublish}><IconSend size={15} style={{ marginRight: 4 }} />确认并发布</button>}
        {status === 'published' && <button className="btn btn-primary" onClick={() => setMsgOpen(true)}><IconMessage2 size={15} style={{ marginRight: 4 }} />复制群消息</button>}
      </div>

      {conflictsOpen && !locked && conflicts.length > 0 && (
        <div style={{ margin: '0 0 8px', padding: '6px 12px', background: 'var(--color-bg-secondary)', borderRadius: 6 }}>
          <ConflictList items={conflicts} />
        </div>
      )}

      {/* 周计划：一行摘要，点开看全文 */}
      <div style={{ fontSize: 12, color: 'var(--color-text-secondary)', marginBottom: 10, display: 'flex', gap: 8, alignItems: 'baseline' }}>
        <span style={{ color: 'var(--color-text-tertiary)', flexShrink: 0 }}>本周计划</span>
        <span className="ns-one" style={{ flex: 1, minWidth: 0 }}>{planLine || '未填写'}</span>
        {planLine && <button className="ns-link" onClick={() => setPlanExpanded(x => !x)}>{planExpanded ? '收起' : '展开'}</button>}
        <button className="ns-link" onClick={() => setPlanOpen(true)}>编辑</button>
      </div>
      {planExpanded && (
        <div className="card" style={{ marginBottom: 12, padding: '10px 14px', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 14, fontSize: 12 }}>
          <PlanBlock t="考试清单" v={week?.exam_notes} />
          <div><div style={{ color: 'var(--color-text-tertiary)', marginBottom: 2 }}>老师任务</div>
            {tasks.length ? tasks.map((t, i) => <div key={i}><b>{t.teacher}</b>　{t.time}：{t.task}</div>) : <span style={{ color: 'var(--color-text-tertiary)' }}>未填写</span>}</div>
          <PlanBlock t="通用任务 / 学管任务" v={week?.general_tasks} />
        </div>
      )}

      {/* 课表：日期 × 教室。卡片可拖到别的格子改日期 / 教室 */}
      <div style={{ overflowX: 'auto' }}>
        <table className="ns-grid">
          <thead><tr>
            <th style={{ width: 84 }}>日期</th>
            {rooms.map(r => <th key={r}>{r}{ROOM_HINT[r] && <span style={{ fontWeight: 400, color: 'var(--color-text-tertiary)' }}> · {ROOM_HINT[r]}</span>}</th>)}
            <th style={{ width: 150 }}>未定 / 线上</th>
          </tr></thead>
          <tbody>
            {days.map(d => {
              const note = roomNotes.find(n => n.date === d);
              const isToday = d === today;
              return (
                <tr key={d} style={{ background: isToday ? 'var(--color-bg-secondary)' : undefined }}>
                  <td className="ns-day">
                    <div style={{ fontWeight: 600 }}>{md(d)} {weekdayOf(d)}</div>
                    {isToday && <span className="pill p-blue" style={{ fontSize: 10 }}>今天</span>}
                    {note?.note && <div style={{ fontSize: 11, color: 'var(--color-text-tertiary)', marginTop: 2 }}>{note.note}</div>}
                  </td>
                  {[...rooms, null].map(r => {
                    const key = `${d}|${r ?? ''}`;
                    const noteText = r ? note?.[`r${r}`] : null;
                    return (
                      <td key={r ?? 'none'} className={`ns-cell${overKey === key ? ' ns-over' : ''}`} {...dropProps(d, r)}>
                        {sessions.filter(s => s.session_date === d && (r ? s.room === r : !s.room)).map(s => (
                          <SessionCard key={s.id} s={s} nodes={nodes} draggable={!locked}
                            dragging={dragId === s.id} conflict={errorIds.has(s.id)}
                            changed={changedAfterPublish(s, week)}
                            ordinal={s.scale === 'small' ? smallClassOrdinal(s, sessions) : null}
                            onDragStart={() => setDragId(s.id)} onDragEnd={() => { setDragId(null); setOverKey(null); }}
                            onClick={() => openEdit(s)} />
                        ))}
                        {r && noteEdit === key
                          ? <RoomNoteInput value={noteText || ''} onSave={t => setRoomNote(d, r, t)} onCancel={() => setNoteEdit(null)} />
                          : noteText && <div className="ns-one" title={noteText}
                              style={{ fontSize: 11, color: 'var(--color-text-tertiary)', cursor: locked ? undefined : 'text' }}
                              onClick={() => !locked && setNoteEdit(key)}>{noteText}</div>}
                        {!locked && (
                          <div className="ns-add">
                            <button className="ns-link" onClick={() => setEditing({ v: emptySession(d, r) })}><IconPlus size={11} /> 排课</button>
                            {r && !noteText && noteEdit !== key && <button className="ns-link" onClick={() => setNoteEdit(key)}>备注</button>}
                          </div>
                        )}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {!locked && sessions.length > 0 && (
        <div style={{ fontSize: 11, color: 'var(--color-text-tertiary)', marginTop: 4 }}>拖动课程卡片到别的格子可改日期 / 教室；点卡片编辑。</div>
      )}

      <NightStudyBoard monday={monday} sessions={sessions} nameOf={nameOf} />

      {msgOpen && <GroupMessageModal text={groupMessage(monday, week, sessions, nameOf)} onClose={() => setMsgOpen(false)} />}
      {editing && (
        <SessionModal init={editing} subjects={subjects} nodes={nodes} teachers={teachers} rooms={rooms}
          onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />
      )}
      {planOpen && (
        <WeekPlanModal monday={monday} week={week} teachers={teachers.map(t => t.name)}
          onClose={() => setPlanOpen(false)} onSaved={() => { setPlanOpen(false); reload(); }} />
      )}
    </div>
  );
}

function PlanBlock({ t, v }: { t: string; v?: string | null }) {
  return (
    <div><div style={{ color: 'var(--color-text-tertiary)', marginBottom: 2 }}>{t}</div>
      <div style={{ whiteSpace: 'pre-wrap' }}>{v || <span style={{ color: 'var(--color-text-tertiary)' }}>未填写</span>}</div></div>
  );
}

// 精简卡片：时段 + 老师 / 科目 + 内容（一行）/ 有才显示的标记。类型用左边框颜色，详情放悬浮提示
function SessionCard({ s, nodes, draggable, dragging, conflict, changed, ordinal, onDragStart, onDragEnd, onClick }: {
  s: NightSession; nodes: NodeOpt[]; draggable: boolean; dragging: boolean; conflict: boolean;
  changed: 'new' | 'edited' | null; ordinal: { n: number; of: number } | null;
  onDragStart: () => void; onDragEnd: () => void; onClick: () => void;
}) {
  const node = nodes.find(n => n.id === s.milestone_id);
  const tip = [
    `${KIND_LABEL[s.kind] || s.kind}${s.scale === 'small' ? ' · 小课' : ''}`,
    s.subject, s.topic, node && `→ ${node.title}`, s.notes, conflict && '⚠ 与同时段的课撞车',
  ].filter(Boolean).join('\n');
  const tags = [
    s.scale === 'small' && <span key="s" className={`ns-tag${s.student_ids?.length ? '' : ' warn'}`}>
      小课 {s.student_ids?.length ? `${s.student_ids.length}人` : '缺名单'}{ordinal && ordinal.of > 1 ? ` ${ordinal.n}/${ordinal.of}` : ''}</span>,
    s.origin === 'extra' && <span key="e" className="ns-tag">加课</span>,
    changed && <span key="c" className="ns-tag warn">{changed === 'new' ? '发布后新增' : '发布后改过'}</span>,
  ].filter(Boolean);
  return (
    <div className={`ns-card${conflict ? ' ns-conflict' : ''}${dragging ? ' ns-dragging' : ''}`}
      style={{ borderLeftColor: conflict ? undefined : KIND_COLOR[s.kind] || '#95a5a6' }}
      title={tip} draggable={draggable} onClick={onClick}
      onDragStart={e => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(s.id)); onDragStart(); }}
      onDragEnd={onDragEnd}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 4 }}>
        <b>{hm(s.start_time) || '时间未定'}{s.end_time ? `–${hm(s.end_time)}` : ''}</b>
        <span className="ns-one" style={{ color: 'var(--color-text-secondary)' }}>{s.teacher_name || ''}</span>
      </div>
      <div className="ns-one">
        <b style={{ fontWeight: 600 }}>{subjCn(s.subject) || KIND_LABEL[s.kind] || ''}</b>
        <span style={{ color: 'var(--color-text-secondary)' }}> {s.topic}</span>
      </div>
      {tags.length > 0 && <div style={{ marginTop: 1 }}>{tags}</div>}
    </div>
  );
}

// 教室用途备注（如「19:00 起转静音」）：回车 / 失焦保存，Esc 取消
function RoomNoteInput({ value, onSave, onCancel }: { value: string; onSave: (t: string) => void; onCancel: () => void }) {
  const [v, setV] = useState(value);
  return (
    <input className="input" autoFocus value={v} placeholder="教室用途备注，如：19:00 起转静音" onChange={e => setV(e.target.value)}
      onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') onCancel(); }}
      onBlur={() => (v.trim() !== value ? onSave(v.trim()) : onCancel())}
      style={{ width: '100%', fontSize: 11, padding: '2px 6px', minHeight: 22 }} />
  );
}

// 表单项：必须定义在组件外，否则每次渲染都是新组件类型，输入框会掉焦点
function L({ t, children, span }: { t: string; children: React.ReactNode; span?: boolean }) {
  return <div style={{ gridColumn: span ? '1 / -1' : undefined }}><label className="form-label">{t}</label>{children}</div>;
}

function SessionModal({ init, subjects, nodes, teachers, rooms, onClose, onSaved }: {
  init: { id?: number; v: NightSessionInput }; subjects: SubjectOpt[]; nodes: NodeOpt[]; rooms: string[];
  teachers: { name: string; id: string | null }[]; onClose: () => void; onSaved: () => void;
}) {
  const [v, setV] = useState<NightSessionInput>({ ...init.v, start_time: hm(init.v.start_time) || null, end_time: hm(init.v.end_time) || null });
  const [saving, setSaving] = useState(false);
  const set = (p: Partial<NightSessionInput>) => setV(x => ({ ...x, ...p }));
  const roomOpts = useMemo(() => [...new Set([...rooms, '106', '小教室', '公司', '109', '110'])], [rooms]);

  // 科目按项目分组；考核节点只列该科的，子项带父节点名
  const subjOptions = useMemo(() => {
    const groups = new Map<string, SubjectOpt[]>();
    subjects.forEach(s => groups.set(s.program, [...(groups.get(s.program) || []), s]));
    return [...groups].map(([program, list]) => ({ label: program || '未归属项目', options: list.map(s => ({ value: s.id, label: s.name })) }));
  }, [subjects]);
  const nodeOptions = useMemo(() => nodes.filter(n => n.program_subject_id === v.program_subject_id).map(n => {
    const parent = n.parent_id ? nodes.find(p => p.id === n.parent_id) : null;
    return { value: n.id, label: `${parent ? `${parent.title} › ` : ''}${n.title}${n.weight_percent ? `（${n.weight_percent}%）` : ''}${n.due_date ? ` · ${md(n.due_date)}` : ''}` };
  }), [nodes, v.program_subject_id]);

  // 小课名单：只列选了该科的学生；换科目时清掉不在新科目里的人
  const [stuOpts, setStuOpts] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => {
    if (!v.program_subject_id) { setStuOpts([]); return; }
    let alive = true;
    loadSubjectStudents(v.program_subject_id).then(list => { if (alive) setStuOpts(list); }).catch(() => alive && setStuOpts([]));
    return () => { alive = false; };
  }, [v.program_subject_id]);

  const save = async () => {
    if (!v.session_date) { message.warning('请选择日期'); return; }
    if (!v.topic?.trim()) { message.warning('请填写内容'); return; }
    const t = teachers.find(x => x.name.toLowerCase() === (v.teacher_name || '').trim().toLowerCase());
    setSaving(true);
    try {
      await saveSession({
        ...v, topic: v.topic.trim(), teacher_name: v.teacher_name?.trim() || null, teacher_id: t?.id ?? null,
        start_time: v.start_time || null, end_time: v.end_time || null,
        student_ids: v.student_ids?.length ? v.student_ids : null,
      }, init.id);
      message.success('已保存'); onSaved();
    } catch (e: any) { message.error(e.message || '保存失败'); }
    finally { setSaving(false); }
  };
  const del = () => Modal.confirm({
    title: '删除这节课？', okButtonProps: { danger: true },
    onOk: async () => { try { await deleteSession(init.id!); message.success('已删除'); onSaved(); } catch (e: any) { message.error(e.message || '删除失败'); } },
  });

  return (
    <Modal open title={init.id ? '编辑晚自习课程' : '新增晚自习课程'} onCancel={onClose} width={620}
      footer={[
        init.id ? <button key="d" className="btn" style={{ color: 'var(--color-danger)', float: 'left' }} onClick={del}><IconTrash size={14} /> 删除</button> : null,
        <button key="c" className="btn" onClick={onClose}>取消</button>,
        <button key="s" className="btn btn-primary" onClick={save} disabled={saving}>{saving ? '保存中…' : '保存'}</button>,
      ]}>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginTop: 8 }}>
        <L t="日期"><input type="date" className="input" style={{ width: '100%' }} value={v.session_date} onChange={e => set({ session_date: e.target.value })} /></L>
        <L t="教室">
          <AutoComplete style={{ width: '100%' }} value={v.room ?? ''} placeholder="选择或输入教室；留空 = 未定 / 线上"
            options={roomOpts.map(r => ({ value: r, label: r }))} onChange={x => set({ room: x?.trim() || null })} />
        </L>
        <L t="开始"><input type="time" className="input" style={{ width: '100%' }} value={v.start_time || ''} onChange={e => set({ start_time: e.target.value || null })} /></L>
        <L t="结束"><input type="time" className="input" style={{ width: '100%' }} value={v.end_time || ''} onChange={e => set({ end_time: e.target.value || null })} /></L>
        <L t="类型">
          <Select style={{ width: '100%' }} value={v.kind} onChange={x => set({ kind: x })}
            options={Object.entries(KIND_LABEL).map(([value, label]) => ({ value, label }))} />
        </L>
        <L t="科目（可空：跨科答疑 / 事务）">
          <Select style={{ width: '100%' }} allowClear showSearch optionFilterProp="label" value={v.program_subject_id ?? undefined}
            options={subjOptions} placeholder="选择科目"
            onChange={(id?: number) => set({ program_subject_id: id ?? null, subject: subjects.find(s => s.id === id)?.name ?? null, milestone_id: null, student_ids: null })} />
        </L>
        <L t="针对的考核（选了会出现在学生报告的考核日历上）" span>
          <Select style={{ width: '100%' }} allowClear showSearch optionFilterProp="label" value={v.milestone_id ?? undefined}
            disabled={!v.program_subject_id} placeholder={v.program_subject_id ? '选择考核项目' : '先选科目'}
            options={nodeOptions} onChange={(id?: number) => set({ milestone_id: id ?? null })} />
        </L>
        <L t="授课老师">
          <AutoComplete style={{ width: '100%' }} value={v.teacher_name || ''} placeholder="选择或直接输入名字"
            options={teachers.map(t => ({ value: t.name, label: t.id ? t.name : `${t.name}（无账号）` }))}
            filterOption={(input, o) => String(o?.value || '').toLowerCase().includes(input.toLowerCase())}
            onChange={x => set({ teacher_name: x || null })} />
        </L>
        <L t="助教 / 值班"><input className="input" style={{ width: '100%' }} value={v.assistants || ''} onChange={e => set({ assistants: e.target.value || null })} /></L>
        <L t="大课 / 小课">
          <Select style={{ width: '100%' }} value={v.scale} onChange={x => set({ scale: x })}
            options={[{ value: 'big', label: '大课（该科全部选课学生）' }, { value: 'small', label: '小课（指定名单，可后补）' }]} />
        </L>
        <div />
        <L t={v.scale === 'small' ? '小课名单（可以先空着，发布前会提醒）' : '指定学生（选了人就算小课）'} span>
          <Select mode="multiple" style={{ width: '100%' }} allowClear showSearch optionFilterProp="label"
            disabled={!v.program_subject_id} placeholder={v.program_subject_id ? (v.scale === 'small' ? '选择小课学生' : '不选即为大课') : '先选科目'}
            value={v.student_ids || []} onChange={(ids: string[]) => set({ student_ids: ids.length ? ids : null, ...(ids.length ? { scale: 'small' } : {}) })}
            options={stuOpts.map(x => ({ value: x.id, label: x.name }))} />
        </L>
        <L t="内容（讲什么）" span>
          <textarea className="input" rows={3} style={{ width: '100%' }} value={v.topic} placeholder="如：统计 CT2（7.5%）考前大课：讲重难点，强调考什么"
            onChange={e => set({ topic: e.target.value })} />
        </L>
        <L t="备注" span><input className="input" style={{ width: '100%' }} value={v.notes || ''} placeholder="如：其余时间值班答疑；28 人" onChange={e => set({ notes: e.target.value || null })} /></L>
      </div>
    </Modal>
  );
}

function WeekPlanModal({ monday, week, teachers, onClose, onSaved }: {
  monday: string; week: NightWeek | null; teachers: string[]; onClose: () => void; onSaved: () => void;
}) {
  const [title, setTitle] = useState(week?.title || defaultWeekTitle(monday));
  const [exam, setExam] = useState(week?.exam_notes || '');
  const [general, setGeneral] = useState(week?.general_tasks || '');
  const [tasks, setTasks] = useState<TeacherTask[]>(((week?.teacher_tasks as unknown as TeacherTask[]) || []).map(t => ({ ...t })));
  const [saving, setSaving] = useState(false);
  const setTask = (i: number, p: Partial<TeacherTask>) => setTasks(ts => ts.map((t, j) => (j === i ? { ...t, ...p } : t)));

  const save = async () => {
    setSaving(true);
    try {
      await saveWeek(monday, {
        title: title.trim() || defaultWeekTitle(monday), exam_notes: exam.trim() || null, general_tasks: general.trim() || null,
        teacher_tasks: tasks.filter(t => t.teacher.trim() && t.task.trim()) as any,
      });
      message.success('周计划已保存'); onSaved();
    } catch (e: any) { message.error(e.message || '保存失败'); }
    finally { setSaving(false); }
  };
  return (
    <Modal open title={`编辑周计划 · ${md(monday)}–${md(addDays(monday, 4))}`} onCancel={onClose} onOk={save} okText="保存" confirmLoading={saving} width={720}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 8, maxHeight: '65vh', overflowY: 'auto' }}>
        <div><label className="form-label">标题</label><input className="input" style={{ width: '100%' }} value={title} onChange={e => setTitle(e.target.value)} /></div>
        <div><label className="form-label">考试清单（本周 / 下周）</label>
          <textarea className="input" rows={4} style={{ width: '100%' }} value={exam} onChange={e => setExam(e.target.value)}
            placeholder={'本周考试：统计 Common Test 2（7.5%）……\n下周考试：……'} /></div>
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <label className="form-label">老师任务（不落到具体晚上的，如群内答疑、整理资料）</label>
            <button className="btn" style={{ padding: '0 10px', minHeight: 24, fontSize: 12 }} onClick={() => setTasks(ts => [...ts, { teacher: '', time: '本周', task: '' }])}>
              <IconPlus size={12} /> 添加</button>
          </div>
          {tasks.map((t, i) => (
            <div key={i} style={{ display: 'grid', gridTemplateColumns: '130px 110px 1fr auto', gap: 8, marginBottom: 6 }}>
              <AutoComplete value={t.teacher} options={teachers.map(n => ({ value: n }))} placeholder="老师" onChange={x => setTask(i, { teacher: x })} />
              <input className="input" value={t.time} placeholder="时间" onChange={e => setTask(i, { time: e.target.value })} />
              <input className="input" value={t.task} placeholder="任务" onChange={e => setTask(i, { task: e.target.value })} />
              <button className="btn" style={{ padding: '4px 8px', minHeight: 0, color: 'var(--color-danger)' }} onClick={() => setTasks(ts => ts.filter((_, j) => j !== i))}><IconTrash size={14} /></button>
            </div>
          ))}
        </div>
        <div><label className="form-label">通用任务 / 学管任务</label>
          <textarea className="input" rows={5} style={{ width: '100%' }} value={general} onChange={e => setGeneral(e.target.value)}
            placeholder="周一至周四同步下下周空闲时间给 Gris；资料整理上传 NFE 内部资料库……" /></div>
      </div>
    </Modal>
  );
}

function ConflictList({ items }: { items: Conflict[] }) {
  return (
    <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13 }}>
      {items.map((c, i) => (
        <li key={i} style={{ color: c.level === 'error' ? 'var(--color-danger)' : 'var(--color-text-secondary)' }}>{c.msg}</li>
      ))}
    </ul>
  );
}

// 群消息：微信里直接读的纯文本，与 Word 同一份数据生成。可以先在框里改再复制。
function GroupMessageModal({ text, onClose }: { text: string; onClose: () => void }) {
  const [v, setV] = useState(text);
  const copy = async () => {
    try { await navigator.clipboard.writeText(v); message.success('已复制，去群里粘贴'); }
    catch { message.error('复制失败，请手动全选复制'); }
  };
  return (
    <Modal open title="群消息" onCancel={onClose} width={620}
      footer={[<button key="c" className="btn" onClick={onClose}>关闭</button>,
        <button key="s" className="btn btn-primary" onClick={copy}><IconCopy size={14} style={{ marginRight: 4 }} />复制</button>]}>
      <textarea className="input" rows={18} style={{ width: '100%', fontFamily: 'inherit', fontSize: 13 }} value={v} onChange={e => setV(e.target.value)} />
    </Modal>
  );
}
