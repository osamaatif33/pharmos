import React, { Suspense } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './auth';
import { Layout } from './components/Layout';
import { useI18n } from './i18n';
import { Login } from './pages/Login';
import { Dashboard } from './pages/Dashboard';
import { POS } from './pages/POS';
import { Inventory } from './pages/Inventory';
import { Prescriptions } from './pages/Prescriptions';
import { Patients } from './pages/Patients';
import { Purchasing } from './pages/Purchasing';
import { Reports } from './pages/Reports';
import { Controlled } from './pages/Controlled';
import { Settings } from './pages/Settings';
import { Audit } from './pages/Audit';

function Guard({ children, perm }: { children: React.ReactNode; perm?: string }) {
  const { me, loading, can } = useAuth();
  if (loading) return <div className="content"><div className="skeleton" style={{ height: 120 }} /></div>;
  if (!me) return <Navigate to="/login" replace />;
  if (perm && !can(perm)) return <div className="content"><div className="alert warn">You do not have access to this section.</div></div>;
  return <Layout>{children}</Layout>;
}

export function App() {
  const { me } = useAuth();
  const { t } = useI18n();
  return (
    <Suspense fallback={<div className="content">{t('common.loading')}</div>}>
      <Routes>
        <Route path="/login" element={me ? <Navigate to="/" replace /> : <Login />} />
        <Route path="/" element={<Guard><Dashboard /></Guard>} />
        <Route path="/pos" element={<Guard perm="pos.sell"><POS /></Guard>} />
        <Route path="/inventory" element={<Guard perm="inventory.read"><Inventory /></Guard>} />
        <Route path="/prescriptions" element={<Guard perm="prescription.read"><Prescriptions /></Guard>} />
        <Route path="/patients" element={<Guard perm="patient.read"><Patients /></Guard>} />
        <Route path="/purchasing" element={<Guard perm="purchasing.read"><Purchasing /></Guard>} />
        <Route path="/reports" element={<Guard perm="reports.read"><Reports /></Guard>} />
        <Route path="/controlled" element={<Guard perm="controlled.read"><Controlled /></Guard>} />
        <Route path="/settings" element={<Guard perm="settings.read"><Settings /></Guard>} />
        <Route path="/audit" element={<Guard perm="audit.read"><Audit /></Guard>} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      <footer className="no-print" style={{ padding: '.75rem 1.25rem', color: '#64748b', fontSize: '.78rem' }}>{t('disclaimer.text')}</footer>
    </Suspense>
  );
}
