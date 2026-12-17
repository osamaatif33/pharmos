import React from 'react';
import { useI18n } from '../i18n';
import { Badge, Card, Table, useApi } from '../components/ui';
import { dateTime } from '../format';

export function Controlled() {
  const { t, lang } = useI18n();
  const balances = useApi<any>('/controlled/balances');
  const register = useApi<any>('/controlled/register?pageSize=100');

  return (
    <>
      <div className="row-between">
        <h1>{t('nav.controlled')}</h1>
        <div className="alert info" style={{ maxWidth: 520 }}>
          <span className="small">Append-only register. Entries are written by dispensing and receiving and can never be edited or deleted.</span>
        </div>
      </div>
      <Card title={t('nav.controlled')}>
        <Table rows={balances.data?.items ?? []} keyOf={(r: any) => r.productId} empty={t('common.empty')} columns={[
          { key: 'nameEn', label: t('inv.product'), render: (r: any) => `${r.nameEn}${r.schedule ? ` · ${r.schedule}` : ''}` },
          { key: 'registerBalance', label: 'Register', num: true },
          { key: 'physicalStock', label: t('inv.onHand'), num: true },
          { key: 'diff', label: '', num: true, render: (r: any) => r.registerBalance === r.physicalStock ? <Badge kind="ok">OK</Badge> : <Badge kind="danger">Δ {r.registerBalance - r.physicalStock}</Badge> },
        ]} />
      </Card>
      <Card title={t('reports.controlled')}>
        <Table rows={register.data?.items ?? []} keyOf={(r: any) => r.id} empty={t('common.empty')} columns={[
          { key: 'createdAt', label: t('common.date'), render: (r: any) => dateTime(r.createdAt, lang) },
          { key: 'product', label: t('inv.product'), render: (r: any) => r.product?.nameEn },
          { key: 'entryType', label: 'Type' },
          { key: 'qtyIn', label: 'In', num: true },
          { key: 'qtyOut', label: 'Out', num: true },
          { key: 'balanceAfter', label: 'Balance', num: true },
          { key: 'rxNumber', label: 'Rx' },
        ]} />
      </Card>
    </>
  );
}
