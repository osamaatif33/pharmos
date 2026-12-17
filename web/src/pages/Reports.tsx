import React, { useState } from 'react';
import { api, downloadFile } from '../api';
import { useI18n } from '../i18n';
import { Badge, Card, Table, useApi, useMoneyFmt, useToast } from '../components/ui';
import { daysAgoISO, dateShort, todayISO } from '../format';

const REPORTS = [
  { id: 'sales-summary', label: 'reports.sales', params: 'groupBy=day', cols: [
    { key: 'date', label: 'repcol.date' }, { key: 'orders', label: 'repcol.orders', num: true },
    { key: 'revenueMinor', label: 'repcol.revenue', num: true, money: true }, { key: 'taxMinor', label: 'repcol.tax', num: true, money: true },
    { key: 'costMinor', label: 'repcol.cost', num: true, money: true }, { key: 'profitMinor', label: 'repcol.profit', num: true, money: true }] },
  { id: 'top-movers', label: 'reports.top', params: 'limit=20', cols: [
    { key: 'product', label: 'repcol.product' }, { key: 'sku', label: 'repcol.sku' }, { key: 'qty', label: 'repcol.units', num: true },
    { key: 'revenueMinor', label: 'repcol.revenue', num: true, money: true }, { key: 'marginMinor', label: 'repcol.margin', num: true, money: true }] },
  { id: 'slow-movers', label: 'reports.slow', params: 'days=90&limit=20', cols: [
    { key: 'product', label: 'repcol.product' }, { key: 'sku', label: 'repcol.sku' }, { key: 'qtySold', label: 'repcol.sold', num: true }, { key: 'onHand', label: 'repcol.onHand', num: true }] },
  { id: 'stock-valuation', label: 'reports.valuation', params: '', cols: [
    { key: 'product', label: 'repcol.product' }, { key: 'batchNo', label: 'repcol.batchNo' }, { key: 'expiry', label: 'repcol.expiry' },
    { key: 'qty', label: 'repcol.qty', num: true }, { key: 'costValueMinor', label: 'repcol.costValue', num: true, money: true }, { key: 'retailValueMinor', label: 'repcol.retailValue', num: true, money: true }] },
  { id: 'expiry-loss', label: 'reports.expiry', params: '', cols: [
    { key: 'date', label: 'repcol.date' }, { key: 'product', label: 'repcol.product' }, { key: 'qty', label: 'repcol.qty', num: true }, { key: 'reason', label: 'repcol.reason' }, { key: 'lossMinor', label: 'repcol.loss', num: true, money: true }] },
  { id: 'cashiers', label: 'reports.cashiers', params: '', cols: [
    { key: 'cashier', label: 'repcol.cashier' }, { key: 'orders', label: 'repcol.orders', num: true }, { key: 'revenueMinor', label: 'repcol.revenue', num: true, money: true }, { key: 'avgBasketMinor', label: 'repcol.avgBasket', num: true, money: true }] },
  { id: 'tax', label: 'reports.tax', params: '', cols: [
    { key: 'rate', label: 'repcol.rate' }, { key: 'netMinor', label: 'repcol.net', num: true, money: true }, { key: 'taxMinor', label: 'repcol.tax', num: true, money: true }, { key: 'grossMinor', label: 'repcol.gross', num: true, money: true }] },
  { id: 'insurance-claims', label: 'reports.insurance', params: '', cols: [
    { key: 'provider', label: 'repcol.provider' }, { key: 'claims', label: 'repcol.claims', num: true }, { key: 'coveredMinor', label: 'repcol.covered', num: true, money: true }, { key: 'copayMinor', label: 'repcol.copay', num: true, money: true }] },
  { id: 'controlled-register', label: 'reports.controlled', params: '', cols: [
    { key: 'date', label: 'repcol.date' }, { key: 'product', label: 'repcol.product' }, { key: 'type', label: 'repcol.type' }, { key: 'in', label: 'repcol.in', num: true }, { key: 'out', label: 'repcol.out', num: true }, { key: 'balance', label: 'repcol.balance', num: true }, { key: 'rxNumber', label: 'repcol.rx' }] },
];

export function Reports() {
  const { t } = useI18n();
  const money = useMoneyFmt();
  const [active, setActive] = useState(REPORTS[0]);
  const [from, setFrom] = useState(daysAgoISO(30));
  const [to, setTo] = useState(todayISO());
  const query = `from=${from}&to=${to}${active.params ? '&' + active.params : ''}`;
  const data = useApi<any>(`/reports/${active.id}?${query}`, [active.id, from, to]);

  return (
    <>
      <h1>{t('reports.title')}</h1>
      <div className="tabs">
        {REPORTS.map((r) => <button key={r.id} className={`tab ${active.id === r.id ? 'active' : ''}`} onClick={() => setActive(r)}>{t(r.label)}</button>)}
      </div>
      <Card title={t(active.label)} actions={
        <div className="btn-row">
          <button className="btn-sm" onClick={() => downloadFile(`/reports/${active.id}?${query}&format=csv`, `${active.id}.csv`)}>CSV</button>
          <button className="btn-sm" onClick={() => downloadFile(`/reports/${active.id}?${query}&format=pdf`, `${active.id}.pdf`)}>PDF</button>
          <button className="btn-sm" onClick={() => window.print()}>{t('common.print')}</button>
        </div>
      }>
        <div className="form-grid" style={{ marginBottom: '.8rem' }}>
          <label className="field"><span>{t('common.from')}</span><input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
          <label className="field"><span>{t('common.to')}</span><input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        </div>
        {data.data?.totals && (
          <div className="grid cols-3" style={{ marginBottom: '.8rem' }}>
            <div className="small muted">{t('reports.totalsCost')}: <strong>{money(data.data.totals.costValueMinor)}</strong></div>
            <div className="small muted">{t('reports.totalsRetail')}: <strong>{money(data.data.totals.retailValueMinor)}</strong></div>
            <div className="small muted">{t('reports.totalsMargin')}: <strong>{money(data.data.totals.potentialMarginMinor)}</strong></div>
          </div>
        )}
        <Table rows={data.data?.rows ?? []} empty={t('common.empty')} columns={active.cols.map((c: any) => ({ ...c, label: t(c.label), render: c.money ? (r: any) => money(r[c.key]) : undefined }))} />
      </Card>
      {active.id === 'insurance-claims' && <ClaimsPanel />}
    </>
  );
}


function ClaimsPanel() {
  const { t, lang } = useI18n();
  const toast = useToast();
  const money = useMoneyFmt();
  const pending = useApi<any>('/insurance/pending');
  const claims = useApi<any>('/insurance/claims');
  async function submit(saleId: string) {
    try {
      await api.post('/insurance/claims', { saleId, submit: true });
      toast.push(t('ins.submitted'), 'success');
      pending.reload(); claims.reload();
    } catch (e: any) { toast.push(e.message, 'error'); }
  }
  async function setStatus(id: string, status: 'ACCEPTED' | 'REJECTED') {
    try { await api.patch(`/insurance/claims/${id}`, { status }); claims.reload(); } catch (e: any) { toast.push(e.message, 'error'); }
  }
  return (
    <>
      <Card title={t('ins.pendingTitle')}>
        <Table rows={pending.data?.items ?? []} keyOf={(r: any) => r.id} empty={t('ins.noPending')} columns={[
          { key: 'number', label: '#' },
          { key: 'createdAt', label: t('common.date'), render: (r: any) => dateShort(r.createdAt, lang) },
          { key: 'insuranceCoveredMinor', label: t('ins.covered'), num: true, render: (r: any) => money(r.insuranceCoveredMinor) },
          { key: 'patientCopayMinor', label: t('ins.copay'), num: true, render: (r: any) => money(r.patientCopayMinor) },
          { key: 'actions', label: '', render: (r: any) => <button className="btn-sm btn-primary" onClick={() => submit(r.id)}>{t('ins.submit')}</button> },
        ]} />
      </Card>
      <Card title={t('ins.claimsTitle')}>
        <Table rows={claims.data?.items ?? []} keyOf={(r: any) => r.id} empty={t('ins.noClaims')} columns={[
          { key: 'sale', label: '#', render: (r: any) => r.sale?.number },
          { key: 'providerName', label: t('ins.provider') },
          { key: 'amountMinor', label: t('ins.amount'), num: true, render: (r: any) => money(r.amountMinor) },
          { key: 'status', label: t('common.status'), render: (r: any) => <Badge kind={r.status === 'ACCEPTED' ? 'ok' : r.status === 'REJECTED' ? 'danger' : 'info'}>{t(`ins.st.${r.status}`)}</Badge> },
          { key: 'externalRef', label: t('ins.ref') },
          { key: 'actions', label: '', render: (r: any) => r.status === 'SUBMITTED' ? (
            <div className="btn-row">
              <button className="btn-sm" onClick={() => setStatus(r.id, 'ACCEPTED')}>{t('ins.accept')}</button>
              <button className="btn-sm" onClick={() => setStatus(r.id, 'REJECTED')}>{t('ins.reject')}</button>
            </div>
          ) : null },
        ]} />
      </Card>
    </>
  );
}
