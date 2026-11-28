'use client';

import React, { useEffect, useState } from 'react';
import { api, RequestOptions } from '../../../lib/api';
import { useOperationalContext } from '../../../lib/auth-context';
import { Button, PageHeader } from '../../admin/ui';
import { CaptureFilters, CaptureTable } from './records';
import { CaptureState, GRID, shownDate, SURFACE, useCapture } from './shared';

const KINDS = ['summary', 'trends', 'quality', 'materials', 'counters', 'downtime'] as const;
type Kind = typeof KINDS[number];
type Params = NonNullable<RequestOptions['params']>;
type Summary = { total: number; pendingReview: number; coverage: { required: number; present: number; records: number };
  statuses: Array<{ status: string; count: number }> };
type Reports = { from: string; to: string; status: string; data: Summary | Array<Record<string, string | boolean | number | null>> };
const COLUMNS: Record<Exclude<Kind, 'summary'>, string[]> = {
  trends: ['date', 'machine', 'field', 'unit', 'count', 'minimum', 'maximum', 'average', 'abnormal'],
  quality: ['field', 'result', 'abnormal', 'count'],
  materials: ['itemCode', 'itemName', 'quantity', 'unit', 'baseQuantity', 'baseUnit', 'count'],
  counters: ['date', 'machine', 'counter', 'kind', 'unit', 'difference', 'exception', 'linked'],
  downtime: ['machine', 'reason', 'reasonCategory', 'startedAt', 'endedAt', 'durationMinutes', 'linked'],
};

function ReportWorkspace() {
  const { tr, locale, failure, auth, can } = useCapture();
  const { activeContext } = useOperationalContext();
  const [kind, setKind] = useState<Kind>('summary');
  const [filters, setFilters] = useState<Params>({});
  const [applied, setApplied] = useState<Params>({});
  const [data, setData] = useState<Reports>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const allowed = can('operational-report:read');

  useEffect(() => {
    if (!allowed) return;
    let stale = false;
    setBusy(true); setError(''); setData(undefined);
    api.get<Reports>('/production/operational-capture/reports', { params: { ...applied, kind } })
      .then(value => { if (!stale) setData(value); }).catch(e => { if (!stale) setError(failure(e)); })
      .finally(() => { if (!stale) setBusy(false); });
    return () => { stale = true; };
  }, [kind, applied, allowed]);

  function render(name: string, row: Record<string, string | boolean | number | null>) {
    if (name === 'field' || name === 'counter') return row[locale === 'ar' ? 'nameAr' : 'nameEn'] ?? row.code;
    if (name === 'reason') return row[locale === 'ar' ? 'reasonAr' : 'reasonEn'] ?? row.reasonCode;
    if (name === 'date' && typeof row.date === 'string') return shownDate(row.date);
    if (['result', 'kind', 'exception'].includes(name) && typeof row[name] === 'string') return tr(String(row[name]));
    if (typeof row[name] === 'boolean') return tr(String(row[name]));
    if (name === 'endedAt' && !row.endedAt) return tr('open');
    return row[name];
  }
  if (auth.loading) return <CaptureState busy />;
  if (!allowed) return <CaptureState denied />;
  const summary = data && !Array.isArray(data.data) ? data.data : undefined;
  const rows = data && Array.isArray(data.data) ? data.data : [];
  return <div className="space-y-4">
    <CaptureState busy={busy} error={error} />
    <form className={SURFACE + ' space-y-3'} onSubmit={event => { event.preventDefault(); setApplied({ ...filters }); }}>
      <CaptureFilters value={filters} change={setFilters} branch={activeContext?.branchName} reports />
      <Button type="submit" disabled={busy}>{tr('filter')}</Button>
    </form>
    <nav className="flex flex-wrap gap-2" aria-label={tr('reports')}>
      {KINDS.map(value => <Button key={value} variant={value === kind ? 'primary' : 'secondary'} onClick={() => setKind(value)}>{tr(value)}</Button>)}
    </nav>
    {data && <section className={SURFACE + ' space-y-3'}>
      <p className="text-sm text-gray-600"><bdi>{data.from} – {data.to}</bdi> · {tr(data.status === 'OFFICIAL' ? 'official' : data.status)}</p>
      {summary && <>
        <dl className={GRID}>
          <div><dt>{tr('total')}</dt><dd className="text-xl font-semibold">{summary.total}</dd></div>
          <div><dt>{tr('pendingReview')}</dt><dd className="text-xl font-semibold">{summary.pendingReview}</dd></div>
          <div><dt>{tr('coverage')}</dt><dd className="text-xl font-semibold">{summary.coverage.present} / {summary.coverage.required}</dd></div>
        </dl>
        <CaptureTable headers={['status', 'count'].map(tr)} rows={summary.statuses.map(value => [tr(value.status), value.count])} />
      </>}
      {kind !== 'summary' && <CaptureTable headers={COLUMNS[kind].map(tr)} rows={rows.map(row => COLUMNS[kind].map(name => render(name, row)))} />}
    </section>}
  </div>;
}

export function OperationalReports() {
  const { tr } = useCapture();
  const { contextVersion } = useOperationalContext();
  return <div><PageHeader title={tr('reports')} /><ReportWorkspace key={contextVersion} /></div>;
}
