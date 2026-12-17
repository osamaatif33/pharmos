import React, { useEffect, useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { useI18n } from '../i18n';
import { Badge, Card, Field, Table, useApi, useToast } from '../components/ui';
import { dateTime } from '../format';

export function Settings() {
  const { t } = useI18n();
  const { me, can, reload } = useAuth();
  const toast = useToast();
  const [cfg, setCfg] = useState<any>(me?.config ?? {});
  const [saving, setSaving] = useState(false);
  const profiles = useApi<any>('/settings/profiles');
  const users = useApi<any>(can('users.manage') ? '/users' : null);
  const branches = useApi<any>('/branches');

  useEffect(() => { if (me?.config) setCfg(me.config); }, [me?.config]);
  const set = (path: string, value: any) => setCfg((prev: any) => {
    const parts = path.split('.');
    const next = { ...prev };
    let cur = next;
    for (const p of parts.slice(0, -1)) cur = (cur[p] = { ...(cur[p] ?? {}) });
    cur[parts[parts.length - 1]] = value;
    return next;
  });

  async function save() {
    setSaving(true);
    try {
      await api.patch('/settings/config', {
        pharmacyName: cfg.pharmacyName, legalName: cfg.legalName, licenseNo: cfg.licenseNo,
        currency: cfg.currency, currencySymbol: cfg.currencySymbol, currencyExponent: Number(cfg.currencyExponent),
        taxRatePct: Number(cfg.taxRatePct), taxInclusive: !!cfg.taxInclusive, taxLabel: cfg.taxLabel,
        locale: cfg.locale, dateFormat: cfg.dateFormat, timezone: cfg.timezone,
        receipt: cfg.receipt, safety: cfg.safety, loyalty: cfg.loyalty, insurance: cfg.insurance,
      });
      localStorage.setItem('pharmos.cfg', JSON.stringify(cfg));
      await reload();
      toast.push(t('settings.saved'), 'success');
    } catch (e: any) { toast.push(e.message, 'error'); } finally { setSaving(false); }
  }

  async function applyProfile(code: string) {
    try {
      const res = await api.post('/settings/profiles/apply', { code });
      setCfg(res.config);
      localStorage.setItem('pharmos.cfg', JSON.stringify(res.config));
      await reload();
      toast.push(`${code} applied`, 'success');
    } catch (e: any) { toast.push(e.message, 'error'); }
  }

  return (
    <>
      <div className="row-between">
        <h1>{t('settings.title')}</h1>
        {can('settings.manage') && <button className="btn-primary" onClick={save} disabled={saving}>{saving ? t('common.saving') : t('settings.save')}</button>}
      </div>

      <div className="grid cols-2">
        <Card title={t('settings.profile')}>
          <div className="form-grid">
            <Field label={t('settings.profile')}><input value={cfg.pharmacyName ?? ''} onChange={(e) => set('pharmacyName', e.target.value)} /></Field>
            <Field label="Legal name"><input value={cfg.legalName ?? ''} onChange={(e) => set('legalName', e.target.value)} /></Field>
            <Field label="License no."><input value={cfg.licenseNo ?? ''} onChange={(e) => set('licenseNo', e.target.value)} /></Field>
            <Field label="Tax ID"><input value={cfg.receipt?.taxId ?? ''} onChange={(e) => set('receipt.taxId', e.target.value)} /></Field>
          </div>
        </Card>

        <Card title={t('settings.currency')}>
          <div className="form-grid">
            <Field label="Code"><input value={cfg.currency ?? ''} onChange={(e) => set('currency', e.target.value.toUpperCase())} /></Field>
            <Field label="Symbol"><input value={cfg.currencySymbol ?? ''} onChange={(e) => set('currencySymbol', e.target.value)} /></Field>
            <Field label="Minor units" hint="2 = piasters/cents, 0 = yen"><input value={cfg.currencyExponent ?? 2} onChange={(e) => set('currencyExponent', e.target.value)} inputMode="numeric" /></Field>
          </div>
        </Card>

        <Card title={t('settings.tax')}>
          <div className="form-grid">
            <Field label="Rate %"><input value={cfg.taxRatePct ?? 0} onChange={(e) => set('taxRatePct', e.target.value)} inputMode="decimal" /></Field>
            <Field label="Label"><input value={cfg.taxLabel ?? 'VAT'} onChange={(e) => set('taxLabel', e.target.value)} /></Field>
          </div>
          <label className="small" style={{ display: 'block', marginTop: '.5rem' }}>
            <input type="checkbox" checked={!!cfg.taxInclusive} onChange={(e) => set('taxInclusive', e.target.checked)} /> Prices include tax
          </label>
        </Card>

        <Card title={t('settings.locale')}>
          <div className="form-grid">
            <Field label={t('common.language')}><select value={cfg.locale ?? 'en'} onChange={(e) => set('locale', e.target.value)}><option value="ar">العربية</option><option value="en">English</option></select></Field>
            <Field label="Date format"><input value={cfg.dateFormat ?? 'yyyy-MM-dd'} onChange={(e) => set('dateFormat', e.target.value)} /></Field>
            <Field label="Timezone"><input value={cfg.timezone ?? 'UTC'} onChange={(e) => set('timezone', e.target.value)} /></Field>
          </div>
        </Card>
      </div>

      <Card title={t('settings.safety')}>
        <div className="btn-row">
          {[['enabled', 'Clinical checks'], ['blockOnWarnings', 'Block on major warnings'], ['requirePharmacistOverride', 'Pharmacist override only'], ['maxDoseCheck', 'Max dose check'], ['duplicateTherapyCheck', 'Duplicate therapy check']].map(([k, label]) => (
            <label key={k} className="small" style={{ display: 'flex', gap: '.35rem', alignItems: 'center' }}>
              <input type="checkbox" checked={!!cfg.safety?.[k]} onChange={(e) => set(`safety.${k}`, e.target.checked)} /> {label}
            </label>
          ))}
        </div>
        <p className="small muted" style={{ marginTop: '.6rem' }}>Clinical checks are decision support only. A licensed pharmacist must review all dispensing.</p>
      </Card>

      <SecurityCard />

      <Card title={t('settings.country')}>
        <Table rows={profiles.data?.items ?? []} keyOf={(r: any) => r.code} columns={[
          { key: 'name', label: 'Country' },
          { key: 'currency', label: 'Currency' },
          { key: 'taxRatePct', label: 'Tax %', num: true },
          { key: 'taxInclusive', label: 'Inclusive', render: (r: any) => r.taxInclusive ? 'yes' : '—' },
          { key: 'locale', label: 'Locale' },
          { key: 'code', label: '', render: (r: any) => can('settings.manage') ? <button className="btn-sm" onClick={() => applyProfile(r.code)}>{t('common.apply')}</button> : null },
        ]} />
        <p className="small muted" style={{ marginTop: '.6rem' }}>Profiles only pre-fill defaults. Nothing about any country's law is enforced in code: confirm licensing, retention and tax rules with your local regulator and accountant.</p>
      </Card>

      <div className="grid cols-2">
        <Card title={t('settings.users')}>
          <Table rows={users.data?.items ?? []} keyOf={(r: any) => r.id} empty={can('users.manage') ? '—' : 'Requires users.manage'} columns={[
            { key: 'fullName', label: t('common.name') },
            { key: 'role', label: t('common.role') },
            { key: 'email', label: t('common.email') },
            { key: 'lastLoginAt', label: 'Last login', render: (r: any) => r.lastLoginAt ? dateTime(r.lastLoginAt) : '—' },
          ]} />
        </Card>
        <Card title={t('settings.branches')}>
          <Table rows={branches.data?.items ?? []} keyOf={(r: any) => r.id} columns={[
            { key: 'code', label: t('common.code') },
            { key: 'name', label: t('common.name') },
            { key: 'timezone', label: 'TZ' },
            { key: 'isActive', label: t('common.status'), render: (r: any) => r.isActive ? <Badge kind="ok">active</Badge> : <Badge kind="muted">off</Badge> },
          ]} />
        </Card>
      </div>
    </>
  );
}


function SecurityCard() {
  const { me, reload } = useAuth();
  const { t } = useI18n();
  const toast = useToast();
  const [step, setStep] = useState<'idle' | 'setup' | 'enabled'>('idle');
  const [secret, setSecret] = useState('');
  const [code, setCode] = useState('');
  const [codes, setCodes] = useState<string[]>([]);
  const remaining = useApi<any>('/auth/2fa/recovery-codes');

  async function startSetup() {
    try {
      const res = await api.post('/auth/2fa/setup', {});
      setSecret(res.secret);
      setStep('setup');
    } catch (e: any) { toast.push(e.message, 'error'); }
  }
  async function enable() {
    try {
      const res = await api.post('/auth/2fa/enable', { code });
      setCodes(res.recoveryCodes ?? []);
      setStep('enabled');
      remaining.reload();
      await reload();
      toast.push('2FA enabled', 'success');
    } catch (e: any) { toast.push(e.message, 'error'); }
  }
  async function disable() {
    try {
      await api.post('/auth/2fa/disable', { code });
      setStep('idle'); setCode(''); setCodes([]);
      remaining.reload(); await reload();
      toast.push('2FA disabled', 'success');
    } catch (e: any) { toast.push(e.message, 'error'); }
  }
  async function regenerate() {
    try {
      const res = await api.post('/auth/2fa/recovery-codes', { code });
      setCodes(res.recoveryCodes ?? []);
      setStep('enabled');
      remaining.reload();
    } catch (e: any) { toast.push(e.message, 'error'); }
  }

  return (
    <Card title={t('settings.security')}>
      <div className="row-between">
        <div className="small muted">
          {me?.user.twoFactorEnabled ? `2FA: on · ${remaining.data?.remaining ?? 0} recovery codes left` : '2FA: off'}
        </div>
        <div className="btn-row">
          {!me?.user.twoFactorEnabled && <button className="btn-sm btn-primary" onClick={startSetup}>{t('settings.enable2fa')}</button>}
          {me?.user.twoFactorEnabled && (
            <>
              <input style={{ width: 130 }} placeholder="000000" value={code} onChange={(e) => setCode(e.target.value)} />
              <button className="btn-sm" onClick={regenerate}>{t('settings.newRecovery')}</button>
              <button className="btn-sm btn-danger" onClick={disable}>{t('settings.disable2fa')}</button>
            </>
          )}
        </div>
      </div>
      {step === 'setup' && (
        <div className="stack" style={{ marginTop: '.75rem' }}>
          <div className="small">Add this secret to your authenticator app, then enter the 6-digit code:</div>
          <code style={{ fontSize: '1rem', letterSpacing: '.08em' }}>{secret}</code>
          <div className="btn-row">
            <input style={{ width: 130 }} placeholder="000000" value={code} onChange={(e) => setCode(e.target.value)} />
            <button className="btn-primary btn-sm" onClick={enable}>{t('common.confirm')}</button>
          </div>
        </div>
      )}
      {codes.length > 0 && (
        <div className="alert warn" style={{ marginTop: '.75rem', display: 'block' }}>
          <strong>Recovery codes - save them now, they are shown once:</strong>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: '.35rem', marginTop: '.5rem', fontFamily: 'monospace' }}>
            {codes.map((c) => <span key={c}>{c}</span>)}
          </div>
        </div>
      )}
    </Card>
  );
}
