import React, { useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { useI18n } from '../i18n';
import { Badge, Card, Empty, Field, Modal, Table, useApi, useMoneyFmt, useToast } from '../components/ui';
import { dateShort, productName } from '../format';

export function Purchasing() {
  const { t, lang } = useI18n();
  const { can } = useAuth();
  const money = useMoneyFmt();
  const toast = useToast();
  const [tab, setTab] = useState<'reorder' | 'orders' | 'suppliers'>('reorder');
  const reorder = useApi<any>('/purchasing/reorder-suggestions');
  const orders = useApi<any>('/purchasing/purchase-orders?pageSize=50');
  const suppliers = useApi<any>('/purchasing/suppliers');
  const [receiving, setReceiving] = useState<any | null>(null);
  const [creating, setCreating] = useState(false);

  return (
    <>
      <div className="row-between">
        <h1>{t('purch.title')}</h1>
        <div className="btn-row">
          {can('purchasing.manage') && <button className="btn-primary btn-sm" onClick={() => setCreating(true)}>+ {t('purch.po')}</button>}
        </div>
      </div>
      <div className="tabs">
        {(['reorder', 'orders', 'suppliers'] as const).map((k) => (
          <button key={k} className={`tab ${tab === k ? 'active' : ''}`} onClick={() => setTab(k)}>
            {t(k === 'reorder' ? 'purch.reorder' : k === 'orders' ? 'purch.orders' : 'purch.suppliers')}
          </button>
        ))}
      </div>

      {tab === 'reorder' && (
        <Card title={t('purch.reorder')}>
          <Table rows={reorder.data?.items ?? []} keyOf={(r: any) => r.productId} empty={t('common.empty')} columns={[
            { key: 'nameEn', label: t('inv.product'), render: (r: any) => productName(r, lang) },
            { key: 'onHand', label: t('inv.onHand'), num: true },
            { key: 'minStockLevel', label: t('inv.minLevel'), num: true },
            { key: 'sold30d', label: '30d', num: true },
            { key: 'daysOfCover', label: t('purch.daysCover'), num: true },
            { key: 'suggestedQty', label: t('inv.reorder'), num: true },
            { key: 'supplierCostMinor', label: t('inv.value'), num: true, render: (r: any) => money(r.supplierCostMinor) },
          ]} />
        </Card>
      )}

      {tab === 'orders' && (
        <Card title={t('purch.orders')}>
          <Table rows={orders.data?.items ?? []} keyOf={(r: any) => r.id} empty={t('common.empty')} columns={[
            { key: 'number', label: t('purch.po') },
            { key: 'createdAt', label: t('common.date'), render: (r: any) => dateShort(r.createdAt, lang) },
            { key: 'items', label: t('rx.items'), render: (r: any) => r.items.map((i: any) => `${productName(i.product, lang)} ×${i.qty}`).join(', ') },
            { key: 'totalMinor', label: t('common.total'), num: true, render: (r: any) => money(r.totalMinor) },
            { key: 'status', label: t('common.status'), render: (r: any) => <Badge kind={r.status === 'RECEIVED' ? 'ok' : r.status === 'ORDERED' ? 'info' : 'muted'}>{r.status.replace(/_/g, ' ')}</Badge> },
            { key: 'actions', label: '', render: (r: any) => can('purchasing.manage') && r.status !== 'RECEIVED' ? <button className="btn-sm" onClick={() => setReceiving(r)}>{t('purch.receive')}</button> : null },
          ]} />
        </Card>
      )}

      {tab === 'suppliers' && (
        <Card title={t('purch.suppliers')}>
          <Table rows={suppliers.data?.items ?? []} keyOf={(r: any) => r.id} empty={t('common.empty')} columns={[
            { key: 'name', label: t('common.name') },
            { key: 'phone', label: t('common.phone') },
            { key: 'paymentTermsDays', label: 'Terms', num: true },
            { key: 'unitsReceived', label: 'Units', num: true },
            { key: 'balanceMinor', label: t('purch.balance'), num: true, render: (r: any) => <span style={{ color: r.balanceMinor > 0 ? 'var(--warn)' : undefined }}>{money(r.balanceMinor)}</span> },
          ]} />
        </Card>
      )}

      {receiving && <ReceiveGoodsModal po={receiving} onClose={() => setReceiving(null)} onSaved={() => { setReceiving(null); orders.reload(); reorder.reload(); suppliers.reload(); }} />}
      {creating && <NewPOModal suppliers={suppliers.data?.items ?? []} onClose={() => setCreating(false)} onSaved={() => { setCreating(false); orders.reload(); }} />}
    </>
  );
}

function ReceiveGoodsModal({ po, onClose, onSaved }: { po: any; onClose: () => void; onSaved: () => void }) {
  const { t, lang } = useI18n();
  const toast = useToast();
  const [invoiceNo, setInvoiceNo] = useState('');
  const [lines, setLines] = useState<any[]>(() => po.items.map((i: any) => ({
    purchaseOrderItemId: i.id, productId: i.productId, name: i.product?.nameEn, remaining: i.qty - i.receivedQty,
    qty: String(i.qty - i.receivedQty), unitCost: (i.unitCostMinor / 100).toString(),
    batchNo: `B-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}`, expiryDate: '',
  })));
  const set = (idx: number, k: string, v: string) => setLines((prev: any[]) => prev.map((l: any, i: number) => i === idx ? { ...l, [k]: v } : l));
  async function save() {
    try {
      await api.post(`/purchasing/purchase-orders/${po.id}/receive`, {
        invoiceNo: invoiceNo || undefined,
        items: lines.filter((l: any) => Number(l.qty) > 0).map((l: any) => ({
          purchaseOrderItemId: l.purchaseOrderItemId, batchNo: l.batchNo, expiryDate: l.expiryDate,
          qty: Number(l.qty), unitCostMinor: Math.round(Number(l.unitCost) * 100),
        })),
      });
      toast.push('OK', 'success'); onSaved();
    } catch (e: any) { toast.push(e.message, 'error'); }
  }
  return (
    <Modal wide title={`${t('purch.receive')} · ${po.number}`} onClose={onClose} footer={<><button onClick={onClose}>{t('common.cancel')}</button><button className="btn-primary" onClick={save}>{t('common.save')}</button></>}>
      <Field label={t('purch.invoice')}><input value={invoiceNo} onChange={(e) => setInvoiceNo(e.target.value)} /></Field>
      {lines.map((l: any, idx: number) => (
        <div key={l.purchaseOrderItemId} className="card" style={{ padding: '.75rem' }}>
          <strong>{l.name}</strong>
          <div className="form-grid">
            <Field label={t('common.qty')}><input value={l.qty} onChange={(e) => set(idx, 'qty', e.target.value)} inputMode="numeric" /></Field>
            <Field label={t('inv.cost')}><input value={l.unitCost} onChange={(e) => set(idx, 'unitCost', e.target.value)} inputMode="decimal" /></Field>
            <Field label={t('inv.batchNo')}><input value={l.batchNo} onChange={(e) => set(idx, 'batchNo', e.target.value)} /></Field>
            <Field label={t('inv.expiry')}><input type="date" value={l.expiryDate} onChange={(e) => set(idx, 'expiryDate', e.target.value)} /></Field>
          </div>
        </div>
      ))}
    </Modal>
  );
}

function NewPOModal({ suppliers, onClose, onSaved }: { suppliers: any[]; onClose: () => void; onSaved: () => void }) {
  const { t, lang } = useI18n();
  const toast = useToast();
  const [supplierId, setSupplierId] = useState(suppliers[0]?.id ?? '');
  const [productQuery, setProductQuery] = useState('');
  const [products, setProducts] = useState<any[]>([]);
  const [items, setItems] = useState<any[]>([]);
  React.useEffect(() => {
    if (productQuery.length < 2) { setProducts([]); return; }
    const id = setTimeout(async () => { setProducts((await api.get(`/catalog/products?search=${encodeURIComponent(productQuery)}`)).items); }, 250);
    return () => clearTimeout(id);
  }, [productQuery]);
  async function save() {
    try {
      await api.post('/purchasing/purchase-orders', {
        supplierId,
        items: items.map((i) => ({ productId: i.productId, qty: Number(i.qty), unitCostMinor: Math.round(Number(i.cost) * 100), taxPct: 14 })),
      });
      toast.push('OK', 'success'); onSaved();
    } catch (e: any) { toast.push(e.message, 'error'); }
  }
  return (
    <Modal title={t('purch.po')} onClose={onClose} footer={<><button onClick={onClose}>{t('common.cancel')}</button><button className="btn-primary" onClick={save} disabled={!supplierId || !items.length}>{t('common.save')}</button></>}>
      <Field label={t('purch.suppliers')}>
        <select value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
          {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </Field>
      <Field label={t('inv.product')}><input value={productQuery} onChange={(e) => setProductQuery(e.target.value)} placeholder={t('common.search')} /></Field>
      {products.map((p) => (
        <div key={p.id} className="result-row" onClick={() => { setItems((prev) => [...prev, { productId: p.id, name: p.nameEn, qty: 10, cost: (p.costMinor / 100).toString() }]); setProducts([]); setProductQuery(''); }}>{productName(p, lang)}</div>
      ))}
      {items.map((it, idx) => (
        <div key={it.productId} className="row-between">
          <span>{it.name}</span>
          <div className="btn-row">
            <input className="qty-input" value={it.qty} onChange={(e) => setItems((prev) => prev.map((x, i) => i === idx ? { ...x, qty: e.target.value } : x))} />
            <input style={{ width: 90 }} value={it.cost} onChange={(e) => setItems((prev) => prev.map((x, i) => i === idx ? { ...x, cost: e.target.value } : x))} />
          </div>
        </div>
      ))}
    </Modal>
  );
}
