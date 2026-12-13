#!/usr/bin/env python3
"""
升学距离表 —— 每人「目标分数（GPA + EAP）」与「还差多少」，供上报用。

用法：  python3 生成_升学距离表.py [输出目录]

口径（与家长报告 / 成绩总表页一致，照搬 reportDocx.summarizeSubject）：
  · 科目加权均分 = 已评部分的加权均分；父节点子项未录全时，已录子项按
    「父权重 × 子占父%」先行计入。
  · 等级与绩点照搬 reportDocx 的 GRADE_BANDS（A+ ≥90 = 9 … C- ≥50 = 1，<50 = 0）。
  · GPA = 非 EAP 科目绩点的平均，**不含 EAP**。

EAP 档位不取 uoa_programmes 的 eap_min，而是用业务侧分的三档（50/65/70）——
库里 31 个专业没有任何一个 eap_min ≤ 50，50% 档是「不走奥大直录、过预科即可」
的业务口径，表里表达不了，只能在这里写死。改档位改 EAP_TIER。
"""
import json, subprocess, sys
from datetime import date
from collections import defaultdict
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.utils import get_column_letter

REF = 'pypznlokmhzvzscaibii'
BANDS = [(90,'A+',9),(85,'A',8),(80,'A-',7),(75,'B+',6),(70,'B',5),
         (65,'B-',4),(60,'C+',3),(55,'C',2),(50,'C-',1),(0,'D',0)]
def band(v):
    for lo,g,p in BANDS:
        if v >= lo: return g,p
    return 'D',0
is_eap = lambda n: n.upper().startswith('EAP')

# 业务侧的 EAP 三档（用户口径，2026-11-19 确认）
EAP_TIER = {}
for nm in '赵思涵 李元 葛晨曦 张馨元 李菲 范文嘉 赵紫萱 陈雅蓁 张希珃 叶羽萱 谢来格 郑楚凡 王栩哲 高一菲 陈几何 张铄 沈永欢 蔡佳虹 姜茗浩 葛蕴瑶 陶政言 鲁启承 汤佳琦 王新然'.split(): EAP_TIER[nm]=50
for nm in '梁钦舒 周和璇 沈思妤 虞霖涛 张可嘉'.split(): EAP_TIER[nm]=65
for nm in '张祺俊 周继翀 李宗泽 王梓苹 朱锶语 陈秋彤'.split(): EAP_TIER[nm]=70

# 库里 target_programme_id 为空/不准，由用户 2026-11-19 口述补的四人
FIX = {
  '张馨元': ('BSc', 'Computer Science', 3.0),
  '李菲':   ('ConjointStd', 'BDes/BSc Conjoint – Computer Science', 3.9),
  '赵思涵': ('BSc 或 BA', 'Psychology', 3.0),      # BA 的话 GPA 要求是 2.4，待确认
  '张可嘉': ('BSportHPE', 'Sport, Health and Physical Education', 2.4),
  # 2026-11-19 改专业：原 BNurs(GPA 4.0/EAP 70%) → BSc other majors(GPA 3.0/EAP 65%)
  '王新然': ('BSc', 'Bachelor of Science (BSc) in Information and Technology Management', 3.0),
}

def q(sql):
    t = subprocess.run(['security','find-generic-password','-s','Supabase CLI','-w'],
                       capture_output=True,text=True,check=True).stdout.strip()
    o = subprocess.run(['curl','-s','-X','POST',
        f'https://api.supabase.com/v1/projects/{REF}/database/query',
        '-H',f'Authorization: Bearer {t}','-H','Content-Type: application/json',
        '--data',json.dumps({'query':sql})],capture_output=True,text=True,check=True).stdout
    d = json.loads(o)
    if isinstance(d,dict): raise SystemExit(f'查询失败：{d}')
    return d

nodes = q("""select m.id,m.parent_id,m.program_subject_id ps,m.weight_percent::float w
             from academic_milestones m
             where m.program_subject_id in (select distinct m2.program_subject_id
                   from academic_milestones m2 join grade_records g on g.milestone_id=m2.id)""")
grades = q("select student_id, milestone_id, score::float score from grade_records where score is not null")
subs   = {r['ps']: r for r in q("""select ps.id ps, ps.subject_name sub, pr.name prog
                                   from program_subjects ps join programs pr on pr.id=ps.program_id""")}
stu    = q("""select p.id, p.full_name n, si.nfe_no, si.english_level eng,
                     si.target_university tu, si.target_degree td,
                     up.code tgt, up.programme prog_name, up.gpa_min::float gpa_min,
                     up.eap_min::float eap_min, up.english_alternative alt,
                     (select full_name from profiles a where a.id=si.nz_advisor_id) adv
              from profiles p join students_info si on si.student_id=p.id
              left join uoa_programmes up on up.id=si.target_programme_id
              where p.role='student'""")

byps = defaultdict(list)
for n in nodes: byps[n['ps']].append(n)
sc = {(g['student_id'],g['milestone_id']): g['score'] for g in grades}

def subject_avg(ps, sid):
    """报告口径：父节点子项没录全时，已录子项按 父×子占父% 先行计入。"""
    ns = byps[ps]; tops=[n for n in ns if not n['parent_id']]
    kids = defaultdict(list)
    for n in ns:
        if n['parent_id']: kids[n['parent_id']].append(n)
    gw = e = 0.0
    for t in tops:
        w = t['w'] or 0; ks = kids.get(t['id'], [])
        if ks:
            cs = [sc.get((sid,k['id'])) for k in ks]
            if all(c is not None for c in cs):
                s = sum(((k['w'] or 0)/100)*c for k,c in zip(ks,cs)); gw += w; e += w/100*s
            else:
                for k,c in zip(ks,cs):
                    if c is not None:
                        ww = w*(k['w'] or 0)/100; gw += ww; e += ww/100*c
        else:
            s = sc.get((sid,t['id']))
            if s is not None: gw += w; e += w/100*s
    return (round(e/gw*100,1), round(gw,1)) if gw else (None,None)

rows = []
for s in stu:
    if s['n'] not in EAP_TIER: continue        # 只做这 35 人（名单范围）
    per = {}
    for ps in byps:
        a,gw = subject_avg(ps, s['id'])
        if a is not None: per[subs[ps]['sub']] = (a,gw)
    eap = next(((a,gw) for nm,(a,gw) in per.items() if is_eap(nm)), (None,None))
    non = {nm:v for nm,v in per.items() if not is_eap(nm)}
    gpa = round(sum(band(v[0])[1] for v in non.values())/len(non),2) if non else None

    code, degree, gpa_min = s['tgt'], (s['td'] or s['prog_name']), s['gpa_min']
    fixed = s['n'] in FIX
    if fixed: code, degree, gpa_min = FIX[s['n']]

    eap_req = EAP_TIER[s['n']]
    rows.append(dict(
        name=s['n'], nfe=s['nfe_no'], adv=s['adv'], tu=s['tu'], code=code, degree=degree,
        gpa_min=gpa_min, gpa=gpa, n_sub=len(non),
        eap_req=eap_req, eap=eap[0], eap_gw=eap[1], eng=s['eng'], fixed=fixed,
        subjects='；'.join(f'{nm} {v[0]}' for nm,v in sorted(non.items(), key=lambda x:-x[1][0])),
    ))

for r in rows:
    r['gpa_gap'] = None if (r['gpa'] is None or r['gpa_min'] is None) else round(r['gpa_min']-r['gpa'],2)
    r['eap_gap'] = None if r['eap'] is None else round(r['eap_req']-r['eap'],1)
    bad = []
    if r['gpa_gap'] is not None and r['gpa_gap'] > 0: bad.append('GPA')
    if r['eap_gap'] is not None and r['eap_gap'] > 0: bad.append('EAP')
    r['short'] = bad
    r['verdict'] = ('两项都差' if len(bad)==2 else f'差{bad[0]}' if bad else
                    ('待定（目标专业没填）' if r['gpa_min'] is None else '达标'))

TIER_ORDER = {70:0, 65:1, 50:2}
rows.sort(key=lambda r: (0 if r['short'] else 1, TIER_ORDER[r['eap_req']],
                         -(r['gpa_gap'] or -99), -(r['eap_gap'] or -99)))

# ---------- 终端输出 ----------
W = '{:<7}{:<13}{:>7}{:>7}{:>8}{:>8}{:>7}{:>8}  {}'
print(W.format('姓名','目标专业','GPA要求','当前GPA','GPA差','EAP要求','当前EAP','EAP差','判定'))
print('-'*96)
for r in rows:
    print(W.format(
        r['name'], (r['code'] or '—')[:12],
        str(r['gpa_min'] or '—'), str(r['gpa'] if r['gpa'] is not None else '—'),
        ('—' if r['gpa_gap'] is None else ('刚好' if r['gpa_gap']==0 else f"+{-r['gpa_gap']:.2f}" if r['gpa_gap']<0 else f"★{r['gpa_gap']:.2f}")),
        f"{r['eap_req']}%", str(r['eap'] if r['eap'] is not None else '—'),
        ('—' if r['eap_gap'] is None else ('刚好' if r['eap_gap']==0 else f"+{-r['eap_gap']:.1f}" if r['eap_gap']<0 else f"★{r['eap_gap']:.1f}")),
        r['verdict'] + ('  （专业为口述补充）' if r['fixed'] else '')))
need = [r for r in rows if r['short']]
direct = [r for r in need if r['eap_req'] in (65,70)]
tier50 = [r for r in need if r['eap_req'] == 50]
print(f"\n【奥大直录档 65/70%】该上名单 {len(direct)} 人：")
for r in direct:
    print(f"   {r['name']:<6} {'+'.join(r['short']):<8} GPA {r['gpa']}/{r['gpa_min']}   EAP {r['eap']}/{r['eap_req']}%")
print(f"\n【50% 档】按所挂专业的 GPA 要求算会差的 {len(tier50)} 人（这一档 GPA 要求是否适用待定）：")
for r in tier50:
    print(f"   {r['name']:<6} {'+'.join(r['short']):<8} GPA {r['gpa']}/{r['gpa_min']} ({r['code']})   EAP {r['eap']} 已过 50%")

# ---------- Excel ----------
wb = Workbook(); ws = wb.active; ws.title = '升学距离'
HDR = PatternFill('solid', fgColor='1F3A5F'); RED = Font(color='A32D2D', bold=True)
GRN = Font(color='1E6B45'); TOP = Border(top=Side(style='thin', color='B9C2CE'))
COLS = [('学号',12),('姓名',10),('学管',8),('目标校',14),('目标专业',16),('专业全称',40),
        ('GPA 要求',10),('当前 GPA',10),('GPA 还差',10),
        ('EAP 要求',10),('当前 EAP',10),('EAP 还差',10),('EAP 已评权重',12),
        ('判定',16),('入学英语',30),('各科加权均分',70)]
for i,(t,w) in enumerate(COLS,1):
    c = ws.cell(1,i,t); c.font = Font(bold=True,color='FFFFFF'); c.fill = HDR
    c.alignment = Alignment(horizontal='center',vertical='center',wrap_text=True)
    ws.column_dimensions[get_column_letter(i)].width = w
ws.freeze_panes = 'C2'
for r in rows:
    ws.append([
        f"NFE-{r['nfe']:06d}" if r['nfe'] else '', r['name'], r['adv'] or '', r['tu'] or '(空)',
        (r['code'] or '') + ('  ※口述补充' if r['fixed'] else ''), r['degree'] or '',
        r['gpa_min'], r['gpa'], r['gpa_gap'],
        r['eap_req']/100, r['eap'], r['eap_gap'],
        None if r['eap_gw'] is None else r['eap_gw']/100,
        r['verdict'], r['eng'] or '(空)', r['subjects'],
    ])
    i = ws.max_row
    for c in (7,8,11,12): ws.cell(i,c).number_format = '0.0'
    ws.cell(i,9).number_format = '0.00'
    for c in (10,13): ws.cell(i,c).number_format = '0%'
    if r['gpa_gap'] is not None and r['gpa_gap']>0: ws.cell(i,9).font = RED; ws.cell(i,8).font = RED
    elif r['gpa'] is not None: ws.cell(i,8).font = GRN
    if r['eap_gap'] is not None and r['eap_gap']>0: ws.cell(i,12).font = RED; ws.cell(i,11).font = RED
    elif r['eap'] is not None: ws.cell(i,11).font = GRN
    if r['short']: ws.cell(i,14).font = RED
ws.auto_filter.ref = f"A1:{get_column_letter(len(COLS))}{ws.max_row}"

ws2 = wb.create_sheet('该上名单的')
for i,(t,w) in enumerate([('姓名',10),('学管',8),('EAP 档位',10),('目标专业',16),('缺口',12),
                          ('GPA 要求',10),('当前 GPA',10),('GPA 还差',10),
                          ('EAP 要求',10),('当前 EAP',10),('EAP 还差',10)],1):
    c = ws2.cell(1,i,t); c.font = Font(bold=True,color='FFFFFF'); c.fill = HDR
    c.alignment = Alignment(horizontal='center',wrap_text=True)
    ws2.column_dimensions[get_column_letter(i)].width = w
ws2.freeze_panes = 'A2'
for r in sorted(need, key=lambda x: (TIER_ORDER[x['eap_req']], -(x['gpa_gap'] or -99))):
    ws2.append([r['name'], r['adv'] or '', f"{r['eap_req']}%", r['code'] or '', '+'.join(r['short']),
                r['gpa_min'], r['gpa'], r['gpa_gap'], r['eap_req']/100, r['eap'], r['eap_gap']])
    i = ws2.max_row
    for c in (6,7,10,11): ws2.cell(i,c).number_format = '0.0'
    ws2.cell(i,8).number_format = '0.00'; ws2.cell(i,9).number_format = '0%'
    if r['eap_req'] == 50:
        for c in range(1, 12): ws2.cell(i,c).font = Font(color='854F0B')

out = (sys.argv[1] if len(sys.argv)>1 else '.').rstrip('/')
path = f'{out}/升学距离表_{date.today()}.xlsx'
wb.save(path); print('saved:', path)
