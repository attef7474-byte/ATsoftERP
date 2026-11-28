'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { api, RequestOptions } from '../../../lib/api';
import { useOperationalContext } from '../../../lib/auth-context';
import { Button, PageHeader } from '../../admin/ui';
import { CaptureInput, CaptureReference, CaptureSelect, CaptureState, EnumSelect, GRID, Page, RecordDetail, RecordPager, RecordRow, saveDownload, shownDate,
  STATUSES, SURFACE, targetWeight, useCapture, Version } from './shared';

type Params = NonNullable<RequestOptions['params']>;
const FILTERS = [
  ['categoryId', 'categories', 'category'], ['departmentId', 'departments', 'department'], ['lineId', 'lines', 'line'],
  ['machineId', 'machines', 'machine'], ['shiftId', 'shifts', 'shift'], ['productId', 'products', 'product'],
  ['operatorId', 'people', 'operator'], ['recorderId', 'recorders', 'recorder'],
];

export function CaptureFilters({ value, change, versions = [], branch, reports = false }: {
  value: Params; change: (value: Params) => void; versions?: Version[]; branch?: string | null; reports?: boolean;
}) {
  const { tr, name } = useCapture();
  const set = (key: string, field: string) => change({ ...value, [key]: field || undefined });
  const templates = Array.from(new Map(versions.map(version => [version.template.id, version.template.code])));
  return <div className={GRID}>
    {branch && <CaptureInput label={tr('branch')} value={branch} readOnly />}
    <CaptureInput label={tr('dateFrom')} type="date" value={String(value.from ?? '')} onChange={event => set('from', event.target.value)} />
    <CaptureInput label={tr('dateTo')} type="date" value={String(value.to ?? '')} onChange={event => set('to', event.target.value)} />
    {!reports && <CaptureInput label={tr('productionDate')} type="date" value={String(value.productionDate ?? '')} onChange={event => set('productionDate', event.target.value)} />}
    {!reports && <CaptureInput label={tr('search')} value={String(value.search ?? '')} onChange={event => set('search', event.target.value)} />}
    <EnumSelect label={tr('status')} value={String(value.status ?? '')} options={STATUSES} change={status => set('status', status)} />
    {FILTERS.map(([key, kind, label]) => <CaptureReference key={key} kind={kind} label={tr(label)} value={String(value[key] ?? '')} change={next => set(key, next)} />)}
    {!!templates.length && <CaptureSelect label={tr('template')} value={String(value.templateId ?? '')} placeholder={tr('select')}
      options={templates.map(([id, code]) => ({ value: id, label: code }))}
      onChange={event => change({ ...value, templateId: event.target.value || undefined, versionId: undefined })} />}
    {!!versions.length && <CaptureSelect label={tr('version')} value={String(value.versionId ?? '')} placeholder={tr('select')}
      options={versions.filter(version => !value.templateId || version.template.id === value.templateId)
        .map(version => ({ value: version.id, label: name(version) + ' · ' + version.version }))}
      onChange={event => set('versionId', event.target.value)} />}
  </div>;
}

export function CaptureTable({ headers, rows }: { headers: string[]; rows: React.ReactNode[][] }) {
  const { tr } = useCapture();
  if (!rows.length) return <p className="p-3 text-sm text-gray-500">{tr('noData')}</p>;
  return <div className="overflow-x-auto"><table className="w-full text-start text-sm">
    <thead className="border-b"><tr>{headers.map((label, at) => <th key={at} className="p-2 text-start">{label}</th>)}</tr></thead>
    <tbody>{rows.map((row, index) => <tr key={index} className="border-b last:border-0">{row.map((column, col) =>
      <td key={col} className="p-2 align-top">{column ?? '—'}</td>)}</tr>)}</tbody>
  </table></div>;
}

const PRINT_STYLES = [
  '@page { size: A4; margin: 12mm; }',
  'body:has(.opcap-print-content) { margin: 0 !important; }',
  'body:has(.opcap-print-content) *:not(.opcap-print-content):not(.opcap-print-content *):not(:has(.opcap-print-content)) { display: none !important; }',
  'body:has(.opcap-print-content) :has(.opcap-print-content) {',
  '  display: block !important; position: static !important; width: auto !important; min-width: 0 !important;',
  '  height: auto !important; min-height: 0 !important; max-height: none !important; overflow: visible !important;',
  '  margin: 0 !important; padding: 0 !important; border: 0 !important; transform: none !important;',
  '}',
  '.opcap-print-content { width: 100%; color: black; background: white; font-size: 9pt; }',
  '.opcap-print-content section { padding: 3mm; border: 1px solid #d1d5db; }',
  '.opcap-print-content section:has(tbody > tr:only-child) { break-inside: avoid; }',
  '.opcap-print-content dl { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 2mm; }',
  '.opcap-print-content .overflow-x-auto { overflow: visible !important; }',
  '.opcap-print-content table { width: 100%; table-layout: fixed; font-size: 8pt; }',
  '.opcap-print-content th, .opcap-print-content td { white-space: normal !important; overflow-wrap: anywhere; padding: 1.4mm; }',
  '.opcap-print-content thead { display: table-header-group; }',
  '.opcap-print-content tr { break-inside: avoid; }',
  '.opcap-print-content h2 { break-after: avoid; }',
].join('\n');

function RecordBody({ row, printable }: { row: RecordDetail; printable: boolean }) {
  const { tr, name, locale, productType } = useCapture();
  const refs = row.context;
  const meta = [
    ['recordNumber', row.record.recordNumber], ['revision', row.revision], ['status', tr(row.status)], ['template', name(row.version)],
    ['version', row.version.version], ['company', refs.company.name], ['branch', refs.branch.name], ['category', refs.category.name],
    ['department', refs.department?.name], ['line', refs.line?.name], ['machine', refs.machine?.name], ['product', refs.product?.name],
    ['productType', refs.product ? productType(refs.product.itemType) : undefined], ['targetWeight', targetWeight(refs)],
    ['run', refs.run?.code], ['shift', refs.shift?.name], ['productionDate', shownDate(row.productionDate)], ['shiftDate', shownDate(row.shiftDate)],
    ['observedAt', row.observedAt], ['recordedAt', row.recordedAt],
    ['recorder', refs.recorder.name], ['operator', refs.operator?.name], ['batch', row.batch], ['reviewer', row.reviewerName],
    ['reviewedAt', row.reviewedAt], ['reviewNotes', row.reviewNotes], ['lockedAt', row.lockedAt], ['exceptionReason', row.correctionReason],
  ] as const;
  const headers = (keys: string[]) => keys.map(tr);
  return <article className={(printable ? 'opcap-print-content ' : '') + 'space-y-4'} dir={locale === 'ar' ? 'rtl' : 'ltr'}>
    {printable && <style media="print">{PRINT_STYLES}</style>}
    <section className={SURFACE}>
      <h2 className="text-lg font-semibold">{tr('records')} · <bdi>{row.record.recordNumber}</bdi></h2>
      <dl className={GRID + ' mt-3'}>{meta.filter(([, value]) => value !== null && value !== undefined && value !== '').map(([key, value]) =>
        <div key={key}><dt className="text-xs text-gray-500">{tr(key)}</dt><dd><bdi>{value}</bdi></dd></div>)}</dl>
    </section>
    {row.version.sections.map(section => {
      const rows = row.values.flatMap(reading => {
        const field = section.fields.find(item => item.code === reading.code);
        if (!field) return [];
        const value = reading.options.length ? reading.options.map(name).join(' · ') :
          typeof reading.value === 'boolean' ? tr(String(reading.value)) : String(reading.value);
        return [[name(field), <bdi key={reading.code}>{value}</bdi>, field.unitLabel, reading.abnormal ? tr('abnormal') : undefined,
          reading.result ? tr(reading.result) : undefined, reading.exceptionReason, reading.inspection?.inspectionNumber]];
      });
      return rows.length ? <section key={section.code} className={SURFACE}><h2 className="font-semibold">{name(section)}</h2>
        <CaptureTable headers={headers(['field', 'values', 'unit', 'status', 'result', 'exceptionReason', 'inspection'])} rows={rows} /></section> : null;
    })}
    {!!row.materials.length && <section className={SURFACE}><h2 className="font-semibold">{tr('materials')}</h2>
      <CaptureTable headers={headers(['item', 'quantity', 'unit', 'baseQuantity', 'baseUnit', 'quality', 'lot', 'batch', 'notes'])}
        rows={row.materials.map(item => [item.itemCode + ' · ' + item.itemName, item.quantity, item.unitCode, item.baseQuantity, item.baseUnitCode,
          item.quality ? tr(item.quality) : undefined, item.lot, item.batch, item.notes])} />
    </section>}
    {!!row.downtime.length && <section className={SURFACE}><h2 className="font-semibold">{tr('downtime')}</h2>
      <CaptureTable headers={headers(['startedAt', 'endedAt', 'durationMinutes', 'reason', 'canonicalLink', 'maintenanceRequest', 'notes'])}
        rows={row.downtime.map(item => [item.startedAt, item.endedAt ?? tr('open'), item.durationMinutes, locale === 'ar' ? item.reasonAr : item.reasonEn,
          item.logId || item.segmentId ? tr('true') : tr('false'), item.request?.requestNumber, item.notes])} />
    </section>}
    {!!row.readings.length && <section className={SURFACE}><h2 className="font-semibold">{tr('counters')}</h2>
      <CaptureTable headers={headers(['counter', 'opening', 'closing', 'difference', 'unit', 'exception', 'exceptionReason'])}
        rows={row.readings.map(item => [name(item.counter), item.opening, item.closing, item.difference, item.counter.unitCode,
          item.exception ? tr(item.exception) : undefined, item.exceptionReason])} />
    </section>}
    {row.notes && <section className={SURFACE}><h2 className="font-semibold">{tr('notes')}</h2><p className="whitespace-pre-wrap">{row.notes}</p></section>}
  </article>;
}

const REVIEW_ACTIONS = [
  ['review', 'review', ['SUBMITTED']], ['approve', 'approve', ['SUBMITTED']], ['reject', 'reject-return', ['SUBMITTED']],
  ['return', 'reject-return', ['SUBMITTED']], ['lock', 'lock', ['APPROVED']], ['correct', 'correct', ['APPROVED', 'LOCKED']],
] as const;

function RecordInspector({ row, update, error }: { row: RecordDetail; update: (value: RecordDetail) => void; error: (value: string) => void }) {
  const { tr, failure, auth, can } = useCapture();
  const [pending, setPending] = useState<string>();
  const [reason, setReason] = useState('');
  const [loading, setLoading] = useState(false);
  const [history, setHistory] = useState<{ revisions: RecordRow[]; audit: Array<{ action: string; createdAt: string; reason?: string; user?: { name: string } }> }>();
  const [print, setPrint] = useState<RecordDetail>();
  const [revision, setRevision] = useState<RecordDetail>();
  const id = row.record.id;
  const owns = row.recordedById === auth.user?.id;
  const isDraft = ['DRAFT', 'RETURNED'].includes(row.status);
  async function act() {
    if (!pending || loading) return;
    setLoading(true);
    error('');
    try {
      const updated = await api.post<RecordDetail>('/production/operational-capture/records/' + id + '/' + pending, { lockVersion: row.lockVersion, reason });
      update(updated); setHistory(undefined); setPending(undefined); setReason('');
    } catch (e) { error(failure(e)); } finally { setLoading(false); }
  }
  async function run(task: () => Promise<void>) {
    setLoading(true); error('');
    try { await task(); } catch (e) { error(failure(e)); } finally { setLoading(false); }
  }
  const supervisor = !owns && row.submittedById !== auth.user?.id;
  const visible = REVIEW_ACTIONS.filter(([action, permission, statuses]) => can('operational-record:' + permission) &&
    (statuses as readonly string[]).includes(row.status) && (action === 'correct' || supervisor));
  return <div className="space-y-3">
    <div className="flex flex-wrap items-center gap-2 print:hidden">
      {isDraft && owns && can('operational-record:update-draft') &&
        <Link className="text-blue-700 underline" href={'/admin/production/operational-entry?edit=' + id}>{tr('edit')}</Link>}
      {isDraft && owns && can('operational-record:submit') && <Button disabled={loading} onClick={() => setPending('submit')}>{tr('submit')}</Button>}
      {visible.map(([action]) => <Button key={action} disabled={loading} variant="secondary" onClick={() => { setPending(action); setReason(''); }}>{tr(action)}</Button>)}
      {can('operational-record:read-history') && <Button variant="secondary" disabled={loading} onClick={() => void run(async () => {
        setHistory(await api.get('/production/operational-capture/records/' + id + '/history')); setRevision(undefined);
      })}>{tr('history')}</Button>}
      {can('operational-record:print') && <Button variant="secondary" disabled={loading} onClick={() => void run(async () => {
        setPrint(await api.get('/production/operational-capture/records/' + id + '/print'));
      })}>{tr('print')}</Button>}
      {can('operational-record:export') && <Button variant="secondary" disabled={loading} onClick={() => void run(() =>
        saveDownload('/production/operational-capture/records/' + id + '/excel', row.record.recordNumber + '.xlsx'))}>{tr('export')}</Button>}
      {can('operational-record:create') && <Link className="text-blue-700 underline" href={'/admin/production/operational-entry?copy=' + id}>{tr('copy')}</Link>}
    </div>
    {pending && <section className={SURFACE + ' space-y-2 print:hidden'} role="dialog" aria-label={tr(pending)}>
      <h2 className="font-semibold">{tr('confirmAction')} · {tr(pending)}</h2>
      {pending !== 'submit' && <CaptureInput label={tr('reason')} maxLength={1000} value={reason} onChange={event => setReason(event.target.value)} />}
      <div className="flex gap-2"><Button disabled={loading || (['return', 'reject', 'correct'].includes(pending) && !reason.trim())}
        onClick={() => void act()}>{tr('confirm')}</Button>
      <Button variant="secondary" disabled={loading} onClick={() => { setPending(undefined); setReason(''); }}>{tr('cancel')}</Button></div>
    </section>}
    {history && <section className={SURFACE + ' print:hidden'}>
      <h2 className="font-semibold">{tr('history')}</h2>
      <CaptureTable headers={['revision', 'status', 'recordedAt', 'view'].map(tr)} rows={history.revisions.map(item => [
        item.revision, tr(item.status), item.recordedAt, <Button key={item.revision} variant="secondary" disabled={loading} onClick={() => void run(async () => {
          setRevision(await api.get('/production/operational-capture/records/' + id + '/revisions/' + item.revision));
        })}>{tr('view')}</Button>,
      ])} />
      <CaptureTable headers={['status', 'recorder', 'date', 'reason'].map(tr)} rows={history.audit.map(item => [
        tr(({ UPDATE_DRAFT: 'edit', CREATE: 'save', COPY_AS_NEW: 'copy' } as Record<string, string>)[item.action] ?? item.action.toLowerCase()),
        item.user?.name, item.createdAt, item.reason,
      ])} />
    </section>}
    {print && <div className="flex gap-2 print:hidden"><Button onClick={() => window.print()}>{tr('print')}</Button>
      <Button variant="secondary" onClick={() => setPrint(undefined)}>{tr('back')}</Button></div>}
    <RecordBody row={print ?? revision ?? row} printable={Boolean(print)} />
  </div>;
}

function RecordsWorkspace() {
  const { tr, failure, auth, can } = useCapture();
  const { activeContext } = useOperationalContext();
  const params = useSearchParams();
  const [draft, setDraft] = useState<Params>({});
  const [applied, setApplied] = useState<Params>({});
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Page<RecordRow>>();
  const [versions, setVersions] = useState<Version[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [view, setView] = useState<RecordDetail>();
  const [refresh, setRefresh] = useState(0);
  const allowed = can('operational-record:read');
  useEffect(() => {
    if (!allowed) return;
    let stale = false;
    setBusy(true); setError('');
    api.get<Page<RecordRow>>('/production/operational-capture/records', { params: { ...applied, page } })
      .then(value => { if (!stale) setData(value); })
      .catch(e => { if (!stale) setError(failure(e)); })
      .finally(() => { if (!stale) setBusy(false); });
    return () => { stale = true; };
  }, [allowed, applied, page, refresh]);
  useEffect(() => {
    if (!can('operational-template:read')) return;
    let stale = false;
    api.get<Page<Version>>('/production/operational-capture/templates', { params: { limit: 100 } })
      .then(value => { if (!stale) setVersions(value.data); })
      .catch(e => { if (!stale) setError(failure(e)); });
    return () => { stale = true; };
  }, [auth.permissions, auth.isSuperAdmin]);
  async function open(id: string) {
    setError('');
    try { setView(await api.get<RecordDetail>('/production/operational-capture/records/' + encodeURIComponent(id))); }
    catch (e) { setError(failure(e)); }
  }
  const fromUrl = params.get('view');
  useEffect(() => { if (fromUrl && allowed) void open(fromUrl); }, [fromUrl, allowed]);
  const exportPage = async () => {
    setBusy(true); setError('');
    try { await saveDownload('/production/operational-capture/excel/export', 'operational-records.xlsx', applied); }
    catch (e) { setError(failure(e)); } finally { setBusy(false); }
  };
  if (auth.loading) return <CaptureState busy />;
  if (!allowed) return <CaptureState denied />;
  const headers = ['recordNumber', 'productionDate', 'observedAt', 'shift', 'department', 'line', 'machine', 'product', 'operator', 'recorder', 'status', 'revision', 'view'];
  return <div className="space-y-4">
    <CaptureState busy={busy} error={error} />
    {view ? <>
      <Button variant="secondary" onClick={() => setView(undefined)}>{tr('back')}</Button>
      <RecordInspector key={view.record.id} row={view} update={row => { setView(row); setRefresh(value => value + 1); }} error={setError} />
    </> : <>
      <form className={SURFACE + ' space-y-3'} onSubmit={event => { event.preventDefault(); setPage(1); setApplied({ ...draft }); }}>
        <CaptureFilters value={draft} change={setDraft} versions={versions} branch={activeContext?.branchName} />
        <div className="flex flex-wrap gap-2"><Button type="submit" disabled={busy}>{tr('filter')}</Button>
          <Button type="button" variant="secondary" onClick={() => { setDraft({}); setApplied({}); setPage(1); }}>{tr('clear')}</Button>
          {can('operational-record:export') && <Button type="button" variant="secondary" disabled={busy} onClick={() => void exportPage()}>{tr('export')}</Button>}
        </div>
      </form>
      <section className={SURFACE + ' space-y-3'}>
        <CaptureTable headers={headers.map(tr)} rows={(data?.data ?? []).map(row => [
          <bdi key={row.record.id}>{row.record.recordNumber}</bdi>, shownDate(row.productionDate), row.observedAt, row.context.shift?.name,
          row.context.department?.name, row.context.line?.name, row.context.machine?.name, row.context.product?.name, row.context.operator?.name,
          row.context.recorder.name, tr(row.status), row.revision, <Button key="view" variant="secondary" onClick={() => void open(row.record.id)}>{tr('view')}</Button>,
        ])} />
        {data && <RecordPager page={page} totalPages={data.meta.totalPages} change={setPage} />}
      </section>
    </>}
  </div>;
}

export function OperationalRecords() {
  const { tr } = useCapture();
  const { contextVersion } = useOperationalContext();
  return <div><PageHeader title={tr('records')} /><RecordsWorkspace key={contextVersion} /></div>;
}
