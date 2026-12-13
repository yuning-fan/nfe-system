// 晚自习排课页底部：本周概览（大课覆盖 / 小课分组 / 风险名单覆盖），一张卡片。
// 风险名单与「成绩总表 → 风险名单」同一口径（buildRiskLists：可横比科目取低于均分/中位的最低 7 人，
// 人数不足的科目取低于过线分的人），学生名单与成绩走 gradeOverviewData 的全员通道——
// 别换成 useStudentStore，它按可见范围收窄，学管会拿子集算出错误的名单。
import { useEffect, useMemo, useState } from 'react';
import { IconLoader2 } from '@tabler/icons-react';
import { useAcademicStore } from '../../store/useAcademicStore';
import { fetchGradeOverviewRaw, type OverviewRaw } from '../../lib/gradeOverviewData';
import { buildGradeOverview, buildRiskLists, type SubjectCell } from '../../lib/gradeOverview';
import { loadSubjectStudents, md, subjCn, type NightSession } from '../../lib/nightStudy';

const subjName = (s?: string | null) => subjCn(s) || '不限科目';
const sec: React.CSSProperties = { fontSize: 12, color: 'var(--color-text-tertiary)', marginBottom: 4 };

export default function NightStudyBoard({ monday, sessions, nameOf }: {
  monday: string; sessions: NightSession[]; nameOf: (id: string) => string;
}) {
  const big = useMemo(() => sessions.filter(s => s.scale !== 'small'), [sessions]);

  // 大课覆盖人数 = 选了该科（未退课）的学生数
  const [enrolled, setEnrolled] = useState<Record<number, number>>({});
  useEffect(() => {
    const ids = [...new Set(big.map(s => s.program_subject_id).filter((x): x is number => !!x))].filter(id => !(id in enrolled));
    if (!ids.length) return;
    Promise.all(ids.map(id => loadSubjectStudents(id).then(l => [id, l.length] as const).catch(() => [id, -1] as const)))
      .then(rs => setEnrolled(m => ({ ...m, ...Object.fromEntries(rs) })));
  }, [big]); // eslint-disable-line react-hooks/exhaustive-deps

  const bigBySubj = useMemo(() => {
    const g = new Map<string, { n: number; psId: number | null }>();
    for (const s of big) {
      const k = subjName(s.subject);
      const cur = g.get(k) ?? { n: 0, psId: s.program_subject_id };
      cur.n++; g.set(k, cur);
    }
    return [...g];
  }, [big]);

  // 小课按「同老师 + 同科目 + 同名单」归成一组，一组一行
  const smallGroups = useMemo(() => {
    const g = new Map<string, NightSession[]>();
    for (const s of sessions.filter(x => x.scale === 'small')) {
      const k = `${(s.teacher_name || '').toLowerCase()}|${s.program_subject_id}|${[...(s.student_ids || [])].sort().join(',')}`;
      (g.get(k) ?? g.set(k, []).get(k)!).push(s);
    }
    return [...g.values()];
  }, [sessions]);

  if (!sessions.length) return null;
  return (
    <div className="card" style={{ marginTop: 14, padding: '12px 16px', fontSize: 13, display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div>
        <div style={sec}>大课 · {big.length} 节</div>
        {bigBySubj.length
          ? <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 16px' }}>
              {bigBySubj.map(([k, v]) => {
                const n = v.psId ? enrolled[v.psId] : undefined;
                return <span key={k}><b>{k}</b> {v.n} 节{n != null && n >= 0 ? ` · ${n} 人` : ''}</span>;
              })}
            </div>
          : <span style={{ color: 'var(--color-text-tertiary)' }}>无</span>}
      </div>

      <div>
        <div style={sec}>小课 · {smallGroups.length} 组 / {sessions.length - big.length} 节</div>
        {!smallGroups.length && <span style={{ color: 'var(--color-text-tertiary)' }}>无</span>}
        {smallGroups.map(g => {
          const s = g[0];
          return (
            <div key={s.id} style={{ display: 'flex', gap: 8, alignItems: 'baseline', marginBottom: 2 }}>
              <span style={{ flexShrink: 0 }}><b>{subjName(s.subject)}</b> · {s.teacher_name || '老师未定'} · {g.map(x => md(x.session_date)).join('、')}</span>
              <span className="ns-one" style={{ color: s.student_ids?.length ? 'var(--color-text-secondary)' : 'var(--color-warning, #b7791f)', minWidth: 0 }}>
                {s.student_ids?.length ? `${s.student_ids.length} 人：${s.student_ids.map(nameOf).join('、')}` : '名单待补'}
              </span>
            </div>
          );
        })}
      </div>

      <RiskCoverage key={monday} sessions={sessions} />
    </div>
  );
}

// 风险名单里这周没被本科小课覆盖到的学生。默认只看本周排了课的科目
function RiskCoverage({ sessions }: { sessions: NightSession[] }) {
  const { milestones, programSubjects, programs, fetchMilestones, fetchProgramsAndSubjects } = useAcademicStore();
  const [raw, setRaw] = useState<OverviewRaw | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  useEffect(() => { fetchMilestones(); fetchProgramsAndSubjects(); }, [fetchMilestones, fetchProgramsAndSubjects]);
  useEffect(() => {
    let alive = true;
    fetchGradeOverviewRaw().then(r => alive && setRaw(r)).catch(e => alive && setErr(e.message || String(e)));
    return () => { alive = false; };
  }, []);

  const risk = useMemo(() => {
    if (!raw || !milestones.length) return null;
    const ov = buildGradeOverview({ students: raw.students, gradeRecords: raw.grades, milestones, programSubjects, programs });
    const r = buildRiskLists(ov.cells);
    // 同一人同一科可能同时出现在两张名单里，按「学生×科目」去重
    const seen = new Set<string>();
    return [...r.list, ...r.soloBelowPass].filter(c => { const k = `${c.studentId}|${c.psId}`; return !seen.has(k) && !!seen.add(k); });
  }, [raw, milestones, programSubjects, programs]);

  const view = useMemo(() => {
    if (!risk) return null;
    const smallBy = new Map<number, Set<string>>();
    const weekSubjects = new Set<number>();
    for (const s of sessions) {
      if (!s.program_subject_id) continue;
      weekSubjects.add(s.program_subject_id);
      if (s.scale === 'small') {
        const set = smallBy.get(s.program_subject_id) ?? smallBy.set(s.program_subject_id, new Set()).get(s.program_subject_id)!;
        (s.student_ids || []).forEach(id => set.add(id));
      }
    }
    const uncovered = risk.filter(c => !smallBy.get(c.psId)?.has(c.studentId));
    const groups = new Map<number, SubjectCell[]>();
    for (const c of uncovered) (groups.get(c.psId) ?? groups.set(c.psId, []).get(c.psId)!).push(c);
    const list = [...groups.values()].sort((a, b) => b.length - a.length);
    const inWeek = list.filter(g => weekSubjects.has(g[0].psId));
    return {
      total: risk.length, uncovered: uncovered.length, inWeekCount: inWeek.reduce((n, g) => n + g.length, 0),
      list, inWeek, smallBy,
    };
  }, [risk, sessions]);

  const shown = view ? (all ? view.list : view.inWeek) : [];
  return (
    <div>
      <div style={{ ...sec, display: 'flex', gap: 10, alignItems: 'baseline' }}>
        <span>风险名单覆盖（与成绩总表同口径；被排进同科小课名单才算覆盖）</span>
        {view && <button className="ns-link" onClick={() => setOpen(o => !o)}>{open ? '收起' : '展开'}</button>}
        {view && open && <button className="ns-link" onClick={() => setAll(a => !a)}>{all ? '只看本周排了课的科目' : '显示全部科目'}</button>}
      </div>
      {err && <div style={{ color: 'var(--color-danger)' }}>{err}</div>}
      {!err && !view && <IconLoader2 className="spinner" size={16} />}
      {view && (
        <div>
          风险名单 {view.total} 人次，本周小课覆盖 <b>{view.total - view.uncovered}</b>；
          本周排了课的科目里还有 <b style={{ color: view.inWeekCount ? 'var(--color-danger)' : undefined }}>{view.inWeekCount}</b> 人次没覆盖
          {view.uncovered > view.inWeekCount && <span style={{ color: 'var(--color-text-tertiary)' }}>（其余 {view.uncovered - view.inWeekCount} 人次在本周没排的科目）</span>}
        </div>
      )}
      {view && open && shown.map(g => (
        <div key={g[0].psId} style={{ marginTop: 4 }}>
          <b>{subjName(g[0].subject)}</b>
          <span style={{ color: 'var(--color-text-tertiary)' }}> {g[0].program}{view.smallBy.has(g[0].psId) ? ' · 有小课但不在名单' : ''}：</span>
          <span style={{ color: 'var(--color-text-secondary)' }}>{g.map(c => `${c.name} ${c.avg.toFixed(0)}${c.belowPass ? '↓' : ''}`).join('、')}</span>
        </div>
      ))}
      {view && open && !shown.length && <div style={{ color: 'var(--color-text-tertiary)', marginTop: 4 }}>没有未覆盖的人</div>}
    </div>
  );
}
