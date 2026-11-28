'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { api } from '../../../lib/api';
import { useOperationalContext } from '../../../lib/auth-context';
import { AlertBanner, Button, PageHeader } from '../../admin/ui';
import { CaptureForm, emptyContent } from './form';
import { CaptureReference, CaptureState, GRID, RecordContent, RecordDetail, Resolved, SelectionContext,
  shownDate, SURFACE, targetWeight, TimeField, useCapture } from './shared';

function draftSource(row: RecordDetail): RecordContent {
  return {
    batch: row.batch, notes: row.notes,
    values: row.values.map(({ code, value, result, observedAt, exceptionReason, inspectionId }) =>
      ({ code, value, result, observedAt, exceptionReason, inspectionId })),
    materials: row.materials.map(({ productId, unitId, quantity, batch, lot, notes, quality, issueLineId, generalIssueLineId }) =>
      ({ productId, unitId, quantity, batch, lot, notes, quality, issueLineId, generalIssueLineId })),
    downtime: row.downtime.map(({ reasonId, startedAt, endedAt, notes, machineId, logId, segmentId, maintenanceRequestId }) =>
      ({ reasonId, startedAt, endedAt, notes, machineId, logId, segmentId, maintenanceRequestId })),
    readings: row.readings.map(({ counter, opening, closing, openedAt, closedAt, exception, exceptionReason, outputEventId }) =>
      ({ code: counter.code, opening, closing, openedAt, closedAt, exception: exception === 'DECREASE' ? undefined : exception,
        exceptionReason, outputEventId })),
  };
}

function EntryForm() {
  const { tr, name, failure, auth, can, productType } = useCapture();
  const { activeContext } = useOperationalContext();
  const params = useSearchParams();
  const edit = params.get('edit');
  const copy = params.get('copy');
  const [header, setHeader] = useState<SelectionContext>({ categoryId: '' });
  const [opened, setOpened] = useState<Resolved>();
  const [existing, setExisting] = useState<RecordDetail>();
  const [content, setContent] = useState<RecordContent>(emptyContent);
  const [acknowledge, setAcknowledge] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [dirty, setDirty] = useState(false);
  const requestId = useRef('');
  const allowed = edit ? can('operational-record:update-draft') && can('operational-record:read') : can('operational-record:create');

  useEffect(() => {
    if (!edit || !allowed) return;
    let cancelled = false;
    setBusy(true);
    api.get<RecordDetail>('/production/operational-capture/records/' + encodeURIComponent(edit))
      .then(row => { if (!cancelled) { setExisting(row); setContent(draftSource(row)); } })
      .catch(reason => { if (!cancelled) setError(failure(reason)); })
      .finally(() => { if (!cancelled) setBusy(false); });
    return () => { cancelled = true; };
  }, [edit, allowed]);

  useEffect(() => {
    if (!copy || !allowed) return;
    let stale = false;
    setBusy(true);
    api.get<RecordDetail>('/production/operational-capture/records/' + encodeURIComponent(copy))
      .then(row => {
        if (!stale) setHeader({ categoryId: row.context.category.id, machineId: row.context.machine?.id,
          lineId: row.context.line?.id, departmentId: row.context.department?.id, productId: row.context.product?.id });
      }).catch(reason => { if (!stale) setError(failure(reason)); })
      .finally(() => { if (!stale) setBusy(false); });
    return () => { stale = true; };
  }, [copy, allowed]);

  useEffect(() => {
    if (!dirty) return;
    const beforeUnload = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', beforeUnload);
    return () => window.removeEventListener('beforeunload', beforeUnload);
  }, [dirty]);

  function modifyHeader<K extends keyof SelectionContext>(key: K, value: SelectionContext[K]) {
    if (dirty && !window.confirm(tr('discard'))) return;
    setOpened(undefined);
    setSaved(false);
    setDirty(false);
    setError('');
    setContent(emptyContent);
    requestId.current = '';
    setHeader(prior => ({
      ...prior, ...(key === 'machineId' ? { lineId: undefined, departmentId: undefined } : {}),
      ...(key === 'lineId' ? { departmentId: undefined } : {}),
      ...(key === 'runId' && value ? { machineId: undefined, lineId: undefined, departmentId: undefined, productId: undefined, shiftId: undefined } : {}),
      [key]: value || undefined,
    }));
  }

  async function resolve() {
    if (busy || !header.categoryId) return;
    if (dirty && !window.confirm(tr('discard'))) return;
    setError('');
    setBusy(true);
    try {
      const result = await api.post<Resolved>('/production/operational-capture/resolve', header);
      setOpened(result);
      setDirty(false);
      setSaved(false);
      requestId.current = '';
      const defaults = new Map<string, string | boolean | string[]>();
      if (!copy) {
        for (const section of result.version.sections.filter(section => section.enabled !== false && conditionMatches(section.condition, result.context))) {
          for (const field of section.fields.filter(field => field.enabled !== false && conditionMatches(field.condition, result.context))) {
            if (field.defaultJson != null) defaults.set(field.code, JSON.parse(field.defaultJson));
          }
        }
      }
      setContent({ ...emptyContent, values: [...defaults].map(([code, value]) => ({ code, value })) });
    } catch (error) { setOpened(undefined); setError(failure(error)); }
    finally { setBusy(false); }
  }

  async function save() {
    if (busy) return;
    setBusy(true);
    setSaved(false);
    setError('');
    try {
      let row: RecordDetail;
      if (existing) {
        row = await api.patch<RecordDetail>('/production/operational-capture/records/' + existing.record.id, { ...content, lockVersion: existing.lockVersion });
      } else {
        if (!opened) return;
        requestId.current ||= crypto.randomUUID();
        const body = { context: { ...header, observedAt: opened.context.observedAt }, versionId: opened.version.id, requestId: requestId.current };
        if (copy) {
          row = await api.post<RecordDetail>('/production/operational-capture/records/' + encodeURIComponent(copy) + '/copy',
            { ...body, acknowledgeOmissions: acknowledge });
        } else row = await api.post<RecordDetail>('/production/operational-capture/records', { ...body, ...content });
      }
      setExisting(row);
      setOpened(undefined);
      setContent(draftSource(row));
      setDirty(false);
      setSaved(true);
    } catch (error) { setError(failure(error)); } finally { setBusy(false); }
  }

  async function submit() {
    if (!existing || busy || !window.confirm(tr('confirmAction'))) return;
    setBusy(true);
    setError('');
    try {
      setExisting(await api.post<RecordDetail>('/production/operational-capture/records/' + existing.record.id + '/submit',
        { lockVersion: existing.lockVersion }));
      setSaved(true);
    } catch (error) { setError(failure(error)); } finally { setBusy(false); }
  }

  if (auth.loading) return <CaptureState busy />;
  if (!allowed) return <CaptureState denied />;
  const context = existing ? existing.context : opened?.context.snapshot;
  const version = existing?.version ?? opened?.version;
  const editing = !existing || (['DRAFT', 'RETURNED'].includes(existing.status) && existing.recordedById === auth.user?.id && can('operational-record:update-draft'));
  return <div className="space-y-4">
    <CaptureState busy={busy} error={error} />
    {saved && <AlertBanner type="success" message={tr('saved')} />}
    {(!existing && !edit) && <section className={SURFACE + ' space-y-3'}>
      <div className={GRID}>
        <div><p className="text-xs text-gray-500">{tr('branch')}</p><p>{activeContext?.branchName ?? '—'}</p></div>
        <div><p className="text-xs text-gray-500">{tr('recorder')}</p><p>{auth.user?.name}</p></div>
        {([
          ['categoryId', 'categories', 'category'], ['runId', 'runs', 'run'], ['machineId', 'machines', 'machine'],
          ['lineId', 'lines', 'line'], ['departmentId', 'departments', 'department'], ['productId', 'products', 'product'],
          ['shiftId', 'shifts', 'shift'], ['operatorId', 'people', 'operator'],
        ] as const).filter(([key]) => key !== 'operatorId' || can('operational-record:attribute-operator')).map(([key, kind, label]) =>
          <CaptureReference key={key} kind={kind} label={tr(label)} value={header[key]} disabled={busy}
            change={value => modifyHeader(key, value)} />)}
        <TimeField label={tr('observedAt')} value={header.observedAt} change={value => modifyHeader('observedAt', value)} />
      </div>
      <Button disabled={busy || !header.categoryId} onClick={() => void resolve()}>{tr('resolve')}</Button>
      {!version && <p className="text-sm text-gray-500">{tr('noTemplate')}</p>}
    </section>}
    {version && context && <section className={SURFACE}>
      <h2 className="font-semibold">{name(version)} · {tr('version')} {version.version}</h2>
      <dl className={GRID + ' mt-2'}>
        {(['department', 'machine', 'line', 'product', 'run', 'shift', 'operator'] as const).filter(key => context[key]).map(key =>
          <div key={key}><dt className="text-xs text-gray-500">{tr(key)}</dt><dd>{context[key]?.name}</dd></div>)}
        {context.product && <div><dt className="text-xs text-gray-500">{tr('productType')}</dt><dd>{productType(context.product.itemType)}</dd></div>}
        {targetWeight(context) && <div><dt className="text-xs text-gray-500">{tr('targetWeight')}</dt><dd><bdi>{targetWeight(context)}</bdi></dd></div>}
        <div><dt className="text-xs text-gray-500">{tr('productionDate')}</dt><dd>{shownDate(existing?.productionDate ?? opened?.context.productionDate)}</dd></div>
        <div><dt className="text-xs text-gray-500">{tr('observedAt')}</dt><dd><bdi>{existing?.observedAt ?? opened?.context.observedAt}</bdi></dd></div>
        {existing && <div><dt className="text-xs text-gray-500">{tr('status')}</dt><dd>{tr(existing.status)} · {existing.record.recordNumber}</dd></div>}
      </dl>
    </section>}
    {copy && !existing && opened && <section className={SURFACE + ' space-y-3'}>
      <label className="flex items-start gap-2"><input type="checkbox" checked={acknowledge} onChange={event => setAcknowledge(event.target.checked)} />
        {tr('copyOmissions')}</label>
      <Button disabled={busy} onClick={() => void save()}>{tr('copy')}</Button>
    </section>}
    {version && context && editing && (!copy || existing) && <fieldset disabled={busy}>
      <CaptureForm key={version.id} version={version} context={{ productId: context.product?.id, runId: context.run?.id }} content={content}
        busy={busy} change={next => { setContent(next); setDirty(true); setSaved(false); }} submit={() => void save()} />
    </fieldset>}
    {existing && <div className="flex flex-wrap items-center gap-3">
      {can('operational-record:submit') && editing && <Button disabled={busy || dirty} onClick={() => void submit()}>{tr('submit')}</Button>}
      {can('operational-record:read') && <Link className="text-blue-700 underline" href={'/admin/production/operational-records?view=' + existing.record.id}>
        {tr('view')}</Link>}
    </div>}
  </div>;
}

function conditionMatches(condition: string | null | undefined, context: SelectionContext) {
  return !condition || (condition === 'PRODUCT' && Boolean(context.productId)) || (condition === 'NO_PRODUCT' && !context.productId) ||
    (condition === 'RUN' && Boolean(context.runId)) || (condition === 'NO_RUN' && !context.runId);
}

export function OperationalEntry() {
  const { tr } = useCapture();
  const { contextVersion } = useOperationalContext();
  return <div><PageHeader title={tr('entry')} /><EntryForm key={contextVersion} /></div>;
}
