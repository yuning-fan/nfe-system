// 员工端工作台配置（静态壳）—— 按 staff 原型 4 角色
import {
  IconLayoutDashboard, IconUsers, IconClipboardCheck, IconNotebook, IconAlertOctagon,
  IconDatabase, IconBed, IconSun, IconToolsKitchen2, IconPill, IconMessage2,
  IconAlertTriangle, IconCar, IconCalendar, IconClipboardList, IconBook, IconCertificate, IconReport, IconReportAnalytics,} from '@tabler/icons-react';
import type { ReactNode } from 'react';

export interface StaffNavItem {
  to: string;        // 相对角色根的子路径，'' = 工作台首页
  label: string;
  icon: ReactNode;
  desc?: string;     // 占位页说明
  group?: string;    // 侧栏分组小标题；连续同值只显示一次，不填则不分组
}

export interface StaffRoleConfig {
  label: string;     // 顶栏/侧栏角色标签
  nav: StaffNavItem[];
}

const I = (C: any) => <C stroke={1.5} />;

const HOME: StaffNavItem = { to: '', label: '我的工作台', icon: I(IconLayoutDashboard) };
const STUDENTS: StaffNavItem = { to: 'students', label: '我的学生', icon: I(IconUsers), desc: '名下学生列表（只读）：课表、出勤、成绩、补课安排' };
const LIBRARY: StaffNavItem = { to: 'library', label: '资料库', icon: I(IconDatabase), desc: '收集各科学习资料并上传，查看课件/练习/模考' };

// 巡查与辅导是同一批人（shikai、hanrui 既带晚自习值班也上课），所以合成一个工作台，
// 不再分「巡查视角」和「辅导视角」——分开的话他们要在两个工作台之间来回切，核销最容易漏。
// 视角 key 仍叫 patrol（URL 和 StaffSubPage 注册表都按它），tutor 角色也映射到这里，见 lib/roleHome.ts。
const TEACHING: StaffRoleConfig = {
  label: '巡查 / 辅导视角',
  nav: [
    HOME, STUDENTS,
    { to: 'schedule', label: '我的课表', icon: I(IconCalendar), group: '上课', desc: '我的晚自习与小课排班、1 对 1 课表，申请调课' },
    { to: 'records', label: '上课记录', icon: I(IconClipboardList), group: '上课', desc: '核销已上的课：填课程内容 + 作业安排；申请加课' },
    { to: 'rollcall', label: '晚自习点名', icon: I(IconClipboardCheck), group: '晚自习值班', desc: '18:00 应到名单，逐人标记 在场/缺席/请假 + 备注' },
    { to: 'grades', label: '成绩登记', icon: I(IconReportAnalytics), group: '晚自习值班', desc: '晚自习批量录分：按学生 / 按节点两种模式，缺考按 0 分计入总评' },
    { to: 'attendance-rate', label: '出勤率录入', icon: I(IconSun), group: '晚自习值班', desc: '每周一录入官方出勤率（核对 life 早上出勤）' },
    { to: 'follow-ups', label: '学习跟进', icon: I(IconNotebook), group: '学生跟进', desc: '作业核查 / 晚自习跟进 / 带背考察 / 个辅记录 / 重难点梳理' },
    { to: 'tutor-feedback', label: '其他老师的反馈', icon: I(IconMessage2), group: '学生跟进', desc: '其他辅导老师的课后反馈与作业安排（只读），据此督促学生' },
    { to: 'violations', label: '违规记录', icon: I(IconAlertOctagon), group: '学生跟进', desc: '违规登记 + 申请三步走警告信' },
    LIBRARY,
  ],
};

export const STAFF_ROLES: Record<string, StaffRoleConfig> = {
  // 只有这三个视角 key 是存在的；tutor 角色也落在 patrol 上（见 lib/roleHome.ts）。
  // 将来若要给「只上课不值班」的外部老师一份收窄的菜单，在这里加回 tutor 视角，
  // 并到 StaffSubPage 的注册表里补上 tutor/* 的键。
  patrol: TEACHING,
  life: {
    label: '生活管理视角',
    nav: [
      HOME,
      { to: 'students', label: '学生基本信息', icon: I(IconUsers), desc: '名下公寓学生：紧急联系人 / 健康与饮食（只读）' },
      { to: 'morning', label: '早上出勤', icon: I(IconSun), desc: '按上课时段确认 已出门/未出门/请假' },
      { to: 'dorm', label: '住宿管理', icon: I(IconBed), desc: '晚上查寝 / 外宿审批 / 卫生检查' },
      { to: 'meals', label: '餐食管理', icon: I(IconToolsKitchen2), desc: '排餐 / 接龙报餐 / 份数汇总 / 实物照片' },
      { to: 'transport', label: '接送排班', icon: I(IconCar), desc: '今日乘车名单与接送状态' },
      { to: 'meds', label: '药物管理', icon: I(IconPill), desc: '药物存档 / 今日待分发 / 分发记录' },
      { to: 'comms', label: '家校沟通', icon: I(IconMessage2), desc: '生活类沟通记录（名下公寓学生）' },
      { to: 'risk', label: '风险预警', icon: I(IconAlertTriangle), desc: '名下学生风险等级（只读）' },
      LIBRARY,
    ],
  },
  academic: {
    label: '学管视角',
    nav: [
      HOME, STUDENTS,
      { to: 'weekly', label: '周看板', icon: I(IconCalendar), desc: '本周名下学生的 DDL：考核截止 / 证件到期，逾期提醒' },
      { to: 'academic', label: '学业跟进', icon: I(IconBook), desc: '出勤核算、成绩录入、补课安排、学术节点看板' },
      { to: 'night-study', label: '晚自习排课', icon: I(IconCalendar), desc: '按周排晚自习课程与答疑，导出各老师工作安排 Word' },
      { to: 'courses', label: '课程管理', icon: I(IconBook), desc: '辅导课目录维护（1对1 / 班科），排课时从这里选课程' },
      { to: 'docs', label: '签证/保险/文件', icon: I(IconCertificate), desc: '学生文件上传与查看' },
      { to: 'comms', label: '家校沟通', icon: I(IconMessage2), desc: '学业类沟通记录' },
      { to: 'violations', label: '违规记录', icon: I(IconAlertOctagon), desc: '登记违规/严重违纪/学术不端（可上传证明），自动扣风险分' },
      { to: 'risk', label: '风险预警', icon: I(IconAlertTriangle), desc: '名下学生风险评分（只读）' },
      { to: 'school-warnings', label: '学校警告信', icon: I(IconAlertOctagon), desc: '登记学校警告信+上传，3封达劝退评估' },
      { to: 'warning-gen', label: '警告信生成', icon: I(IconReport), desc: '生成内部出勤警告信（提醒/正式），可编辑导出 Word' },
      { to: 'reports', label: '报告生成', icon: I(IconReport), desc: '生成双周报告、审核后推送家长' },
      LIBRARY,
    ],
  },
};
