import React, { useState } from 'react';
import { useI18n } from '../i18n';
import { Card, Table, useApi } from '../components/ui';
import { dateTime } from '../format';

export function Audit() {
  const { t, lang } = useI18n();
  const [action, setAction] = useState('');
  const data = useApi<any>(`/audit?pageSize=100${action ? `&action=${encodeURIComponent(action)}` : ''}`, [action]);
  return (
    <>
      <h1>{t('audit.title')}</h1>
      <Card actions={<input placeholder={t('audit.action')} value={action} onChange={(e) => setAction(e.target.value)} style={{ minWidth: 220 }} />}>
        <Table rows={data.data?.items ?? []} keyOf={(r: any) => r.id} empty={t('common.empty')} columns={[
          { key: 'createdAt', label: t('common.date'), render: (r: any) => dateTime(r.createdAt, lang) },
          { key: 'actorName', label: t('audit.actor'), render: (r: any) => `${r.actorName ?? '—'} (${r.actorRole ?? ''})` },
          { key: 'action', label: t('audit.action') },
          { key: 'entityType', label: t('audit.entity') },
          { key: 'entityId', label: 'ID', render: (r: any) => <span className="small muted">{(r.entityId ?? '').slice(0, 10)}</span> },
        ]} />
      </Card>
    </>
  );
}
