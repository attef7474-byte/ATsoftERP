'use client';

import React, { useEffect, useState } from 'react';
import { api } from '../../../lib/api';
import { useOperationalContext } from '../../../lib/auth-context';
import { AlertBanner, Button, PageHeader } from '../../admin/ui';
import { CaptureForm, emptyContent } from './form';
import { CaptureTable } from './records';
import { CaptureInput, CaptureReference, CaptureSelect, CaptureState, CONDITIONS, Config, Counter, EnumSelect, Field, FIELDS, GRID, Named, Option,
  Page, RecordContent, RecordPager, saveDownload, Section, shownDate, SURFACE, useCapture, Version } from './shared';

const newNamed = (): Named => ({ code: '', nameAr: '', nameEn: '', displayOrder: 0 });
const blank = (): Config => ({ categoryId: '', nameAr: '', nameEn: '', effectiveFrom: new Date().toISOString().slice(0, 10), sections: [], counters: [] });
const day = (value?: string | null) => value?.slice(0, 10) || '';
const nullable = (value: string) => value || null;

function configFrom(version: Version): Config {
  return {
    nameAr: version.nameAr, nameEn: version.nameEn, description: version.description, categoryId: version.categoryId,
    machineId: version.machineId, lineId: version.lineId, machineCategoryId: version.machineCategoryId, departmentId: version.departmentId,
    displayOrder: version.displayOrder, effectiveFrom: day(version.effectiveFrom), effectiveTo: day(version.effectiveTo),
    sections: version.sections, counters: version.counters,
  };
}

function payload(config: Config) {
  const named = ({ code, nameAr, nameEn, displayOrder }: Named) => ({ code, nameAr, nameEn, displayOrder });
  const option = (row: Option) => ({ ...named(row), enabled: row.enabled });
  return {
    ...config, effectiveTo: nullable(config.effectiveTo ?? ''),
    sections: config.sections.map(section => ({
      ...option(section), condition: section.condition,
      fields: section.fields.map(field => ({
        ...option(field), kind: field.kind, unitId: field.unitId, condition: field.condition, required: field.required, isQuality: field.isQuality,
        helpAr: field.helpAr, helpEn: field.helpEn, description: field.description, textLength: field.textLength, precision: field.precision,
        hardMin: field.hardMin, hardMax: field.hardMax, normalMin: field.normalMin, normalMax: field.normalMax,
        defaultValue: field.defaultJson ? JSON.parse(field.defaultJson) : undefined, exceptionRequired: field.exceptionRequired,
        options: field.options.map(option),
      })),
    })),
    counters: config.counters.map(counter => ({ ...named(counter), unitId: counter.unitId, kind: counter.kind, mode: counter.mode, precision: counter.precision,
      allowReset: counter.allowReset, rolloverAt: counter.rolloverAt, ceilingCode: counter.ceilingCode })),
  };
}

function NamedFields<T extends Named>({ value, change }: { value: T; change: (patch: Partial<T>) => void }) {
  const { tr } = useCapture();
  return <>
    <CaptureInput label={tr('code')} value={value.code} onChange={event => change({ code: event.target.value.toUpperCase() } as Partial<T>)} maxLength={48} />
    <CaptureInput label={tr('nameAr')} value={value.nameAr} onChange={event => change({ nameAr: event.target.value } as Partial<T>)} maxLength={160} />
    <CaptureInput label={tr('nameEn')} value={value.nameEn} onChange={event => change({ nameEn: event.target.value } as Partial<T>)} maxLength={160} />
    <CaptureInput label={tr('displayOrder')} type="number" min={0} value={value.displayOrder ?? 0}
      onChange={event => change({ displayOrder: Number(event.target.value) } as Partial<T>)} />
  </>;
}

function Toggle({ label, checked, change }: { label: string; checked: boolean; change: (value: boolean) => void }) {
  return <label className="flex items-center gap-2 text-sm">
    <input type="checkbox" checked={checked} onChange={event => change(event.target.checked)} />{label}
  </label>;
}

function editAt<T>(items: T[], index: number, change: Partial<T>) {
  return items.map((row, at) => at === index ? { ...row, ...change } : row);
}
function removeAt<T>(items: T[], index: number) { return items.filter((_, at) => at !== index); }

function FieldEditor({ value, change, remove }: { value: Field; change: (patch: Partial<Field>) => void; remove: () => void }) {
  const { tr, name } = useCapture();
  const numeric = value.kind === 'DECIMAL' || value.kind === 'INTEGER';
  const select = value.kind === 'SELECT' || value.kind === 'MULTI_SELECT';
  return <details className={SURFACE} open>
    <summary className="cursor-pointer text-sm font-medium">{value.code ? name(value) + ' · ' + value.code : tr('field')}</summary>
    <div className={GRID + ' mt-3'}>
      <NamedFields value={value} change={change} />
      <EnumSelect label={tr('kind')} value={value.kind} options={FIELDS} change={kind => change({
        kind: (kind || 'TEXT') as Field['kind'], unitId: null, hardMin: null, hardMax: null, normalMin: null, normalMax: null, precision: 0, options: [],
      })} />
      <EnumSelect label={tr('condition')} value={value.condition} options={CONDITIONS} change={condition => change({ condition: nullable(condition) })} />
      <CaptureInput label={tr('description')} value={value.description ?? ''} onChange={event => change({ description: event.target.value })} />
      <CaptureInput label={tr('helpAr')} value={value.helpAr ?? ''} onChange={event => change({ helpAr: event.target.value })} />
      <CaptureInput label={tr('helpEn')} value={value.helpEn ?? ''} onChange={event => change({ helpEn: event.target.value })} />
      <CaptureInput label={tr('defaultValue')} value={value.defaultJson ?? ''} onChange={event => change({ defaultJson: event.target.value })} />
      {numeric && <>
        <CaptureReference label={tr('unit')} kind="units" value={value.unitId} change={unitId => change({ unitId: nullable(unitId) })} />
        {(['hardMin', 'hardMax', 'normalMin', 'normalMax'] as const).map(key => <CaptureInput key={key} label={tr(key)} inputMode="decimal" value={value[key] ?? ''}
          onChange={event => change({ [key]: nullable(event.target.value) })} />)}
        {value.kind === 'DECIMAL' && <CaptureInput label={tr('precisionLabel')} type="number" min={0} max={8} value={value.precision ?? 0}
          onChange={event => change({ precision: Number(event.target.value) })} />}
      </>}
      {value.kind === 'TEXT' && <CaptureInput label={tr('textLength')} type="number" min={1} max={2000} value={value.textLength ?? 400}
        onChange={event => change({ textLength: Number(event.target.value) })} />}
      <Toggle label={tr('enabled')} checked={value.enabled !== false} change={enabled => change({ enabled })} />
      <Toggle label={tr('required')} checked={Boolean(value.required)} change={required => change({ required })} />
      <Toggle label={tr('isQuality')} checked={Boolean(value.isQuality)} change={isQuality => change({ isQuality })} />
      <Toggle label={tr('requiresReason')} checked={Boolean(value.exceptionRequired)} change={exceptionRequired => change({ exceptionRequired })} />
    </div>
    {select && <div className="mt-3 space-y-2">
      <h4 className="text-sm font-semibold">{tr('options')}</h4>
      {value.options.map((option, index) => <div key={index} className={GRID}>
        <NamedFields value={option} change={patch => change({ options: editAt(value.options, index, patch) })} />
        <Toggle label={tr('enabled')} checked={option.enabled !== false} change={enabled => change({ options: editAt(value.options, index, { enabled }) })} />
        <Button variant="secondary" onClick={() => change({ options: removeAt(value.options, index) })}>{tr('remove')}</Button>
      </div>)}
      <Button variant="secondary" onClick={() => change({ options: [...value.options, newNamed()] })}>{tr('add')} · {tr('options')}</Button>
    </div>}
    <Button className="mt-3" variant="secondary" onClick={remove}>{tr('remove')} · {tr('field')}</Button>
  </details>;
}

function ConfigEditor({ value, change, code, codeChange, editableCode }: {
  value: Config; change: (config: Config) => void; code: string; codeChange: (code: string) => void; editableCode: boolean;
}) {
  const { tr, name } = useCapture();
  const patch = (next: Partial<Config>) => change({ ...value, ...next });
  const scopeType = value.machineId ? 'machine' : value.lineId ? 'line' : value.machineCategoryId ? 'equipmentType' : value.departmentId ? 'department' : 'general';
  const [scopeSelection, setScopeSelection] = useState<"general" | "machine" | "line" | "equipmentType" | "department">(scopeType);
  const mapping = {
    machine: ['machineId', 'machines'], line: ['lineId', 'lines'],
    equipmentType: ['machineCategoryId', 'equipmentTypes'], department: ['departmentId', 'departments'],
  } as const;
  const pair = scopeSelection === 'general' ? null : mapping[scopeSelection];
  return <div className="space-y-4">
    <div className={SURFACE + ' ' + GRID}>
      <CaptureInput label={tr('code')} value={code} readOnly={!editableCode} maxLength={48} onChange={event => codeChange(event.target.value.toUpperCase())} />
      <CaptureInput label={tr('nameAr')} value={value.nameAr} onChange={event => patch({ nameAr: event.target.value })} />
      <CaptureInput label={tr('nameEn')} value={value.nameEn} onChange={event => patch({ nameEn: event.target.value })} />
      <CaptureInput label={tr('description')} value={value.description ?? ''} onChange={event => patch({ description: event.target.value })} />
      <CaptureReference label={tr('category')} kind="categories" value={value.categoryId} change={categoryId => patch({ categoryId })} />
      <EnumSelect label={tr('scopeLabel')} value={scopeSelection} options={['general', 'department', 'equipmentType', 'line', 'machine']} change={scope => {
        setScopeSelection((scope || 'general') as typeof scopeSelection);
        patch({ machineId: null, lineId: null, departmentId: null, machineCategoryId: null });
      }} />
      {pair && <CaptureReference label={tr(scopeSelection)} kind={pair[1]} value={value[pair[0]]} change={id => patch({ [pair[0]]: nullable(id) })} />}
      <CaptureInput label={tr('effectiveFrom')} type="date" value={value.effectiveFrom} onChange={event => patch({ effectiveFrom: event.target.value })} />
      <CaptureInput label={tr('effectiveTo')} type="date" value={value.effectiveTo ?? ''} onChange={event => patch({ effectiveTo: event.target.value })} />
      <CaptureInput label={tr('displayOrder')} type="number" min={0} value={value.displayOrder ?? 0} onChange={event => patch({ displayOrder: Number(event.target.value) })} />
    </div>
    <section className={SURFACE + ' space-y-3'}>
      <h2 className="font-semibold">{tr('sections')}</h2>
      {value.sections.map((section, index) => {
        const edit = (next: Partial<Section>) => patch({ sections: editAt(value.sections, index, next) });
        return <details key={index} className={SURFACE} open>
          <summary className="cursor-pointer text-sm font-medium">{section.code ? name(section) + ' · ' + section.code : tr('sections')}</summary>
          <div className={GRID + ' mt-3'}>
            <NamedFields value={section} change={edit} />
            <EnumSelect label={tr('condition')} value={section.condition} options={CONDITIONS} change={condition => edit({ condition: nullable(condition) })} />
            <Toggle label={tr('enabled')} checked={section.enabled !== false} change={enabled => edit({ enabled })} />
          </div>
          <div className="mt-3 space-y-2">
            {section.fields.map((field, i) => <FieldEditor key={i} value={field} change={next => edit({ fields: editAt(section.fields, i, next) })}
              remove={() => edit({ fields: removeAt(section.fields, i) })} />)}
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" onClick={() => edit({ fields: [...section.fields, { ...newNamed(), kind: 'DECIMAL', precision: 2, options: [] }] })}>{tr('add')} · {tr('field')}</Button>
              <Button variant="secondary" onClick={() => patch({ sections: removeAt(value.sections, index) })}>{tr('remove')} · {tr('sections')}</Button>
            </div>
          </div>
        </details>;
      })}
      <Button variant="secondary" onClick={() => patch({ sections: [...value.sections, { ...newNamed(), fields: [] }] })}>{tr('add')} · {tr('sections')}</Button>
    </section>
    <section className={SURFACE + ' space-y-3'}>
      <h2 className="font-semibold">{tr('counters')}</h2>
      {value.counters.map((counter, index) => {
        const edit = (next: Partial<Counter>) => patch({ counters: editAt(value.counters, index, next) });
        return <details key={index} className={SURFACE} open>
          <summary className="cursor-pointer text-sm font-medium">{counter.code ? name(counter) + ' · ' + counter.code : tr('counter')}</summary>
          <div className={GRID + ' mt-3'}>
            <NamedFields value={counter} change={edit} />
            <CaptureReference label={tr('unit')} kind="units" value={counter.unitId} change={unitId => edit({ unitId })} />
            <EnumSelect label={tr('kind')} value={counter.kind} options={['PRODUCTION', 'DURATION', 'ENERGY', 'FUEL', 'OTHER']} change={kind => edit({ kind })} />
            <EnumSelect label={tr('mode')} value={counter.mode} options={['CUMULATIVE', 'INTERVAL']} change={mode => edit({ mode, allowReset: false, rolloverAt: null })} />
            <CaptureInput label={tr('precisionLabel')} type="number" min={0} max={8} value={counter.precision ?? 0} onChange={event => edit({ precision: Number(event.target.value) })} />
            {counter.mode === 'CUMULATIVE' && <>
              <Toggle label={tr('allowReset')} checked={Boolean(counter.allowReset)} change={allowReset => edit({ allowReset })} />
              <CaptureInput label={tr('rolloverAt')} value={counter.rolloverAt ?? ''} onChange={event => edit({ rolloverAt: nullable(event.target.value) })} />
            </>}
            <CaptureInput label={tr('ceilingCode')} value={counter.ceilingCode ?? ''} onChange={event => edit({ ceilingCode: nullable(event.target.value.toUpperCase()) })} />
          </div>
          <Button className="mt-3" variant="secondary" onClick={() => patch({ counters: removeAt(value.counters, index) })}>{tr('remove')}</Button>
        </details>;
      })}
      <Button variant="secondary" onClick={() => patch({ counters: [...value.counters, { ...newNamed(), unitId: '', mode: 'CUMULATIVE', kind: 'PRODUCTION' }] })}>
        {tr('add')} · {tr('counter')}</Button>
    </section>
  </div>;
}

function WorkbookImport({ version, error }: { version: Version; error: (message: string) => void }) {
  const { tr, failure, locale, can } = useCapture();
  const [file, setFile] = useState<File>();
  const [checked, setChecked] = useState<{ token?: string; count: number; keys?: string[]; errors: Array<{
    sheet: string; row: number; field: string; reason: string; expected?: string; value?: string;
  }> }>();
  const [records, setRecords] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const task = async (fn: () => Promise<void>) => {
    setBusy(true); error('');
    try { await fn(); } catch (e) { error(failure(e)); } finally { setBusy(false); }
  };
  return <section className={SURFACE + ' space-y-3'}>
    <h2 className="font-semibold">{tr('import')}</h2>
    <Button disabled={busy} variant="secondary" onClick={() => void task(() => saveDownload(
      '/production/operational-capture/excel/templates/' + version.id, version.template.code + '-v' + version.version + '.xlsx', { locale }))}>
      {tr('templateDownload')}</Button>
    {can('operational-record:create') && <div className="space-y-3">
      <CaptureInput type="file" accept=".xlsx" label={tr('file')} disabled={busy}
        onChange={event => { setFile(event.target.files?.[0]); setChecked(undefined); setRecords([]); }} />
      <Button disabled={!file || busy} onClick={() => void task(async () => {
        if (!file) return;
        const input = new FormData();
        input.append('file', file); input.append('versionId', version.id);
        setChecked(await api.post('/production/operational-capture/excel/preview', input));
      })}>{tr('validate')}</Button>
      {checked && <>
        <p>{tr('count')} <bdi>{checked.count}</bdi></p>
        {!!checked.errors.length && <CaptureTable headers={['sheet', 'row', 'field', 'values', 'reason', 'expected'].map(tr)}
          rows={checked.errors.map(issue => [issue.sheet, issue.row, issue.field, issue.value, tr(issue.reason.replace('operationalCapture.', '')), issue.expected])} />}
        {checked.token && <><p><bdi>{checked.keys?.join(' · ')}</bdi></p>
          <Button disabled={busy || !!records.length} onClick={() => void task(async () => {
            const result = await api.post<{ records: string[] }>('/production/operational-capture/excel/confirm', { token: checked.token });
            setRecords(result.records);
          })}>{tr('confirmImport')}</Button></>}
      </>}
      {!!records.length && <AlertBanner type="success" message={tr('saved') + ' · ' + records.join(' · ')} />}
    </div>}
  </section>;
}

function TemplatesWorkspace() {
  const { tr, name, auth, failure, can } = useCapture();
  const [list, setList] = useState<Page<Version>>();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [active, setActive] = useState<Version>();
  const [config, setConfig] = useState<Config>();
  const [code, setCode] = useState('');
  const [mode, setMode] = useState<'create' | 'edit' | 'next'>('create');
  const [preview, setPreview] = useState<Version>();
  const [previewContent, setPreviewContent] = useState<RecordContent>(emptyContent);
  const [action, setAction] = useState<'activate' | 'supersede' | 'deactivate'>();
  const [end, setEnd] = useState('');
  const [reason, setReason] = useState('');
  const [predecessor, setPredecessor] = useState('');
  const [versions, setVersions] = useState<Version[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const allowed = can('operational-template:read');
  const fields = can('operational-template:manage-fields');
  useEffect(() => {
    if (!allowed) return;
    let stale = false;
    setBusy(true); setError('');
    api.get<Page<Version>>('/production/operational-capture/templates', { params: { page, search: query } })
      .then(value => { if (!stale) setList(value); }).catch(e => { if (!stale) setError(failure(e)); })
      .finally(() => { if (!stale) setBusy(false); });
    return () => { stale = true; };
  }, [allowed, page, query, refresh]);
  async function run(task: () => Promise<void>) {
    if (busy) return;
    setBusy(true); setError('');
    try { await task(); } catch (e) { setError(e instanceof SyntaxError ? tr('invalidDefault') : failure(e)); } finally { setBusy(false); }
  }
  function reset() {
    if (config && !window.confirm(tr('discard'))) return;
    setActive(undefined); setConfig(undefined); setPreview(undefined); setAction(undefined); setError('');
  }
  const open = (id: string) => run(async () => {
    setActive(await api.get('/production/operational-capture/templates/' + id));
    setConfig(undefined); setPreview(undefined); setAction(undefined);
  });
  const save = () => run(async () => {
    if (!config) return;
    const body = payload(config);
    const next = mode === 'create' ? await api.post<Version>('/production/operational-capture/templates', { ...body, code })
      : mode === 'next' ? await api.post<Version>('/production/operational-capture/templates/' + active?.id + '/versions', body)
      : await api.patch<Version>('/production/operational-capture/templates/' + active?.id, { ...body, lockVersion: active?.lockVersion });
    setActive(next); setConfig(undefined); setPreview(undefined); setRefresh(value => value + 1);
  });
  const execute = () => run(async () => {
    if (!active || !action) return;
    const body = { lockVersion: active.lockVersion, reason, effectiveTo: end || undefined, supersedesVersionId: predecessor || undefined };
    const next = await api.post<Version>('/production/operational-capture/templates/' + active.id + '/' + action, body);
    setActive(next); setAction(undefined); setPreview(undefined); setRefresh(value => value + 1);
  });
  if (auth.loading) return <CaptureState busy />;
  if (!allowed) return <CaptureState denied />;
  return <div className="space-y-4">
    <CaptureState busy={busy} error={error} />
    {(!active && !config) && <>
      <form className={SURFACE + ' flex flex-wrap items-end gap-2'} onSubmit={event => { event.preventDefault(); setPage(1); setQuery(search); }}>
        <CaptureInput label={tr('search')} value={search} onChange={event => setSearch(event.target.value)} />
        <Button type="submit" disabled={busy}>{tr('search')}</Button>
        {fields && can('operational-template:create') && <Button type="button" disabled={busy} onClick={() => {
          setMode('create'); setCode(''); setConfig(blank());
        }}>{tr('newTemplate')}</Button>}
      </form>
      <section className={SURFACE + ' space-y-3'}>
        <CaptureTable headers={['code', 'template', 'version', 'status', 'effectiveFrom', 'effectiveTo', 'view'].map(tr)}
          rows={(list?.data ?? []).map(row => [row.template.code, name(row), row.version, tr(row.status),
            shownDate(row.effectiveFrom), shownDate(row.effectiveTo),
            <Button variant="secondary" key={row.id} onClick={() => void open(row.id)}>{tr('view')}</Button>])} />
        {list && <RecordPager page={page} totalPages={list.meta.totalPages} change={setPage} />}
      </section>
    </>}
    {(active || config) && <Button variant="secondary" onClick={reset} disabled={busy}>{tr('back')}</Button>}
    {config && <fieldset disabled={busy} className="space-y-3">
      <ConfigEditor key={mode + (active?.id ?? '')} value={config} change={setConfig} code={code} codeChange={setCode} editableCode={mode === 'create'} />
      <Button onClick={() => void save()} disabled={busy}>{tr('save')}</Button>
    </fieldset>}
    {active && !config && <>
      <section className={SURFACE + ' space-y-3'}>
        <h2 className="font-semibold">{name(active)} · {active.template.code} · {tr('version')} {active.version} · {tr(active.status)}</h2>
        <p>{shownDate(active.effectiveFrom)} – {shownDate(active.effectiveTo)}</p>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" disabled={busy} onClick={() => void run(async () => {
            setPreview(await api.get('/production/operational-capture/templates/' + active.id + '/preview')); setPreviewContent(emptyContent);
          })}>{tr('preview')}</Button>
          {fields && active.status === 'DRAFT' && can('operational-template:manage-draft') && <Button disabled={busy} onClick={() => {
            setMode('edit'); setCode(active.template.code); setConfig(configFrom(active));
          }}>{tr('edit')}</Button>}
          {fields && can('operational-template:create') && <Button variant="secondary" disabled={busy} onClick={() => {
            setMode('create'); setCode(''); setConfig({ ...configFrom(active), effectiveFrom: blank().effectiveFrom, effectiveTo: '' });
          }}>{tr('copyTemplate')}</Button>}
          {fields && can('operational-template:manage-versions') && <Button variant="secondary" disabled={busy} onClick={() => {
            setMode('next'); setCode(active.template.code); setConfig({ ...configFrom(active), effectiveFrom: blank().effectiveFrom, effectiveTo: '' });
          }}>{tr('newVersion')}</Button>}
          {active.status === 'DRAFT' && can('operational-template:activate') && <Button disabled={busy} onClick={() => void run(async () => {
            setVersions((await api.get<Page<Version>>('/production/operational-capture/templates', { params: { limit: 100, search: active.template.code } })).data);
            setAction('activate'); setReason(''); setEnd(''); setPredecessor('');
          })}>{tr('activate')}</Button>}
          {active.status === 'ACTIVE' && can('operational-template:deactivate') && (['deactivate', 'supersede'] as const)
            .filter(item => item !== 'supersede' || can('operational-template:manage-versions')).map(item =>
              <Button key={item} variant="secondary" disabled={busy} onClick={() => {
                setAction(item); setReason(''); setEnd(''); setPredecessor('');
              }}>{tr(item)}</Button>)}
        </div>
      </section>
      {action && <section role="dialog" aria-label={tr(action)} className={SURFACE + ' space-y-3'}>
        <div className={GRID}>
          {action === 'activate' ? <CaptureSelect label={tr('successor')} value={predecessor} placeholder={tr('none')}
            options={versions.filter(row => row.template.id === active.template.id && row.status === 'ACTIVE')
              .map(row => ({ value: row.id, label: name(row) + ' · ' + row.version }))}
            onChange={event => setPredecessor(event.target.value)} />
            : <CaptureInput label={tr('effectiveTo')} type="date" value={end} onChange={event => setEnd(event.target.value)} />}
          <CaptureInput label={tr('reason')} value={reason} onChange={event => setReason(event.target.value)} />
        </div>
        <div className="flex gap-2"><Button disabled={busy || (action !== 'activate' && (!end || !reason.trim()))} onClick={() => void execute()}>{tr('confirm')}</Button>
          <Button variant="secondary" onClick={() => setAction(undefined)}>{tr('cancel')}</Button></div>
      </section>}
      {preview && <CaptureForm key={preview.id} version={preview} context={{}} content={previewContent} change={setPreviewContent} preview />}
      {can('operational-record:import') && <WorkbookImport key={active.id} version={active} error={setError} />}
    </>}
  </div>;
}

export function OperationalTemplates() {
  const { tr } = useCapture();
  const { contextVersion } = useOperationalContext();
  return <div><PageHeader title={tr('templates')} /><TemplatesWorkspace key={contextVersion} /></div>;
}
