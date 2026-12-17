import React from 'react';
import { useI18n } from '../i18n';
import { Badge, Card, Table, useApi } from '../components/ui';
import { dateTime, productName } from '../format';

export function Controlled() {
  const { t, lang } = useI18n();
  const balances = useApi<any>('/controlled/balances');
  const register = useApi<any>('/controlled/register?pageSize=100');

  return (
    <>
      <div className="row-between">
        <h1>{t('nav.controlled')}</h1>
        <div className="alert info" style={{ maxWidth: 520 }}>
          <span className="small">{t('controlled.note')}</span>
        </div>
      </div>
      <Card title={t('nav.controlled')}>
        <Table rows={balances.data?.items ?? []} keyOf={(r: any) => r.productId} empty={t('common.empty')} columns={[
          { key: 'nameEn', label: t('inv.product'), render: (r: any) => `${productName(r, lang)}${r.schedule ? ` · ${r.schedule}` : ''}` },
          { key: 'registerBalance', label: t('controlled.registerBalance'), num: true },
          { key: 'physicalStock', label: t('inv.onHand'), num: true },
          { key: 'diff', label: '', num: true, render: (r: any) => r.registerBalance === r.physicalStock ? <Badge kind="ok">OK</Badge> : <Badge kind="danger">Δ {r.registerBalance - r.physicalStock}</Badge> },
        ]} />
      </Card>
      <Card title={t('reports.controlled')}>
        <Table rows={register.data?.items ?? []} keyOf={(r: any) => r.id} empty={t('common.empty')} columns={[
          { key: 'createdAt', label: t('common.date'), render: (r: any) => dateTime(r.createdAt, lang) },
          { key: 'product', label: t('inv.product'), render: (r: any) => productName(r.product, lang) },
          { key: 'entryType', label: t('controlled.type') },
          { key: 'qtyIn', label: t('controlled.in'), num: true },
          { key: 'qtyOut', label: t('controlled.out'), num: true },
          { key: 'balanceAfter', label: t('controlled.balance'), num: true },
          { key: 'rxNumber', label: 'Rx' },
        ]} />
      </Card>
    </>
  );
}
