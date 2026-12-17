import React from 'react';
import { useI18n } from '../i18n';
import { useAuth } from '../auth';
import { Card, Stat, Table, useApi, useMoneyFmt, Badge, Empty } from '../components/ui';
import { dateTime, todayISO, daysAgoISO, productName } from '../format';

export function Dashboard() {
  const { t, lang } = useI18n();
  const { me } = useAuth();
  const money = useMoneyFmt();
  const today = useApi<any>(`/reports/sales-summary?from=${todayISO()}&to=${new Date(Date.now() + 86400000).toISOString().slice(0, 10)}`);
  const alerts = useApi<any>('/inventory/alerts');
  const top = useApi<any>(`/reports/top-movers?from=${daysAgoISO(30)}&limit=6`);
  const recent = useApi<any>('/sales?pageSize=6');
  const row = today.data?.rows?.[0];

  return (
    <>
      <h1>{t('dash.title')}</h1>
      <div className="grid cols-4">
        <Stat label={t('dash.salesToday')} value={row ? money(row.revenueMinor) : money(0)} hint={`${row?.orders ?? 0} ${t('dash.ordersToday')}`} />
        <Stat label={t('dash.avgBasket')} value={money(row && row.orders ? Math.round(row.revenueMinor / row.orders) : 0)} hint={t('common.tax') + ': ' + money(row?.taxMinor ?? 0)} />
        <Stat label={t('dash.lowStock')} value={alerts.data?.lowStock?.length ?? 0} hint={t('dash.expiring') + ': ' + (alerts.data?.nearExpiry?.['30d']?.length ?? 0)} />
        <Stat label={t('dash.expired')} value={alerts.data?.expired?.length ?? 0} hint={`${t('common.branch')}: ${me?.user.role}`} />
      </div>

      <div className="grid cols-2">
        <Card title={t('dash.topProducts')}>
          {top.data?.rows?.length ? (
            <Table rows={top.data.rows} keyOf={(r: any) => r.product} columns={[
              { key: 'product', label: t('inv.product') },
              { key: 'qty', label: t('common.qty'), num: true },
              { key: 'revenueMinor', label: t('common.total'), num: true, render: (r: any) => money(r.revenueMinor) },
            ]} />
          ) : <Empty text={t('common.empty')} />}
        </Card>
        <Card title={t('dash.recent')}>
          {recent.data?.items?.length ? (
            <Table rows={recent.data.items} keyOf={(r: any) => r.id} columns={[
              { key: 'number', label: '#' },
              { key: 'createdAt', label: t('common.date'), render: (r: any) => dateTime(r.createdAt, lang) },
              { key: 'totalMinor', label: t('common.total'), num: true, render: (r: any) => money(r.totalMinor) },
              { key: 'status', label: t('common.status'), render: (r: any) => <Badge kind={r.status === 'COMPLETED' ? 'ok' : 'danger'}>{r.status}</Badge> },
            ]} />
          ) : <Empty text={t('common.empty')} />}
        </Card>
      </div>

      <div className="grid cols-2">
        <Card title={t('inv.lowStock')}>
          {alerts.data?.lowStock?.length ? (
            <Table rows={alerts.data.lowStock.slice(0, 8)} keyOf={(r: any) => r.id} columns={[
              { key: 'nameEn', label: t('inv.product'), render: (r: any) => productName(r, lang) },
              { key: 'onHand', label: t('inv.onHand'), num: true },
              { key: 'minStockLevel', label: t('inv.minLevel'), num: true },
              { key: 'suggestedReorder', label: t('inv.reorder'), num: true },
            ]} />
          ) : <Empty text={t('common.empty')} />}
        </Card>
        <Card title={t('inv.expiring')}>
          {(alerts.data?.nearExpiry?.['30d'] ?? []).length ? (
            <Table rows={alerts.data.nearExpiry['30d'].slice(0, 8)} keyOf={(r: any) => r.id} columns={[
              { key: 'product', label: t('inv.product'), render: (r: any) => productName(r.product, lang) },
              { key: 'batchNo', label: t('inv.batchNo') },
              { key: 'expiryDate', label: t('inv.expiry'), render: (r: any) => `${r.expiryDate.slice(0, 10)} (${r.daysToExpiry}d)` },
              { key: 'qtyOnHand', label: t('inv.onHand'), num: true },
            ]} />
          ) : <Empty text={t('common.empty')} />}
        </Card>
      </div>
    </>
  );
}
