import React, { useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { useI18n } from '../i18n';
import { Badge, Card, Empty, Field, Modal, Table, useApi, useToast } from '../components/ui';
import { dateShort, productName } from '../format';

const STATUS_KIND: Record<string, 'ok' | 'warn' | 'info' | 'danger' | 'muted'> = {
  DRAFT: 'muted', PENDING_VERIFICATION: 'warn', VERIFIED: 'ok', PARTIALLY_DISPENSED: 'info', DISPENSED: 'ok', CANCELLED: 'danger', EXPIRED: 'danger',
};

export function Prescriptions() {
  const { t, lang } = useI18n();
  const { can } = useAuth();
  const toast = useToast();
  const [status, setStatus] = useState('');
  const list = useApi<any>(`/prescriptions?pageSize=50${status ? `&status=${status}` : ''}`, [status]);
  const [creating, setCreating] = useState(false);
  const [detail, setDetail] = useState<any | null>(null);

  async function openDetail(id: string) {
    try { setDetail(await api.get(`/prescriptions/${id}`)); } catch (e: any) { toast.push(e.message, 'error'); }
  }
  async function verify(id: string) {
    try {
      await api.post(`/prescriptions/${id}/verify`, { note: 'Verified in PharmOS' });
      toast.push(t('rx.verified'), 'success');
      setDetail(null); list.reload();
    } catch (e: any) { toast.push(e.message, 'error'); }
  }

  return (
    <>
      <div className="row-between">
        <h1>{t('rx.title')}</h1>
        <div className="btn-row">
          <select value={status} onChange={(e) => setStatus(e.target.value)} style={{ width: 'auto' }}>
            <option value="">{t('common.all')}</option>
            {Object.keys(STATUS_KIND).map((s) => <option key={s} value={s}>{t(`rx.st.${s}`)}</option>)}
          </select>
          {can('prescription.create') && <button className="btn-primary btn-sm" onClick={() => setCreating(true)}>+ {t('rx.new')}</button>}
        </div>
      </div>

      <Card>
        <Table rows={list.data?.items ?? []} keyOf={(r: any) => r.id} empty={t('common.empty')} columns={[
          { key: 'rxNumber', label: t('rx.number') },
          { key: 'patient', label: t('rx.patient'), render: (r: any) => `${r.patient?.fullName ?? ''} (${r.patient?.code ?? ''})` },
          { key: 'items', label: t('rx.items'), render: (r: any) => r.items.map((i: any) => productName(i.product, lang)).join(', ') },
          { key: 'status', label: t('rx.status'), render: (r: any) => <Badge kind={STATUS_KIND[r.status] ?? 'muted'}>{t(`rx.st.${r.status}`)}</Badge> },
          { key: 'createdAt', label: t('common.date'), render: (r: any) => dateShort(r.createdAt, lang) },
          { key: 'actions', label: '', render: (r: any) => (
            <div className="btn-row">
              <button className="btn-sm" onClick={() => openDetail(r.id)}>{t('common.edit')}</button>
              {r.status === 'PENDING_VERIFICATION' && can('prescription.verify') && <button className="btn-sm btn-primary" onClick={() => verify(r.id)}>{t('rx.verify')}</button>}
            </div>
          ) },
        ]} />
      </Card>

      {creating && <NewRxModal onClose={() => setCreating(false)} onSaved={() => { setCreating(false); list.reload(); }} />}
      {detail && (
        <Modal title={`${t('rx.number')}: ${detail.rxNumber}`} onClose={() => setDetail(null)} footer={
          detail.status === 'PENDING_VERIFICATION' && can('prescription.verify')
            ? <button className="btn-primary" onClick={() => verify(detail.id)}>{t('rx.verify')}</button>
            : <button onClick={() => setDetail(null)}>{t('common.close')}</button>
        }>
          <div className="row-between">
            <div><strong>{detail.patient?.fullName}</strong><div className="small muted">{detail.patient?.code}</div></div>
            <Badge kind={STATUS_KIND[detail.status] ?? 'muted'}>{t(`rx.st.${detail.status}`)}</Badge>
          </div>
          {detail.patient?.allergies?.length > 0 && (
            <div className="alert warn">{t('patients.allergies')}: {detail.patient.allergies.map((a: any) => `${a.substance} (${a.severity})`).join(', ')}</div>
          )}
          <Table rows={detail.items} keyOf={(r: any) => r.id} columns={[
            { key: 'product', label: t('rx.items'), render: (r: any) => productName(r.product, lang) },
            { key: 'prescribedQty', label: t('common.qty'), num: true },
            { key: 'dispensedQty', label: t('rx.dispensed'), num: true },
            { key: 'doseInstructions', label: t('common.notes') },
          ]} />
          <div className="small muted">{t('rx.expires')}: {dateShort(detail.expiresAt, lang)} · {t('rx.refills')}: {detail.refillsAllowed}</div>
          <div className="stack">
            {detail.events?.map((e: any) => <div key={e.id} className="small muted">{dateShort(e.createdAt, lang)} · {t(`rx.st.${e.status}`)} · {e.note}</div>)}
          </div>
        </Modal>
      )}
    </>
  );
}

function NewRxModal({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { t, lang } = useI18n();
  const toast = useToast();
  const [patientQuery, setPatientQuery] = useState('');
  const [patients, setPatients] = useState<any[]>([]);
  const [patient, setPatient] = useState<any | null>(null);
  const [doctorName, setDoctorName] = useState('');
  const [refills, setRefills] = useState('0');
  const [productQuery, setProductQuery] = useState('');
  const [products, setProducts] = useState<any[]>([]);
  const [items, setItems] = useState<any[]>([]);

  React.useEffect(() => {
    if (patientQuery.length < 2) { setPatients([]); return; }
    const id = setTimeout(async () => { setPatients((await api.get(`/patients?search=${encodeURIComponent(patientQuery)}`)).items); }, 250);
    return () => clearTimeout(id);
  }, [patientQuery]);

  React.useEffect(() => {
    if (productQuery.length < 2) { setProducts([]); return; }
    const id = setTimeout(async () => { setProducts((await api.get(`/catalog/products?search=${encodeURIComponent(productQuery)}`)).items); }, 250);
    return () => clearTimeout(id);
  }, [productQuery]);

  async function save() {
    try {
      await api.post('/prescriptions', {
        patientId: patient.id,
        doctor: doctorName ? { name: doctorName } : undefined,
        refillsAllowed: Number(refills || 0),
        items: items.map((i) => ({ productId: i.productId, prescribedQty: i.qty, doseInstructions: i.dose })),
      });
      toast.push('OK', 'success'); onSaved();
    } catch (e: any) { toast.push(e.message, 'error'); }
  }

  return (
    <Modal title={t('rx.new')} onClose={onClose} footer={<><button onClick={onClose}>{t('common.cancel')}</button><button className="btn-primary" onClick={save} disabled={!patient || items.length === 0}>{t('common.save')}</button></>}>
      <Field label={t('rx.patient')}>
        {patient ? (
          <div className="row-between"><strong>{patient.fullName}</strong><button className="btn-sm" onClick={() => setPatient(null)}>✕</button></div>
        ) : (
          <>
            <input value={patientQuery} onChange={(e) => setPatientQuery(e.target.value)} placeholder={t('common.search')} />
            {patients.map((p) => <div key={p.id} className="result-row" onClick={() => { setPatient(p); setPatients([]); }}>{p.fullName} · {p.phone}</div>)}
          </>
        )}
      </Field>
      <Field label={t('rx.doctor')}><input value={doctorName} onChange={(e) => setDoctorName(e.target.value)} /></Field>
      <Field label={t('rx.refills')}><input value={refills} onChange={(e) => setRefills(e.target.value)} inputMode="numeric" /></Field>
      <Field label={t('rx.items')}>
        <input value={productQuery} onChange={(e) => setProductQuery(e.target.value)} placeholder={t('common.search')} />
      </Field>
      {products.map((p) => (
        <div key={p.id} className="result-row" onClick={() => { setItems((prev) => [...prev, { productId: p.id, name: p.nameEn, qty: 1, dose: '' }]); setProducts([]); setProductQuery(''); }}>
          {productName(p, lang)} · {p.strength}
        </div>
      ))}
      {items.map((it, idx) => (
        <div key={it.productId} className="row-between">
          <span>{it.name}</span>
          <div className="btn-row">
            <input className="qty-input" value={it.qty} onChange={(e) => setItems((prev) => prev.map((x, i) => i === idx ? { ...x, qty: Number(e.target.value) || 1 } : x))} />
            <input placeholder={t('common.notes')} value={it.dose} onChange={(e) => setItems((prev) => prev.map((x, i) => i === idx ? { ...x, dose: e.target.value } : x))} />
          </div>
        </div>
      ))}
    </Modal>
  );
}
