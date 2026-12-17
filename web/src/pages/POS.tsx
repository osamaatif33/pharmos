import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError } from '../api';
import { useAuth } from '../auth';
import { useI18n } from '../i18n';
import { Badge, Card, Empty, Field, Modal, useMoneyFmt, useToast } from '../components/ui';
import { CartLine, cartTotals } from '../money';
import { queueSale } from '../offline';
import { productName } from '../format';

interface Product { id: string; nameEn: string; nameAr: string | null; sku: string; barcode: string | null; priceMinor: number; taxRatePct: number | null; stock: number; isPrescription: boolean; isControlled: boolean; activeIngredient: string | null; form: string | null; strength: string | null; }
interface Warning { type: string; severity: string; code: string; message: string; productIds: string[]; }

const fmtDate = (d: Date) => d.toLocaleString();

export function POS() {
  const { t, lang } = useI18n();
  const { me, can } = useAuth();
  const money = useMoneyFmt();
  const toast = useToast();
  const cfg = me?.config ?? {};
  const taxInclusive = !!cfg.taxInclusive;
  const defaultTax = cfg.taxRatePct ?? 0;

  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Product[]>([]);
  const [searching, setSearching] = useState(false);
  const [cart, setCart] = useState<(CartLine & { nameAr?: string | null; isPrescription?: boolean; isControlled?: boolean })[]>([]);
  const [patient, setPatient] = useState<any | null>(null);
  const [patientQuery, setPatientQuery] = useState('');
  const [patientResults, setPatientResults] = useState<any[]>([]);
  const [cartDiscount, setCartDiscount] = useState(0);
  const [warnings, setWarnings] = useState<Warning[]>([]);
  const [blocking, setBlocking] = useState(false);
  const [payOpen, setPayOpen] = useState(false);
  const [method, setMethod] = useState<'CASH' | 'CARD' | 'WALLET' | 'INSURANCE'>('CASH');
  const [tendered, setTendered] = useState('');
  const [overrideReason, setOverrideReason] = useState('');
  const [receipt, setReceipt] = useState<any | null>(null);
  const [busy, setBusy] = useState(false);
  const [held, setHeld] = useState<any[]>([]);
  const [showHeld, setShowHeld] = useState(false);
  const [showReturns, setShowReturns] = useState(false);
  const [prescriptionId, setPrescriptionId] = useState('');
  const [rxOptions, setRxOptions] = useState<any[]>([]);
  const searchRef = useRef<HTMLInputElement>(null);

  const totals = useMemo(() => cartTotals(cart, taxInclusive, cartDiscount), [cart, taxInclusive, cartDiscount]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'F2') { e.preventDefault(); searchRef.current?.focus(); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (query.trim().length < 1) { setResults([]); return; }
    const id = setTimeout(async () => {
      setSearching(true);
      try {
        const res = await api.get(`/catalog/products?search=${encodeURIComponent(query.trim())}&pageSize=12`);
        setResults(res.items);
      } catch { setResults([]); } finally { setSearching(false); }
    }, 220);
    return () => clearTimeout(id);
  }, [query]);

  useEffect(() => {
    if (patientQuery.trim().length < 2) { setPatientResults([]); return; }
    const id = setTimeout(async () => {
      try { setPatientResults((await api.get(`/patients?search=${encodeURIComponent(patientQuery.trim())}`)).items); } catch { setPatientResults([]); }
    }, 250);
    return () => clearTimeout(id);
  }, [patientQuery]);

  // Live clinical check (never hidden behind an extra tap)
  useEffect(() => {
    if (!cart.length) { setWarnings([]); setBlocking(false); return; }
    const id = setTimeout(async () => {
      try {
        const res = await api.post('/sales/check', { items: cart.map((l) => ({ productId: l.productId, qty: l.qty })), patientId: patient?.id });
        setWarnings(res.warnings ?? []);
        setBlocking(!!res.blocking);
      } catch { /* ignore check errors, sale endpoint re-checks */ }
    }, 350);
    return () => clearTimeout(id);
  }, [cart, patient]);

  const addProduct = useCallback((p: Product) => {
    if (p.stock <= 0) { toast.push(`${productName(p, lang)} - ${t('pos.outOfStock')}`, 'error'); return; }
    setCart((prev) => {
      const found = prev.find((l) => l.productId === p.id);
      if (found) return prev.map((l) => l.productId === p.id ? { ...l, qty: Math.min(l.qty + 1, p.stock) } : l);
      return [...prev, {
        productId: p.id, name: p.nameEn, nameAr: p.nameAr, qty: 1, unitPriceMinor: p.priceMinor,
        discountMinor: 0, taxPct: p.taxRatePct ?? defaultTax, stock: p.stock,
        isPrescription: p.isPrescription, isControlled: p.isControlled,
      }];
    });
    setQuery('');
    setResults([]);
    searchRef.current?.focus();
  }, [defaultTax, t, toast]);

  async function onScan(e: React.KeyboardEvent) {
    if (e.key !== 'Enter' || !query.trim()) return;
    try {
      const product = await api.get<Product>(`/catalog/products/barcode/${encodeURIComponent(query.trim())}`);
      addProduct(product);
    } catch {
      if (results.length === 1) addProduct(results[0]);
    }
  }

  const hasRx = cart.some((l) => l.isPrescription);
  useEffect(() => {
    if (!hasRx) { setRxOptions([]); setPrescriptionId(''); return; }
    let alive = true;
    api.get('/prescriptions?status=VERIFIED&pageSize=50')
      .then((res: any) => { if (alive) setRxOptions(res.items ?? []); })
      .catch(() => { if (alive) setRxOptions([]); });
    return () => { alive = false; };
  }, [hasRx]);

  const setQty = (id: string, qty: number) => setCart((prev) => prev.map((l) => l.productId === id ? { ...l, qty: Math.max(1, qty) } : l));
  const removeLine = (id: string) => setCart((prev) => prev.filter((l) => l.productId !== id));

  async function holdCart() {
    if (!cart.length) return;
    try {
      await api.post('/sales/holds', { label: `${patient?.fullName ?? t('pos.walkIn')} · ${money(totals.total)}`, payload: { cart, patientId: patient?.id ?? null, cartDiscount } });
      setCart([]); setCartDiscount(0); setPatient(null);
      toast.push(t('pos.hold'), 'success');
    } catch (e: any) { toast.push(e.message, 'error'); }
  }

  async function openHeld() {
    try { setHeld((await api.get('/sales/holds/list')) as any); setShowHeld(true); } catch (e: any) { toast.push(e.message, 'error'); }
  }

  async function resumeHeld(h: any) {
    setCart(h.payload.cart ?? []);
    setCartDiscount(h.payload.cartDiscount ?? 0);
    setShowHeld(false);
    if (h.payload.patientId) {
      try { setPatient(await api.get(`/patients/${h.payload.patientId}`)); } catch { /* ignore */ }
    }
    await api.del(`/sales/holds/${h.id}`).catch(() => {});
  }

  async function completeSale() {
    setBusy(true);
    const payload = {
      items: cart.map((l) => ({ productId: l.productId, qty: l.qty, discountMinor: l.discountMinor })),
      patientId: patient?.id ?? null,
      prescriptionId: prescriptionId || null,
      cartDiscountMinor: cartDiscount,
      payments: [{ method, amountMinor: method === 'INSURANCE' ? 0 : Number(tendered || totals.total) }],
      overrides: blocking && overrideReason.trim().length > 2
        ? warnings.filter((w) => w.severity === 'MAJOR' || w.severity === 'CONTRAINDICATED' || w.type === 'ALLERGY')
            .map((w) => ({ warningType: w.type, warningCode: w.code, message: w.message, reason: overrideReason.trim() }))
        : [],
    };
    try {
      const res = await api.post('/sales', payload);
      setReceipt(res);
      setPayOpen(false);
      setCart([]); setCartDiscount(0); setPatient(null); setOverrideReason(''); setTendered(''); setWarnings([]); setPrescriptionId('');
      toast.push(`${res.sale.number} · ${money(res.sale.totalMinor)}`, 'success');
    } catch (e: any) {
      if (e instanceof ApiError && e.code === 'NETWORK') {
        await queueSale(payload, `${cart.length} ${t('pos.cart')} · ${money(totals.total)}`);
        toast.push(t('common.offline'), 'info');
        setPayOpen(false); setCart([]);
      } else if (e?.code === 'SAFETY_WARNING') {
        setWarnings(e.details?.warnings ?? warnings);
        setBlocking(true);
        toast.push(t('pos.safetyBlocked'), 'error');
      } else {
        toast.push(e.message ?? t('common.error'), 'error');
      }
    } finally { setBusy(false); }
  }

  const change = Math.max(0, Number(tendered || totals.total) - totals.total);

  return (
    <>
      <div className="row-between">
        <h1>{t('pos.title')}</h1>
        <div className="btn-row">
          <button className="btn-sm" onClick={openHeld}>{t('pos.held')} ({held.length})</button>
          <button className="btn-sm" onClick={holdCart} disabled={!cart.length}>{t('pos.hold')}</button>
          {can('pos.refund') && <button className="btn-sm" onClick={() => setShowReturns(true)}>{t('ret.title')}</button>}
        </div>
      </div>

      <div className="pos">
        <div className="stack">
          <Card>
            <input
              ref={searchRef}
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={onScan}
              placeholder={t('pos.searchPlaceholder')}
              aria-label={t('common.search')}
              style={{ fontSize: '1.05rem' }}
            />
            <div className="search-results">
              {searching && <div className="skeleton" style={{ height: 54 }} />}
              {!searching && results.map((p) => (
                <div key={p.id} className="result-row" onClick={() => addProduct(p)} role="button" tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && addProduct(p)}>
                  <div className="result-main">
                    <div className="result-name">{lang === 'ar' && p.nameAr ? p.nameAr : p.nameEn}</div>
                    <div className="result-sub">{p.activeIngredient} · {p.strength} · {p.sku}</div>
                  </div>
                  <div style={{ textAlign: 'end' }}>
                    <div style={{ fontWeight: 700 }}>{money(p.priceMinor)}</div>
                    <div className="small muted">{p.stock > 0 ? `${p.stock} ${t('inv.onHand')}` : t('pos.outOfStock')}</div>
                  </div>
                  {p.isPrescription && <Badge kind="info">Rx</Badge>}
                  {p.isControlled && <Badge kind="danger">C</Badge>}
                </div>
              ))}
              {!searching && query.length > 0 && results.length === 0 && <Empty text={t('common.empty')} />}
            </div>
          </Card>

          {warnings.length > 0 && (
            <div className={`alert ${blocking ? 'danger' : 'warn'}`} role="alert">
              <div>
                <strong>{blocking ? t('pos.safetyBlocked') : t('common.warnings')}</strong>
                <ul style={{ margin: '.4rem 0 0', paddingInlineStart: '1.1rem' }}>
                  {warnings.map((w) => <li key={w.code}><strong>{w.severity}</strong> · {w.message}</li>)}
                </ul>
              </div>
            </div>
          )}

          <Card title={t('pos.patient')}>
            {patient ? (
              <div className="row-between">
                <div>
                  <strong>{patient.fullName}</strong>
                  <div className="small muted">{patient.code} · {patient.phone ?? '—'} · {t('patients.loyalty')}: {patient.loyaltyPoints}</div>
                  {patient.allergies?.length > 0 && (
                    <div className="small" style={{ color: 'var(--danger)' }}>{t('patients.allergies')}: {patient.allergies.map((a: any) => a.substance).join(', ')}</div>
                  )}
                </div>
                <button className="btn-sm" onClick={() => setPatient(null)}>{t('common.close')}</button>
              </div>
            ) : (
              <>
                <input value={patientQuery} onChange={(e) => setPatientQuery(e.target.value)} placeholder={`${t('pos.walkIn')} · ${t('common.search')}`} />
                {patientResults.length > 0 && (
                  <div className="search-results" style={{ maxHeight: 180 }}>
                    {patientResults.map((p) => (
                      <div key={p.id} className="result-row" onClick={() => { setPatient(p); setPatientQuery(''); setPatientResults([]); }}>
                        <div className="result-main"><div className="result-name">{p.fullName}</div><div className="result-sub">{p.phone ?? ''}</div></div>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </Card>
        </div>

        <Card title={t('pos.cart')} actions={<span className="small muted">{cart.length} {t('pos.items')}</span>}>
          {cart.length === 0 ? <Empty text={t('pos.emptyCart')} /> : (
            <div className="stack">
              {cart.map((l) => (
                <div key={l.productId} className="cart-line">
                  <div>
                    <div style={{ fontWeight: 700 }}>{lang === 'ar' && l.nameAr ? l.nameAr : l.name}</div>
                    <div className="small muted">{money(l.unitPriceMinor)} · {t('common.tax')} {l.taxPct}%</div>
                  </div>
                  <div className="btn-row" style={{ alignItems: 'center' }}>
                    <button className="btn-sm" onClick={() => setQty(l.productId, l.qty - 1)} aria-label="minus">−</button>
                    <input className="qty-input" value={l.qty} onChange={(e) => setQty(l.productId, Number(e.target.value) || 1)} aria-label={t('common.qty')} />
                    <button className="btn-sm" onClick={() => setQty(l.productId, Math.min(l.qty + 1, l.stock))} aria-label="plus">+</button>
                  </div>
                  <div style={{ textAlign: 'end' }}>
                    <div style={{ fontWeight: 700 }}>{money(totals.results[cart.indexOf(l)]?.total ?? 0)}</div>
                    <button className="btn-ghost btn-sm" onClick={() => removeLine(l.productId)} aria-label="remove">✕</button>
                  </div>
                </div>
              ))}

              {hasRx && (
                <Field label={t('pos.prescription')}>
                  <select value={prescriptionId} onChange={(e) => setPrescriptionId(e.target.value)}>
                    <option value="">{t('pos.pickPrescription')}</option>
                    {rxOptions.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.rxNumber} · {r.patient?.fullName ?? ''} · {(r.items ?? []).map((i: any) => productName(i.product, lang)).join(', ')}
                      </option>
                    ))}
                  </select>
                </Field>
              )}

              <div className="form-grid">
                <Field label={t('common.discount')}>
                  <input inputMode="numeric" value={(cartDiscount / 100).toString()} onChange={(e) => setCartDiscount(Math.round(Number(e.target.value || 0) * 100))} />
                </Field>
              </div>

              <div className="totals">
                <div className="row"><span>{t('common.subtotal')}</span><span>{money(totals.subtotal)}</span></div>
                <div className="row"><span>{t('common.discount')}</span><span>−{money(totals.discount)}</span></div>
                <div className="row"><span>{t('common.tax')} ({(cfg.taxLabel ?? 'VAT')})</span><span>{money(totals.tax)}</span></div>
                <div className="row grand"><span>{t('common.total')}</span><span>{money(totals.total)}</span></div>
              </div>
              <button className="btn-primary btn-block" disabled={hasRx && !prescriptionId} onClick={() => { setTendered((totals.total / 100).toFixed(2)); setPayOpen(true); }}>
                {t('pos.checkout')} · {money(totals.total)}
              </button>
              {hasRx && !prescriptionId && <div className="small" style={{ color: 'var(--danger)' }}>{t('pos.rxNeeded')}</div>}
            </div>
          )}
        </Card>
      </div>

      {payOpen && (
        <Modal
          title={t('pos.checkout')}
          onClose={() => setPayOpen(false)}
          footer={<>
            <button onClick={() => setPayOpen(false)}>{t('common.cancel')}</button>
            <button className="btn-primary" onClick={completeSale} disabled={busy || (Number(tendered || totals.total) < totals.total && method !== 'INSURANCE') || (blocking && overrideReason.trim().length < 3)}>
              {busy ? t('common.saving') : `${t('pos.completeSale')} · ${money(totals.total)}`}
            </button>
          </>}
        >
          <div className="totals">
            <div className="row grand"><span>{t('common.total')}</span><span>{money(totals.total)}</span></div>
          </div>
          <div className="pay-row">
            {(['CASH', 'CARD', 'WALLET', 'INSURANCE'] as const).map((m) => (
              <button key={m} className={method === m ? 'btn-primary' : ''} onClick={() => setMethod(m)}>
                {t(`pos.${m.toLowerCase()}`)}
              </button>
            ))}
          </div>
          {method !== 'INSURANCE' && (
            <Field label={t('pos.paid')}>
              <input inputMode="decimal" value={tendered} onChange={(e) => setTendered(e.target.value)} />
            </Field>
          )}
          {method !== 'INSURANCE' && <div className="row-between"><span className="muted">{t('pos.change')}</span><strong>{money(change)}</strong></div>}
          {blocking && (
            <div className="alert danger">
              <div className="stack">
                <strong>{t('pos.safetyBlocked')}</strong>
                <Field label={t('pos.overrideReason')}>
                  <textarea value={overrideReason} onChange={(e) => setOverrideReason(e.target.value)} />
                </Field>
                <span className="small">{can('prescription.verify') ? '' : 'A pharmacist must approve this override.'}</span>
              </div>
            </div>
          )}
        </Modal>
      )}

      {receipt && (
        <Modal title={t('pos.receipt')} onClose={() => setReceipt(null)} footer={
          <>
            <button onClick={() => window.print()}>{t('common.print')}</button>
            <button className="btn-primary" onClick={() => setReceipt(null)}>{t('pos.newSale')}</button>
          </>
        }>
          <div className="receipt" id="receipt">
            {receipt.receipt.pharmacy}
            {'\n'}{receipt.receipt.header}
            {'\n'}{'—'.repeat(34)}
            {'\n'}{receipt.sale.number}   {fmtDate(new Date(receipt.sale.createdAt))}
            {'\n'}{receipt.receipt.cashier}
            {'\n'}{'—'.repeat(34)}
            {receipt.sale.items.map((i: any) => `\n${i.nameSnapshot}\n  ${i.qty} x ${money(i.unitPriceMinor)} = ${money(i.lineTotalMinor)}`).join('')}
            {'\n'}{'—'.repeat(34)}
            {`\n${t('common.subtotal')}: ${money(receipt.sale.subtotalMinor)}`}
            {`\n${t('common.discount')}: ${money(receipt.sale.discountMinor)}`}
            {`\n${receipt.receipt.taxLabel}: ${money(receipt.sale.taxMinor)}`}
            {`\n${t('common.total')}: ${money(receipt.sale.totalMinor)}`}
            {`\n${t('pos.change')}: ${money(receipt.changeMinor)}`}
            {'\n'}{'—'.repeat(34)}
            {'\n'}{receipt.receipt.footer}
          </div>
        </Modal>
      )}

      {showReturns && <ReturnsModal onClose={() => setShowReturns(false)} />}

      {showHeld && (
        <Modal title={t('pos.held')} onClose={() => setShowHeld(false)}>
          {held.length === 0 ? <Empty text={t('common.empty')} /> : held.map((h) => (
            <div key={h.id} className="row-between" style={{ padding: '.5rem 0', borderBottom: '1px solid var(--line)' }}>
              <div><strong>{h.label}</strong><div className="small muted">{fmtDate(new Date(h.createdAt))}</div></div>
              <button className="btn-sm" onClick={() => resumeHeld(h)}>{t('pos.cart')}</button>
            </div>
          ))}
        </Modal>
      )}
    </>
  );
}

/** Returns against a recent sale: pick the sale, the quantities, the reason, then refund. */
function ReturnsModal({ onClose }: { onClose: () => void }) {
  const { t, lang } = useI18n();
  const money = useMoneyFmt();
  const toast = useToast();
  const [sales, setSales] = useState<any[]>([]);
  const [sale, setSale] = useState<any | null>(null);
  const [qtys, setQtys] = useState<Record<string, number>>({});
  const [reason, setReason] = useState('');
  const [method, setMethod] = useState<'CASH' | 'CARD' | 'WALLET'>('CASH');
  const [restock, setRestock] = useState(true);
  const [busy, setBusy] = useState(false);

  const loadSales = useCallback(async () => {
    try {
      const res = await api.get('/sales?pageSize=10');
      setSales(res.items ?? []);
    } catch (e: any) { toast.push(e.message ?? t('common.error'), 'error'); }
  }, [toast, t]);

  useEffect(() => { loadSales(); }, [loadSales]);

  async function openSale(s: any) {
    try {
      const detail = await api.get(`/sales/${s.id}`);
      setSale(detail);
      const init: Record<string, number> = {};
      for (const it of detail.items ?? []) init[it.id] = 0;
      setQtys(init);
    } catch (e: any) { toast.push(e.message ?? t('common.error'), 'error'); }
  }

  const refund = (sale?.items ?? []).reduce((sum: number, it: any) => {
    const q = qtys[it.id] ?? 0;
    return sum + (q > 0 ? Math.round(it.lineTotalMinor / it.qty) * q : 0);
  }, 0);

  async function submit() {
    const items = Object.entries(qtys).filter(([, q]) => q > 0).map(([saleItemId, qty]) => ({ saleItemId, qty }));
    if (!items.length || reason.trim().length < 3) return;
    setBusy(true);
    try {
      const res = await api.post(`/sales/${sale.id}/returns`, { items, reason: reason.trim(), refundMethod: method, restock });
      toast.push(`${t('ret.done')} · ${money(res.refundMinor)}`, 'success');
      setSale(null); setReason(''); setQtys({});
      await loadSales();
    } catch (e: any) {
      toast.push(e.message ?? t('common.error'), 'error');
    } finally { setBusy(false); }
  }

  return (
    <Modal
      wide
      title={sale ? `${t('ret.title')} · ${sale.number}` : t('ret.title')}
      onClose={onClose}
      footer={sale ? (
        <>
          <button onClick={() => { setSale(null); setQtys({}); setReason(''); }}>{t('common.cancel')}</button>
          <button className="btn-primary" onClick={submit} disabled={busy || refund <= 0 || reason.trim().length < 3}>
            {busy ? t('common.saving') : `${t('ret.submit')} · ${money(refund)}`}
          </button>
        </>
      ) : <button onClick={onClose}>{t('common.close')}</button>}
    >
      {!sale && (
        <div className="stack">
          <div className="small muted">{t('ret.recent')}</div>
          {sales.length === 0 && <Empty text={t('ret.none')} />}
          {sales.map((s) => (
            <div key={s.id} className="row-between" style={{ borderBottom: '1px solid var(--line, #e5e7eb)', padding: '.4rem 0' }}>
              <div>
                <strong>{s.number}</strong>
                <div className="small muted">{String(s.createdAt).slice(0, 10)} · {money(s.totalMinor)}</div>
              </div>
              <button className="btn-sm" onClick={() => openSale(s)} disabled={s.status === 'VOIDED'}>{t('ret.open')}</button>
            </div>
          ))}
        </div>
      )}
      {sale && (
        <div className="stack">
          {(sale.items ?? []).map((it: any) => {
            const remaining = it.qty - (it.returnedQty ?? 0);
            return (
              <div key={it.id} className="row-between">
                <div>
                  <strong>{it.nameSnapshot}</strong>
                  <div className="small muted">{t('ret.available')}: {remaining} · {money(it.lineTotalMinor)}</div>
                </div>
                <input
                  className="qty-input"
                  inputMode="numeric"
                  value={qtys[it.id] ?? 0}
                  onChange={(e) => setQtys((prev) => ({ ...prev, [it.id]: Math.max(0, Math.min(remaining, Number(e.target.value) || 0)) }))}
                  aria-label={t('ret.qty')}
                />
              </div>
            );
          })}
          <Field label={t('ret.reason')}><input value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t('ret.reason')} /></Field>
          <Field label={t('ret.method')}>
            <select value={method} onChange={(e) => setMethod(e.target.value as any)}>
              <option value="CASH">{t('pos.cash')}</option>
              <option value="CARD">{t('pos.card')}</option>
              <option value="WALLET">{t('pos.wallet')}</option>
            </select>
          </Field>
          <label className="small" style={{ display: 'flex', gap: '.4rem', alignItems: 'center' }}>
            <input type="checkbox" checked={restock} onChange={(e) => setRestock(e.target.checked)} /> {t('ret.restock')}
          </label>
        </div>
      )}
    </Modal>
  );
}
