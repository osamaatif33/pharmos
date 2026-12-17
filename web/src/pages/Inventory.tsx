import React, { useEffect, useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { useI18n } from '../i18n';
import { Badge, Card, Empty, Field, Modal, Table, useApi, useMoneyFmt, useToast } from '../components/ui';
import { dateShort, daysUntil, productName } from '../format';

type Tab = 'alerts' | 'products' | 'batches' | 'movements' | 'transfers';

export function Inventory() {
  const { t, lang } = useI18n();
  const { can, me } = useAuth();
  const money = useMoneyFmt();
  const toast = useToast();
  const [tab, setTab] = useState<Tab>('alerts');
  const [search, setSearch] = useState('');
  const [showProduct, setShowProduct] = useState(false);
  const [receiveFor, setReceiveFor] = useState<any | null>(null);
  const [adjustFor, setAdjustFor] = useState<any | null>(null);
  const [writeOffFor, setWriteOffFor] = useState<any | null>(null);

  const alerts = useApi<any>('/inventory/alerts');
  const products = useApi<any>(`/catalog/products?search=${encodeURIComponent(search)}&pageSize=50`);
  const batches = useApi<any>('/inventory/batches?pageSize=100');
  const movements = useApi<any>('/inventory/movements?pageSize=100');
  const transfers = useApi<any>(tab === 'transfers' ? '/inventory/transfers' : null, [tab]);
  const branchList = useApi<any>(tab === 'transfers' ? '/branches' : null, [tab]);
  const branchName = (id: string) => (branchList.data?.items ?? []).find((b: any) => b.id === id)?.name ?? id.slice(-4);
  const [showTransfer, setShowTransfer] = useState(false);

  const refreshAll = () => { alerts.reload(); products.reload(); batches.reload(); movements.reload(); };

  return (
    <>
      <div className="row-between">
        <h1>{t('inv.title')}</h1>
        <div className="btn-row">
          {can('catalog.write') && <button className="btn-sm" onClick={() => setShowProduct(true)}>+ {t('inv.newProduct')}</button>}
          <button className="btn-sm" onClick={refreshAll}>{t('common.refresh')}</button>
        </div>
      </div>

      <div className="tabs">
        {(['alerts', 'products', 'batches', 'movements', 'transfers'] as Tab[]).map((k) => (
          <button key={k} className={`tab ${tab === k ? 'active' : ''}`} onClick={() => setTab(k)}>
            {t(k === 'alerts' ? 'inv.alerts' : k === 'products' ? 'inv.product' : k === 'batches' ? 'inv.batches' : k === 'movements' ? 'inv.movements' : 'inv.transfers')}
          </button>
        ))}
      </div>

      {tab === 'alerts' && (
        <div className="grid cols-2">
          <Card title={`${t('inv.lowStock')} (${alerts.data?.lowStock?.length ?? 0})`}>
            <Table rows={alerts.data?.lowStock ?? []} keyOf={(r: any) => r.id} empty={t('common.empty')} columns={[
              { key: 'nameEn', label: t('inv.product'), render: (r: any) => lang === 'ar' && r.nameAr ? r.nameAr : r.nameEn },
              { key: 'onHand', label: t('inv.onHand'), num: true },
              { key: 'minStockLevel', label: t('inv.minLevel'), num: true },
              { key: 'suggestedReorder', label: t('inv.reorder'), num: true },
            ]} />
          </Card>
          <Card title={`${t('inv.expired')} (${alerts.data?.expired?.length ?? 0})`}>
            <Table rows={alerts.data?.expired ?? []} keyOf={(r: any) => r.id} empty={t('common.empty')} columns={[
              { key: 'product', label: t('inv.product'), render: (r: any) => productName(r.product, lang) },
              { key: 'batchNo', label: t('inv.batchNo') },
              { key: 'expiryDate', label: t('inv.expiry'), render: (r: any) => dateShort(r.expiryDate, lang) },
              { key: 'qtyOnHand', label: t('inv.onHand'), num: true },
              { key: 'id', label: '', render: (r: any) => can('inventory.adjust') ? <button className="btn-sm" onClick={() => setWriteOffFor(r)}>{t('inv.writeOff')}</button> : null },
            ]} />
          </Card>
          {['30d', '60d', '90d'].map((bucket) => (
            <Card key={bucket} title={`${t('inv.expiring')} ${bucket} (${alerts.data?.nearExpiry?.[bucket]?.length ?? 0})`}>
              <Table rows={(alerts.data?.nearExpiry?.[bucket] ?? []).slice(0, 12)} keyOf={(r: any) => r.id} empty={t('common.empty')} columns={[
                { key: 'product', label: t('inv.product'), render: (r: any) => productName(r.product, lang) },
                { key: 'batchNo', label: t('inv.batchNo') },
                { key: 'expiryDate', label: t('inv.expiry'), render: (r: any) => dateShort(r.expiryDate, lang) },
                { key: 'qtyOnHand', label: t('inv.onHand'), num: true },
                { key: 'daysToExpiry', label: 'd', num: true },
              ]} />
            </Card>
          ))}
        </div>
      )}

      {tab === 'products' && (
        <Card>
          <input placeholder={t('common.search')} value={search} onChange={(e) => setSearch(e.target.value)} />
          <Table rows={products.data?.items ?? []} keyOf={(r: any) => r.id} empty={t('common.empty')} columns={[
            { key: 'nameEn', label: t('inv.product'), render: (r: any) => (
              <div>
                <div style={{ fontWeight: 600 }}>{lang === 'ar' && r.nameAr ? r.nameAr : r.nameEn}</div>
                <div className="small muted">{r.activeIngredient} · {r.sku} {r.isPrescription ? '· Rx' : ''} {r.isControlled ? '· C' : ''}</div>
              </div>
            ) },
            { key: 'stock', label: t('inv.onHand'), num: true, render: (r: any) => (
              <span style={{ color: r.stock <= r.minStockLevel ? 'var(--danger)' : undefined, fontWeight: 600 }}>{r.stock}</span>
            ) },
            { key: 'minStockLevel', label: t('inv.minLevel'), num: true },
            { key: 'priceMinor', label: t('common.price'), num: true, render: (r: any) => money(r.priceMinor) },
            { key: 'costMinor', label: 'Cost', num: true, render: (r: any) => money(r.costMinor) },
            { key: 'actions', label: '', render: (r: any) => (
              <div className="btn-row">
                {can('inventory.write') && <button className="btn-sm" onClick={() => setReceiveFor(r)}>{t('inv.receive')}</button>}
                {can('inventory.adjust') && <button className="btn-sm" onClick={() => setAdjustFor(r)}>{t('inv.adjust')}</button>}
              </div>
            ) },
          ]} />
        </Card>
      )}

      {tab === 'batches' && (
        <Card title={t('inv.batches')}>
          <Table rows={batches.data?.items ?? []} keyOf={(r: any) => r.id} empty={t('common.empty')} columns={[
            { key: 'product', label: t('inv.product'), render: (r: any) => productName(r.product, lang) },
            { key: 'batchNo', label: t('inv.batchNo') },
            { key: 'expiryDate', label: t('inv.expiry'), render: (r: any) => {
              const d = daysUntil(r.expiryDate);
              return <span style={{ color: d < 0 ? 'var(--danger)' : d < 60 ? 'var(--warn)' : undefined }}>{dateShort(r.expiryDate, lang)}</span>;
            } },
            { key: 'qtyOnHand', label: t('inv.onHand'), num: true },
            { key: 'costMinor', label: 'Cost', num: true, render: (r: any) => money(r.costMinor) },
            { key: 'value', label: t('inv.value'), num: true, render: (r: any) => money(r.qtyOnHand * r.costMinor) },
            { key: 'status', label: t('common.status'), render: (r: any) => r.expired ? <Badge kind="danger">{t('inv.expired')}</Badge> : r.daysToExpiry <= 60 ? <Badge kind="warn">{t('inv.expiring')}</Badge> : <Badge kind="ok">OK</Badge> },
          ]} />
        </Card>
      )}

      {tab === 'movements' && (
        <Card title={t('inv.movements')}>
          <Table rows={movements.data?.items ?? []} keyOf={(r: any) => r.id} empty={t('common.empty')} columns={[
            { key: 'createdAt', label: t('common.date'), render: (r: any) => dateShort(r.createdAt, lang) },
            { key: 'product', label: t('inv.product'), render: (r: any) => productName(r.product, lang) },
            { key: 'type', label: 'Type' },
            { key: 'qtyDelta', label: t('common.qty'), num: true, render: (r: any) => <span style={{ color: r.qtyDelta < 0 ? 'var(--danger)' : 'var(--ok)' }}>{r.qtyDelta}</span> },
            { key: 'balanceAfter', label: t('inv.onHand'), num: true },
            { key: 'reason', label: t('common.reason') },
          ]} />
        </Card>
      )}

      {tab === 'transfers' && (
        <Card title={t('inv.transfers')} actions={can('inventory.write') && me?.user.role === 'OWNER' ? <button className="btn-sm btn-primary" onClick={() => setShowTransfer(true)}>+ {t('inv.newTransfer')}</button> : null}>
          <Table rows={transfers.data?.items ?? []} keyOf={(r: any) => r.id} empty={t('common.empty')} columns={[
            { key: 'number', label: '#' },
            { key: 'createdAt', label: t('common.date'), render: (r: any) => dateShort(r.createdAt, lang) },
            { key: 'route', label: t('common.branch'), render: (r: any) => `${branchName(r.fromBranchId)} → ${branchName(r.toBranchId)}` },
            { key: 'items', label: t('rx.items'), render: (r: any) => r.items.map((i: any) => `${i.batchNo} ×${i.qty}`).join(', ') },
            { key: 'status', label: t('common.status'), render: (r: any) => <Badge kind="ok">{r.status}</Badge> },
          ]} />
        </Card>
      )}

      {showTransfer && <TransferModal onClose={() => setShowTransfer(false)} onSaved={() => { setShowTransfer(false); transfers.reload(); refreshAll(); }} />}
      {showProduct && <ProductModal onClose={() => setShowProduct(false)} onSaved={() => { setShowProduct(false); refreshAll(); }} />}
      {receiveFor && <ReceiveModal product={receiveFor} onClose={() => setReceiveFor(null)} onSaved={() => { setReceiveFor(null); refreshAll(); }} />}
      {adjustFor && <AdjustModal product={adjustFor} onClose={() => setAdjustFor(null)} onSaved={() => { setAdjustFor(null); refreshAll(); }} />}
      {writeOffFor && <WriteOffModal batch={writeOffFor} onClose={() => setWriteOffFor(null)} onSaved={() => { setWriteOffFor(null); refreshAll(); }} />}
    </>
  );
}

function ProductModal({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [form, setForm] = useState<any>({ sku: '', nameEn: '', nameAr: '', activeIngredient: '', drugClass: '', form: 'tablet', strength: '', price: '', cost: '', minStockLevel: 10, reorderQty: 20, isPrescription: false, isControlled: false, barcode: '' });
  const set = (k: string, v: any) => setForm((f: any) => ({ ...f, [k]: v }));
  async function save() {
    try {
      await api.post('/catalog/products', {
        ...form,
        priceMinor: Math.round(Number(form.price || 0) * 100),
        costMinor: Math.round(Number(form.cost || 0) * 100),
        minStockLevel: Number(form.minStockLevel || 0), reorderQty: Number(form.reorderQty || 0),
        barcode: form.barcode || null, nameAr: form.nameAr || null,
      });
      toast.push('OK', 'success'); onSaved();
    } catch (e: any) { toast.push(e.message, 'error'); }
  }
  return (
    <Modal title={t('inv.newProduct')} onClose={onClose} footer={<><button onClick={onClose}>{t('common.cancel')}</button><button className="btn-primary" onClick={save}>{t('common.save')}</button></>}>
      <div className="form-grid">
        <Field label={t('inv.sku')}><input value={form.sku} onChange={(e) => set('sku', e.target.value)} /></Field>
        <Field label={t('inv.barcode')}><input value={form.barcode} onChange={(e) => set('barcode', e.target.value)} /></Field>
        <Field label={t('inv.nameEn')}><input value={form.nameEn} onChange={(e) => set('nameEn', e.target.value)} /></Field>
        <Field label={t('inv.nameAr')}><input value={form.nameAr} onChange={(e) => set('nameAr', e.target.value)} /></Field>
        <Field label={t('inv.activeIngredient')}><input value={form.activeIngredient} onChange={(e) => set('activeIngredient', e.target.value)} /></Field>
        <Field label={t('inv.drugClass')}><input value={form.drugClass} onChange={(e) => set('drugClass', e.target.value)} /></Field>
        <Field label={t('inv.form')}><input value={form.form} onChange={(e) => set('form', e.target.value)} /></Field>
        <Field label={t('inv.strength')}><input value={form.strength} onChange={(e) => set('strength', e.target.value)} /></Field>
        <Field label={t('common.price')}><input value={form.price} onChange={(e) => set('price', e.target.value)} inputMode="decimal" /></Field>
        <Field label={t('inv.cost')}><input value={form.cost} onChange={(e) => set('cost', e.target.value)} inputMode="decimal" /></Field>
        <Field label={t('inv.minLevel')}><input value={form.minStockLevel} onChange={(e) => set('minStockLevel', e.target.value)} inputMode="numeric" /></Field>
        <Field label={t('inv.reorder')}><input value={form.reorderQty} onChange={(e) => set('reorderQty', e.target.value)} inputMode="numeric" /></Field>
      </div>
      <div className="btn-row">
        <label><input type="checkbox" checked={form.isPrescription} onChange={(e) => set('isPrescription', e.target.checked)} /> Rx only</label>
        <label><input type="checkbox" checked={form.isControlled} onChange={(e) => set('isControlled', e.target.checked)} /> Controlled</label>
      </div>
    </Modal>
  );
}

function ReceiveModal({ product, onClose, onSaved }: { product: any; onClose: () => void; onSaved: () => void }) {
  const { t, lang } = useI18n();
  const toast = useToast();
  const [form, setForm] = useState({ batchNo: '', expiryDate: '', qty: '', cost: (product.costMinor / 100).toString() });
  const set = (k: string, v: string) => setForm((f) => ({ ...f, [k]: v }));
  async function save() {
    try {
      await api.post('/inventory/receive', { productId: product.id, batchNo: form.batchNo, expiryDate: form.expiryDate, qty: Number(form.qty), costMinor: Math.round(Number(form.cost) * 100) });
      toast.push('OK', 'success'); onSaved();
    } catch (e: any) { toast.push(e.message, 'error'); }
  }
  return (
    <Modal title={`${t('inv.receive')} · ${productName(product, lang)}`} onClose={onClose} footer={<><button onClick={onClose}>{t('common.cancel')}</button><button className="btn-primary" onClick={save}>{t('common.save')}</button></>}>
      <div className="form-grid">
        <Field label={t('inv.batchNo')}><input value={form.batchNo} onChange={(e) => set('batchNo', e.target.value)} /></Field>
        <Field label={t('inv.expiry')}><input type="date" value={form.expiryDate} onChange={(e) => set('expiryDate', e.target.value)} /></Field>
        <Field label={t('common.qty')}><input value={form.qty} onChange={(e) => set('qty', e.target.value)} inputMode="numeric" /></Field>
        <Field label={t('inv.cost')}><input value={form.cost} onChange={(e) => set('cost', e.target.value)} inputMode="decimal" /></Field>
      </div>
    </Modal>
  );
}

function AdjustModal({ product, onClose, onSaved }: { product: any; onClose: () => void; onSaved: () => void }) {
  const { t, lang } = useI18n();
  const toast = useToast();
  const batches = useApi<any>(`/inventory/batches?productId=${product.id}`);
  const [batchId, setBatchId] = useState('');
  const [qtyDelta, setQtyDelta] = useState('');
  const [reason, setReason] = useState('COUNT_CORRECTION');
  const [note, setNote] = useState('');
  async function save() {
    try {
      await api.post('/inventory/adjust', { batchId, qtyDelta: Number(qtyDelta), reason, note });
      toast.push('OK', 'success'); onSaved();
    } catch (e: any) { toast.push(e.message, 'error'); }
  }
  return (
    <Modal title={`${t('inv.adjust')} · ${productName(product, lang)}`} onClose={onClose} footer={<><button onClick={onClose}>{t('common.cancel')}</button><button className="btn-primary" onClick={save}>{t('common.save')}</button></>}>
      <Field label={t('inv.batchNo')}>
        <select value={batchId} onChange={(e) => setBatchId(e.target.value)}>
          <option value="">—</option>
          {(batches.data?.items ?? []).map((b: any) => <option key={b.id} value={b.id}>{b.batchNo} · {b.expiryDate.slice(0, 10)} · {b.qtyOnHand}</option>)}
        </select>
      </Field>
      <div className="form-grid">
        <Field label="Δ qty"><input value={qtyDelta} onChange={(e) => setQtyDelta(e.target.value)} inputMode="numeric" /></Field>
        <Field label={t('common.reason')}>
          <select value={reason} onChange={(e) => setReason(e.target.value)}>
            {['COUNT_CORRECTION', 'DAMAGE', 'EXPIRY', 'THEFT', 'SUPPLIER_ERROR', 'OTHER'].map((r) => <option key={r} value={r}>{r}</option>)}
          </select>
        </Field>
      </div>
      <Field label={t('common.notes')}><input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
    </Modal>
  );
}

function WriteOffModal({ batch, onClose, onSaved }: { batch: any; onClose: () => void; onSaved: () => void }) {
  const { t, lang } = useI18n();
  const toast = useToast();
  const [qty, setQty] = useState(String(batch.qtyOnHand));
  const [reason, setReason] = useState('EXPIRED');
  async function save() {
    try {
      await api.post('/inventory/write-off', { batchId: batch.id, qty: Number(qty), reason });
      toast.push('OK', 'success'); onSaved();
    } catch (e: any) { toast.push(e.message, 'error'); }
  }
  return (
    <Modal title={`${t('inv.writeOff')} · ${batch.product ? productName(batch.product, lang) : batch.batchNo}`} onClose={onClose} footer={<><button onClick={onClose}>{t('common.cancel')}</button><button className="btn-danger" onClick={save}>{t('common.confirm')}</button></>}>
      <div className="form-grid">
        <Field label={t('common.qty')}><input value={qty} onChange={(e) => setQty(e.target.value)} inputMode="numeric" /></Field>
        <Field label={t('common.reason')}>
          <select value={reason} onChange={(e) => setReason(e.target.value)}>
            {['EXPIRED', 'DAMAGED', 'RECALLED', 'LOST', 'OTHER'].map((r) => <option key={r} value={r}>{r}</option>)}
          </select>
        </Field>
      </div>
    </Modal>
  );
}


function TransferModal({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { t, lang } = useI18n();
  const toast = useToast();
  const branches = useApi<any>('/branches');
  const batches = useApi<any>('/inventory/batches?pageSize=200');
  const [toBranchId, setToBranchId] = useState('');
  const [lines, setLines] = useState<any[]>([]);
  const [note, setNote] = useState('');
  const add = (b: any) => setLines((prev) => prev.find((l) => l.batchId === b.id) ? prev : [...prev, { batchId: b.id, label: `${productName(b.product, lang)} · ${b.batchNo} · ${b.expiryDate.slice(0, 10)}`, qty: 1, available: b.qtyOnHand }]);
  async function save() {
    try {
      await api.post('/inventory/transfers', { toBranchId, note, items: lines.map((l) => ({ batchId: l.batchId, qty: Number(l.qty) })) });
      toast.push('OK', 'success'); onSaved();
    } catch (e: any) { toast.push(e.message, 'error'); }
  }
  return (
    <Modal wide title={t('inv.newTransfer')} onClose={onClose} footer={<><button onClick={onClose}>{t('common.cancel')}</button><button className="btn-primary" onClick={save} disabled={!toBranchId || lines.length === 0}>{t('common.save')}</button></>}>
      <Field label={t('inv.toBranch')}>
        <select value={toBranchId} onChange={(e) => setToBranchId(e.target.value)}>
          <option value="">—</option>
          {(branches.data?.items ?? []).map((b: any) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select>
      </Field>
      <Field label={t('inv.batches')}>
        <select value="" onChange={(e) => { const b = (batches.data?.items ?? []).find((x: any) => x.id === e.target.value); if (b) add(b); }}>
          <option value="">—</option>
          {(batches.data?.items ?? []).filter((b: any) => !b.expired).map((b: any) => (
            <option key={b.id} value={b.id}>{productName(b.product, lang)} · {b.batchNo} · {b.qtyOnHand}</option>
          ))}
        </select>
      </Field>
      {lines.map((l, idx) => (
        <div key={l.batchId} className="row-between">
          <span className="small">{l.label}</span>
          <div className="btn-row">
            <input className="qty-input" value={l.qty} onChange={(e) => setLines((prev) => prev.map((x, i) => i === idx ? { ...x, qty: e.target.value } : x))} />
            <button className="btn-sm" onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}>✕</button>
          </div>
        </div>
      ))}
      <Field label={t('common.notes')}><input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
    </Modal>
  );
}
