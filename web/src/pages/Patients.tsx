import React, { useState } from 'react';
import { api, downloadFile } from '../api';
import { useAuth } from '../auth';
import { useI18n } from '../i18n';
import { Badge, Card, Empty, Field, Modal, Table, useApi, useMoneyFmt, useToast } from '../components/ui';
import { dateShort, dateTime } from '../format';

export function Patients() {
  const { t, lang } = useI18n();
  const { can } = useAuth();
  const toast = useToast();
  const money = useMoneyFmt();
  const [search, setSearch] = useState('');
  const list = useApi<any>(`/patients?search=${encodeURIComponent(search)}&pageSize=50`);
  const [detail, setDetail] = useState<any | null>(null);
  const [creating, setCreating] = useState(false);

  async function open(id: string) {
    try { setDetail(await api.get(`/patients/${id}`)); } catch (e: any) { toast.push(e.message, 'error'); }
  }
  async function addAllergy() {
    const substance = prompt('Allergen');
    if (!substance) return;
    try {
      await api.post(`/patients/${detail.id}/allergies`, { substance, severity: 'MAJOR' });
      open(detail.id); list.reload();
    } catch (e: any) { toast.push(e.message, 'error'); }
  }
  async function erase(id: string) {
    if (!confirm(t('patients.erase') + '?')) return;
    try {
      await api.del(`/patients/${id}`);
      setDetail(null); list.reload(); toast.push('OK', 'success');
    } catch (e: any) { toast.push(e.message, 'error'); }
  }

  return (
    <>
      <div className="row-between">
        <h1>{t('patients.title')}</h1>
        <div className="btn-row">
          {can('patient.write') && <button className="btn-primary btn-sm" onClick={() => setCreating(true)}>+ {t('patients.new')}</button>}
        </div>
      </div>
      <Card>
        <input placeholder={t('common.search')} value={search} onChange={(e) => setSearch(e.target.value)} />
        <Table rows={list.data?.items ?? []} keyOf={(r: any) => r.id} empty={t('common.empty')} columns={[
          { key: 'code', label: t('common.code') },
          { key: 'fullName', label: t('common.name') },
          { key: 'phone', label: t('common.phone') },
          { key: 'allergies', label: t('patients.allergies'), render: (r: any) => r.allergies?.length ? <Badge kind="danger">{r.allergies.map((a: any) => a.substance).join(', ')}</Badge> : '—' },
          { key: 'loyaltyPoints', label: t('patients.loyalty'), num: true },
          { key: 'actions', label: '', render: (r: any) => <button className="btn-sm" onClick={() => open(r.id)}>{t('common.edit')}</button> },
        ]} />
      </Card>

      {creating && <NewPatientModal onClose={() => setCreating(false)} onSaved={() => { setCreating(false); list.reload(); }} />}
      {detail && (
        <Modal wide title={detail.fullName} onClose={() => setDetail(null)} footer={
          <>
            {can('patient.export') && <button onClick={() => downloadFile(`/patients/${detail.id}/export`, `patient-${detail.code}.json`)}>{t('patients.export')}</button>}
            {can('patient.delete') && <button className="btn-danger" onClick={() => erase(detail.id)}>{t('patients.erase')}</button>}
            <button onClick={() => setDetail(null)}>{t('common.close')}</button>
          </>
        }>
          <div className="grid cols-2">
            <div>
              <div className="small muted">{detail.code} · {detail.phone ?? '—'} · {detail.email ?? '—'}</div>
              <div className="small muted">{t('patients.loyalty')}: <strong>{detail.loyaltyPoints}</strong> · {t('patients.consent')}: {detail.consentDataProcessing ? '✔' : '✖'}</div>
            </div>
            <div className="btn-row" style={{ justifyContent: 'flex-end' }}>
              {can('patient.write') && <button className="btn-sm" onClick={addAllergy}>+ {t('patients.allergies')}</button>}
            </div>
          </div>
          <h3>{t('patients.allergies')}</h3>
          {detail.allergies?.length ? detail.allergies.map((a: any) => <div key={a.id} className="small">{a.substance} · {a.severity} · {a.reaction ?? ''}</div>) : <div className="small muted">—</div>}
          {detail.chronic && (<><h3>{t('patients.chronic')}</h3>{detail.chronic.length ? detail.chronic.map((c: any) => <div key={c.id} className="small">{c.nameText} · {c.dose} · {c.refillDueAt ? dateShort(c.refillDueAt, lang) : ''}</div>) : <div className="small muted">—</div>}</>)}
          <h3>{t('patients.history')}</h3>
          <Table rows={detail.sales ?? []} keyOf={(r: any) => r.id} empty={t('common.empty')} columns={[
            { key: 'number', label: '#' },
            { key: 'createdAt', label: t('common.date'), render: (r: any) => dateTime(r.createdAt, lang) },
            { key: 'totalMinor', label: t('common.total'), num: true, render: (r: any) => money(r.totalMinor) },
          ]} />
        </Modal>
      )}
    </>
  );
}

function NewPatientModal({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [form, setForm] = useState({ fullName: '', phone: '', email: '', address: '', consentDataProcessing: true });
  const set = (k: string, v: any) => setForm((f) => ({ ...f, [k]: v }));
  async function save() {
    try {
      await api.post('/patients', { ...form, email: form.email || null, phone: form.phone || null, address: form.address || null });
      toast.push('OK', 'success'); onSaved();
    } catch (e: any) { toast.push(e.message, 'error'); }
  }
  return (
    <Modal title={t('patients.new')} onClose={onClose} footer={<><button onClick={onClose}>{t('common.cancel')}</button><button className="btn-primary" onClick={save}>{t('common.save')}</button></>}>
      <div className="form-grid">
        <Field label={t('common.name')}><input value={form.fullName} onChange={(e) => set('fullName', e.target.value)} /></Field>
        <Field label={t('common.phone')}><input value={form.phone} onChange={(e) => set('phone', e.target.value)} /></Field>
        <Field label={t('common.email')}><input value={form.email} onChange={(e) => set('email', e.target.value)} /></Field>
        <Field label={t('patients.address')}><input value={form.address} onChange={(e) => set('address', e.target.value)} /></Field>
      </div>
      <label className="small"><input type="checkbox" checked={form.consentDataProcessing} onChange={(e) => set('consentDataProcessing', e.target.checked)} /> {t('patients.consent')}</label>
    </Modal>
  );
}
