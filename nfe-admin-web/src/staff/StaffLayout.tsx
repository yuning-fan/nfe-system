import { NavLink, Outlet, useParams } from 'react-router-dom';
import { useAuthStore } from '../store/useAuthStore';
import { IconLogout } from '@tabler/icons-react';
import { STAFF_ROLES } from './staffConfig';
import { canAccessStaffView, homePathForRole } from '../lib/roleHome';
import { Navigate } from 'react-router-dom';

// 员工端工作台布局 —— 按 URL 角色（/staff/:role）渲染对应侧栏（静态壳）
export default function StaffLayout() {
  const { role = 'patrol' } = useParams();
  const cfg = STAFF_ROLES[role];
  const { profile, signOut } = useAuthStore();

  // 不存在的视角（如合并前的 /staff/tutor 旧链接）回落到本人的工作台，
  // 否则侧栏按兜底配置渲染、但子页路径仍带着旧 key，点进去全是占位页
  if (!cfg) return <Navigate to={homePathForRole(profile?.role)} replace />;

  // 越权拦截：视角取自 URL，必须与登录身份对得上，否则任何人手输 /staff/life 就进得去
  if (profile && !canAccessStaffView(profile.role, role)) {
    return <Navigate to={homePathForRole(profile.role)} replace />;
  }
  const userName = profile?.full_name || '教职工';
  const avatarChar = userName.charAt(0).toUpperCase();
  const base = `/staff/${role}`;

  return (
    <div className="app">
      <div className="sidebar">
        <div className="logo">
          <div className="logo-name">NFE 工作台</div>
          <div className="logo-role">{cfg.label}</div>
        </div>
        <div className="nav-scroll">
          {cfg.nav.map((n, i) => (
            <div key={n.to}>
              {/* 分组小标题：连续同组只在第一项前出现一次。
                  用 .nav-section 而不是内联样式——窄屏(≤820px)侧栏收成图标条时，
                  global.css 里那条 font-size:0 的规则要能把它一起收掉，否则「晚自习值班」
                  会在 64px 宽的图标条里折成三行 */}
              {n.group && n.group !== cfg.nav[i - 1]?.group && (
                <div className="nav-section">{n.group}</div>
              )}
              <NavLink to={n.to ? `${base}/${n.to}` : base} end={!n.to}
                className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
                {n.icon}{n.label}
              </NavLink>
            </div>
          ))}
        </div>
      </div>

      <div className="main">
        <div className="topbar">
          <div className="topbar-left">
            <h1>NFE 工作台</h1>
            <p>{cfg.label}</p>
          </div>
          <div className="topbar-right">
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end' }}>
                <span style={{ fontSize: '14px', fontWeight: 500 }}>{userName}</span>
                <span style={{ fontSize: '11px', color: 'var(--color-text-tertiary)' }}>{cfg.label}</span>
              </div>
              <div className="avatar-sm">{avatarChar}</div>
              <div className="icon-btn" onClick={signOut} title="退出登录" style={{ marginLeft: 4, color: 'var(--color-danger)' }}>
                <IconLogout stroke={1.5} />
              </div>
            </div>
          </div>
        </div>

        <div className="page active" style={{ display: 'block', overflowY: 'auto' }}>
          <Outlet />
        </div>
      </div>
    </div>
  );
}
