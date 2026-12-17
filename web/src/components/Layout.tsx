import React, { useState } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth';
import { useI18n, LOCALE_META } from '../i18n';
import { useApi } from './ui';

const PATHS: Record<string, string> = {
  dashboard: 'M3 3h7v7H3zM14 3h7v5h-7zM14 12h7v9h-7zM3 14h7v7H3z',
  pos: 'M3 6h18l-2 9H6L4 4H2M9 20a1 1 0 100-2 1 1 0 000 2zM18 20a1 1 0 100-2 1 1 0 000 2z',
  inventory: 'M3 7l9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4M12 11v10',
  rx: 'M7 3h7l4 4v14H7zM14 3v4h4M9 12h6M9 16h4',
  patients: 'M12 11a4 4 0 100-8 4 4 0 000 8zM4 21c0-4 3.6-6 8-6s8 2 8 6',
  purchasing: 'M2 7h11v9H2zM13 11h4l4 3v2h-8zM6 20a1.5 1.5 0 100-3 1.5 1.5 0 000 3zM17 20a1.5 1.5 0 100-3 1.5 1.5 0 000 3z',
  reports: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
  controlled: 'M6 10V8a6 6 0 0112 0v2M4 10h16v11H4zM12 14v3',
  settings: 'M12 15a3 3 0 100-6 3 3 0 000 6zM19 12a7 7 0 00-.1-1l2-1.5-2-3.4-2.3 1a7 7 0 00-1.7-1L14.5 3h-4l-.4 2.1a7 7 0 00-1.7 1l-2.3-1-2 3.4L6 11a7 7 0 000 2l-2 1.5 2 3.4 2.3-1a7 7 0 001.7 1l.4 2.1h4l.4-2.1a7 7 0 001.7-1l2.3 1 2-3.4-2-1.5c.1-.3.1-.7.1-1z',
  audit: 'M5 3h11l3 3v15H5zM8 9h8M8 13h8M8 17h5',
};

const NAV = [
  { to: '/', key: 'nav.dashboard', icon: 'dashboard', perm: null },
  { to: '/pos', key: 'nav.pos', icon: 'pos', perm: 'pos.sell' },
  { to: '/inventory', key: 'nav.inventory', icon: 'inventory', perm: 'inventory.read' },
  { to: '/prescriptions', key: 'nav.prescriptions', icon: 'rx', perm: 'prescription.read' },
  { to: '/patients', key: 'nav.patients', icon: 'patients', perm: 'patient.read' },
  { to: '/purchasing', key: 'nav.purchasing', icon: 'purchasing', perm: 'purchasing.read' },
  { to: '/reports', key: 'nav.reports', icon: 'reports', perm: 'reports.read' },
  { to: '/controlled', key: 'nav.controlled', icon: 'controlled', perm: 'controlled.read' },
  { to: '/settings', key: 'nav.settings', icon: 'settings', perm: 'settings.read' },
  { to: '/audit', key: 'nav.audit', icon: 'audit', perm: 'audit.read' },
];

function Icon({ name }: { name: string }) {
  return (
    <svg className="nav-icon" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={PATHS[name] ?? PATHS.dashboard} />
    </svg>
  );
}


export function Layout({ children }: { children: React.ReactNode }) {
  const { me, logout, can } = useAuth();
  const { t, lang, setLang, locales } = useI18n();
  const [open, setOpen] = useState(false);
  const [online, setOnline] = useState(navigator.onLine);
  const nav = useNavigate();
  const pub = useApi<any>('/meta/public-config');

  React.useEffect(() => {
    const on = () => setOnline(true), off = () => setOnline(false);
    window.addEventListener('online', on); window.addEventListener('offline', off);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, []);

  return (
    <div className="shell">
      <aside className={`sidebar ${open ? 'open' : ''}`}>
        <div className="brand">
          <div className="brand-mark">+</div>
          <div>
            <div className="brand-text">{t('app.name')}</div>
            <div className="brand-sub">{me?.config?.pharmacyName ?? t('app.tagline')}</div>
          </div>
        </div>
        <nav onClick={() => setOpen(false)}>
          {NAV.filter((n) => !n.perm || can(n.perm)).map((n) => (
            <NavLink key={n.to} to={n.to} end={n.to === '/'} className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
              <Icon name={n.icon} />{t(n.key)}
            </NavLink>
          ))}
        </nav>
        <div style={{ marginTop: 'auto', padding: '.75rem .5rem', fontSize: '.8rem', opacity: .85 }}>
          {me?.user.fullName} · {me?.user.role}
        </div>
      </aside>
      <div className="main">
        {pub.data?.demo && (
          <div className="demo-bar">DEMO · بيانات وهمية للعرض فقط — مش للاستخدام الحقيقي في صيدلية · sample data, not for real pharmacy use</div>
        )}
        {!online && <div className="offline-bar">{t('common.offline')}</div>}
        <header className="topbar">
          <button className="menu-toggle btn-ghost" onClick={() => setOpen((v) => !v)} aria-label="menu">☰</button>
          <strong>{me?.config?.pharmacyName ?? 'PharmOS'}</strong>
          <div className="spacer" />
          <select value={lang} onChange={(e) => setLang(e.target.value)} aria-label={t('common.language')} style={{ width: 'auto', minHeight: 38 }}>
            {locales.map((l) => <option key={l} value={l}>{LOCALE_META[l]?.label ?? l}</option>)}
          </select>
          <button className="btn-sm" onClick={() => { logout(); nav('/login'); }}>{t('common.signOut')}</button>
        </header>
        <main className="content">{children}</main>
      </div>
    </div>
  );
}
