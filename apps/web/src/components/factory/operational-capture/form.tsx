'use client';

import React, { useState } from 'react';
import { Button } from '../../admin/ui';
import { CaptureInput, CaptureReference, CaptureSelect, CounterReading, Downtime, EnumSelect, Field, FieldReading, GRID, Material, RecordContent,
  RESULTS, Scalar, SelectionContext, SURFACE, TimeField, useCapture, Version } from './shared';

const enabled = (condition: string | null | undefined, context: Partial<SelectionContext>) =>
  !condition || (condition === 'PRODUCT' && Boolean(context.productId)) || (condition === 'NO_PRODUCT' && !context.productId) ||
  (condition === 'RUN' && Boolean(context.runId)) || (condition === 'NO_RUN' && !context.runId);

function Measurement({ field, reading, change }: { field: Field; reading?: FieldReading; change: (reading?: FieldReading) => void }) {
  const { tr, name, locale } = useCapture();
  const value = reading?.value;
  const label = name(field) + (field.required ? ' *' : '');
  const numeric = field.kind === 'DECIMAL' || field.kind === 'INTEGER';
  const number = Number(value);
  const abnormal = numeric && value !== undefined && Number.isFinite(number) &&
    ((field.normalMin != null && number < Number(field.normalMin)) || (field.normalMax != null && number > Number(field.normalMax)));
  const hard = numeric && value !== undefined && Number.isFinite(number) &&
    ((field.hardMin != null && number < Number(field.hardMin)) || (field.hardMax != null && number > Number(field.hardMax)));
  const update = (next?: Scalar) => change(next === undefined || next === '' || (Array.isArray(next) && !next.length) ? undefined :
    { ...reading, code: field.code, value: next });
  const options = field.options.filter(option => option.enabled !== false);
  return <div className={SURFACE + (hard ? ' border-red-500' : abnormal ? ' border-amber-500' : '')} data-field-code={field.code}>
    <div className="mb-1 text-xs text-gray-500">{field.unitLabel || field.unitCode}</div>
    {field.kind === 'BOOLEAN' ? <EnumSelect label={label} value={value === undefined ? '' : String(value)} options={['true', 'false']}
      change={next => update(next ? next === 'true' : undefined)} />
      : field.kind === 'SELECT' ? <CaptureSelect label={label} value={String(value ?? '')} placeholder={tr('select')}
        onChange={event => update(event.target.value)} options={options.map(option => ({ value: option.code, label: name(option) }))} />
      : field.kind === 'MULTI_SELECT' ? <fieldset className="space-y-1"><legend className="text-sm font-medium">{label}</legend>
        {options.map(option => <label key={option.code} className="flex items-center gap-2 text-sm"><input type="checkbox"
          checked={Array.isArray(value) && value.includes(option.code)} onChange={event => {
            const list = Array.isArray(value) ? value : [];
            update(event.target.checked ? [...list, option.code] : list.filter(item => item !== option.code));
          }} />{name(option)}</label>)}</fieldset>
      : field.kind === 'DATETIME' ? <TimeField label={label} value={typeof value === 'string' ? value : undefined} change={update} />
      : <CaptureInput label={label} value={String(value ?? '')}
        type={field.kind === 'DATE' ? 'date' : field.kind === 'TIME' ? 'time' : 'text'}
        inputMode={numeric ? 'decimal' : undefined} step={field.kind === 'TIME' ? 1 : undefined}
        maxLength={field.kind === 'TEXT' ? field.textLength : undefined} error={hard ? tr('hardRange') : undefined}
        onChange={event => update(event.target.value)} />}
    {(field.normalMin != null || field.normalMax != null) && <p className="mt-1 text-xs text-gray-600">
      {tr('normalRange')} <bdi>{field.normalMin ?? '—'} – {field.normalMax ?? '—'}</bdi>
    </p>}
    {(field.helpAr || field.helpEn) && <p className="mt-1 text-xs text-gray-500">{locale === 'ar' ? field.helpAr : field.helpEn}</p>}
    {abnormal && <p className="mt-1 text-sm text-amber-800 dark:text-amber-300">{tr('abnormal')}</p>}
    {reading && (abnormal || field.isQuality) && <CaptureInput label={tr('exceptionReason')} value={reading.exceptionReason ?? ''}
      onChange={event => change({ ...reading, exceptionReason: event.target.value })} />}
    {reading && field.isQuality && <div className="mt-2 space-y-2">
      <EnumSelect label={tr('qualityResult')} value={reading.result} options={RESULTS} change={result => change({ ...reading, result: result || null })} />
      <TimeField label={tr('observedAt')} value={reading.observedAt} change={observedAt => change({ ...reading, observedAt: observedAt || null })} />
      <CaptureReference label={tr('inspection')} kind="inspections" value={reading.inspectionId} change={inspectionId => change({ ...reading, inspectionId: inspectionId || null })} />
    </div>}
  </div>;
}

export const emptyContent: RecordContent = { values: [], materials: [], downtime: [], readings: [], batch: '', notes: '' };

export function CaptureForm({ version, context, content, change, submit, busy, preview = false }: {
  version: Version; context: Partial<SelectionContext>; content: RecordContent; change: (content: RecordContent) => void;
  submit?: () => void; busy?: boolean; preview?: boolean;
}) {
  const { tr, name } = useCapture();
  const sections = version.sections.filter(section => section.enabled !== false && enabled(section.condition, context));
  const [selected, setSelected] = useState(sections[0]?.code ?? '$review');
  const section = sections.find(row => row.code === selected);
  const active = section ? selected : selected.startsWith('$') ? selected : '$review';
  const system = preview ? [] : ['$materials', '$downtime', ...(version.counters.length ? ['$counters'] : []), '$notes', '$review'];
  const tabs = [...sections.map(section => ({ key: section.code, label: name(section) })),
    ...system.map(key => ({ key, label: tr(key === '$review' ? 'reviewSection' : key.slice(1)) }))];
  function updateRows<K extends 'materials' | 'downtime' | 'readings'>(key: K, rows: RecordContent[K]) {
    change({ ...content, [key]: rows });
  }
  return <div className="space-y-4">
    <nav className="sticky top-0 z-10 flex flex-wrap gap-1 rounded-lg border bg-white p-2 dark:bg-gray-800" aria-label={tr('sections')}>
      {tabs.map(tab => <Button key={tab.key} variant={active === tab.key ? 'primary' : 'secondary'} onClick={() => setSelected(tab.key)}>
        {tab.label}</Button>)}
    </nav>
    {section && <div className={GRID}>{section.fields.filter(field => field.enabled !== false && enabled(field.condition, context)).map(field =>
      <Measurement key={field.code} field={field} reading={content.values.find(value => value.code === field.code)} change={reading =>
        change({ ...content, values: [...content.values.filter(value => value.code !== field.code), ...(reading ? [reading] : [])] })} />
    )}</div>}
    {active === '$materials' && <Rows<Material> label={tr('materials')} rows={content.materials} change={rows => updateRows('materials', rows)}
      empty={{ productId: '', unitId: '', quantity: '' }}>
      {(row, set) => <>
        <CaptureReference kind="items" label={tr('item')} value={row.productId} change={productId => set({ productId, unitId: '' })} />
        <CaptureReference kind="units" label={tr('unit')} value={row.unitId} change={unitId => set({ unitId })} />
        <CaptureInput label={tr('quantity')} inputMode="decimal" value={row.quantity} onChange={event => set({ quantity: event.target.value })} />
        <EnumSelect label={tr('quality')} value={row.quality} options={RESULTS} change={quality => set({ quality: quality || null })} />
        <CaptureInput label={tr('lot')} value={row.lot ?? ''} onChange={event => set({ lot: event.target.value })} />
        <CaptureInput label={tr('batch')} value={row.batch ?? ''} onChange={event => set({ batch: event.target.value })} />
        <CaptureReference kind="issueLines" label={tr('issueLine')} value={row.issueLineId} change={issueLineId => set({ issueLineId: issueLineId || null, generalIssueLineId: null })} />
        <CaptureReference kind="generalIssueLines" label={tr('generalIssueLine')} value={row.generalIssueLineId} change={generalIssueLineId => set({ generalIssueLineId: generalIssueLineId || null, issueLineId: null })} />
        <CaptureInput label={tr('notes')} value={row.notes ?? ''} onChange={event => set({ notes: event.target.value })} />
      </>}
    </Rows>}
    {active === '$downtime' && <Rows<Downtime> label={tr('downtime')} rows={content.downtime} change={rows => updateRows('downtime', rows)}
      empty={{ reasonId: '', startedAt: '' }}>
      {(row, set) => <>
        <TimeField label={tr('startedAt')} value={row.startedAt} change={startedAt => set({ startedAt })} />
        <TimeField label={tr('endedAt')} value={row.endedAt} change={endedAt => set({ endedAt: endedAt || null })} />
        <CaptureReference kind="reasons" label={tr('reason')} value={row.reasonId} change={reasonId => set({ reasonId })} />
        <CaptureReference kind="downtimeLogs" label={tr('downtimeLog')} value={row.logId} change={logId => set({ logId: logId || null })} />
        <CaptureReference kind="downtimeSegments" label={tr('downtimeSegment')} value={row.segmentId} change={segmentId => set({ segmentId: segmentId || null })} />
        <CaptureReference kind="maintenanceRequests" label={tr('maintenanceRequest')} value={row.maintenanceRequestId}
          change={maintenanceRequestId => set({ maintenanceRequestId: maintenanceRequestId || null })} />
        <CaptureInput label={tr('notes')} value={row.notes ?? ''} onChange={event => set({ notes: event.target.value })} />
      </>}
    </Rows>}
    {active === '$counters' && <Rows<CounterReading> label={tr('counters')} rows={content.readings} change={rows => updateRows('readings', rows)}
      empty={{ code: '', closing: '' }} max={version.counters.length}>
      {(row, set) => {
        const counter = version.counters.find(counter => counter.code === row.code);
        return <>
          <CaptureSelect label={tr('counter')} placeholder={tr('select')} value={row.code} onChange={event => set({ code: event.target.value })}
            options={version.counters.map(counter => ({ value: counter.code, label: name(counter) + ' · ' + (counter.unitLabel ?? counter.unitCode) }))} />
          {counter?.mode === 'CUMULATIVE' && <>
            <CaptureInput label={tr('opening')} value={row.opening ?? ''} inputMode="decimal" onChange={event => set({ opening: event.target.value || null })} />
            <TimeField label={tr('startedAt')} value={row.openedAt} change={openedAt => set({ openedAt: openedAt || null })} />
            <EnumSelect label={tr('exception')} options={['RESET', 'ROLLOVER']} value={row.exception} change={exception => set({ exception: exception || null })} />
            <CaptureInput label={tr('exceptionReason')} value={row.exceptionReason ?? ''} onChange={event => set({ exceptionReason: event.target.value })} />
          </>}
          <CaptureInput label={tr('closing')} value={row.closing} inputMode="decimal" onChange={event => set({ closing: event.target.value })} />
          <TimeField label={tr('endedAt')} value={row.closedAt} change={closedAt => set({ closedAt: closedAt || null })} />
          {counter?.kind === 'PRODUCTION' && <CaptureReference kind="outputEvents" label={tr('outputEvent')} value={row.outputEventId}
            change={outputEventId => set({ outputEventId: outputEventId || null })} />}
        </>;
      }}
    </Rows>}
    {active === '$notes' && <div className={GRID}>
      <CaptureInput label={tr('batch')} value={content.batch ?? ''} onChange={event => change({ ...content, batch: event.target.value })} maxLength={80} />
      <label className="sm:col-span-2 text-sm">{tr('notes')}<textarea className="mt-1 block w-full rounded-lg border p-2" value={content.notes ?? ''}
        onChange={event => change({ ...content, notes: event.target.value })} rows={3} maxLength={2000} /></label>
    </div>}
    {active === '$review' && !preview && <section className={SURFACE + ' space-y-3'}>
      <dl className={GRID}>{[tr('values'), tr('materials'), tr('downtime'), tr('counters')].map((label, index) =>
        <div key={label}><dt className="text-sm text-gray-500">{label}</dt><dd className="text-lg font-semibold">
          {[content.values.length, content.materials.length, content.downtime.length, content.readings.length][index]}</dd></div>)}</dl>
      <dl className={GRID}>{content.values.map(reading => <div key={reading.code}><dt className="text-sm text-gray-500">
        {sections.flatMap(section => section.fields).filter(field => field.code === reading.code).map(name).join('')}</dt>
        <dd className="text-sm">{typeof reading.value === 'boolean' ? tr(String(reading.value)) : String(reading.value)}</dd></div>)}</dl>
      {submit && <Button disabled={busy} onClick={submit}>{tr('save')}</Button>}
    </section>}
    {active !== '$review' && submit && <Button variant="secondary" onClick={() => setSelected('$review')}>{tr('reviewSection')}</Button>}
  </div>;
}

function Rows<T extends object>({ label, rows, change, empty, max = 50, children }: {
  label: string; rows: T[]; change: (rows: T[]) => void; empty: T; max?: number;
  children: (row: T, set: (patch: Partial<T>) => void) => React.ReactNode;
}) {
  const { tr } = useCapture();
  return <section className="space-y-3">
    <div className="flex items-center justify-between"><h2 className="font-semibold">{label}</h2>
      <Button disabled={rows.length >= max} onClick={() => change([...rows, { ...empty }])}>{tr('add')}</Button></div>
    {!rows.length && <p className="text-sm text-gray-500">{tr('noData')}</p>}
    {rows.map((row, index) => <div key={index} className={SURFACE}>
      <div className={GRID}>{children(row, patch => change(rows.map((item, at) => at === index ? { ...item, ...patch } : item)))}</div>
      <div className="mt-2"><Button variant="secondary" onClick={() => change(rows.filter((_, at) => at !== index))}>{tr('remove')}</Button></div>
    </div>)}
  </section>;
}
