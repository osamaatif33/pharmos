import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../auth';
import { useI18n, LOCALE_META } from '../i18n';
import { Card, Field } from '../components/ui';

const DEMO = [
  { email: 'owner@pharmos.app', password: 'Owner#12345', role: 'roles.owner' },
  { email: 'pharmacist@pharmos.app', password: 'Pharma#12345', role: 'roles.pharmacist' },
  { email: 'cashier@pharmos.app', password: 'Cashier#12345', role: 'roles.cashier' },
  { email: 'inventory@pharmos.app', password: 'Stock#12345', role: 'roles.inventory_clerk' },
];

export function Login() {
  const { login } = useAuth();
  const { t, lang, setLang, locales } = useI18n();
  const nav = useNavigate();
  const [email, setEmail] = useState('owner@pharmos.app');
  const [password, setPassword] = useState('Owner#12345');
  const [totp, setTotp] = useState('');
  const [needTotp, setNeedTotp] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      await login(email.trim(), password, totp || undefined);
      nav('/');
    } catch (err: any) {
      if (err?.code === 'TOTP_REQUIRED') { setNeedTotp(true); setError(t('login.totp')); }
      else setError(err?.message ?? t('login.failed'));
    } finally { setBusy(false); }
  }

  return (
    <div className="login-wrap">
      <div className="login-card stack">
        <div className="row-between">
          <div className="brand" style={{ padding: 0 }}>
            <div className="brand-mark" style={{ background: 'var(--brand)', color: '#fff' }}>+</div>
            <div>
              <div style={{ fontWeight: 800 }}>{t('app.name')}</div>
              <div className="small muted">{t('login.subtitle')}</div>
            </div>
          </div>
          <select value={lang} onChange={(e) => setLang(e.target.value)} style={{ width: 'auto', minHeight: 38 }} aria-label={t('common.language')}>
            {locales.map((l) => <option key={l} value={l}>{LOCALE_META[l]?.label ?? l}</option>)}
          </select>
        </div>
        <Card title={t('login.title')}>
          <form className="stack" onSubmit={submit}>
            <Field label={t('login.email')}><input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" required /></Field>
            <Field label={t('login.password')}><input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required /></Field>
            {needTotp && <Field label={t('login.totp')}><input inputMode="numeric" value={totp} onChange={(e) => setTotp(e.target.value)} /></Field>}
            {error && <div className="alert danger">{error}</div>}
            <button className="btn-primary btn-block" disabled={busy}>{busy ? t('common.loading') : t('login.submit')}</button>
          </form>
          <div style={{ marginTop: '1rem' }}>
            <div className="small muted" style={{ marginBottom: '.35rem' }}>{t('login.demo')}</div>
            <div className="demo-list">
              {DEMO.map((d) => (
                <button key={d.email} className="btn-sm" style={{ justifyContent: 'flex-start' }} onClick={() => { setEmail(d.email); setPassword(d.password); }}>
                  {t(d.role)} · {d.email}
                </button>
              ))}
            </div>
          </div>
        </Card>
        <div className="small muted" style={{ textAlign: 'center' }}>{t('disclaimer.text')}</div>
      </div>
    </div>
  );
}
