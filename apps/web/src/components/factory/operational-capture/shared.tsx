'use client';

import React, { useId, useMemo } from 'react';
import { useAuth } from '../../../lib/auth-context';
import { useTranslation } from '../../../lib/i18n/use-translation';
import { isResolvedTranslation } from '../../../lib/i18n/translation-core';
import { api, RequestOptions } from '../../../lib/api';
import { itemTypeLabel } from '../../../lib/product-item-type';
import { F9Lookup } from '../../f9/F9Lookup';
import { LookupAdapter } from '../../f9/types';
import { AlertBanner, Button, Input, LoadingState, Select } from '../../admin/ui';

export const CAPTURE = '/production/operational-capture';
export const FIELDS = ['DECIMAL', 'INTEGER', 'TEXT', 'BOOLEAN', 'SELECT', 'MULTI_SELECT', 'DATE', 'TIME', 'DATETIME'] as const;
export const STATUSES = ['DRAFT', 'SUBMITTED', 'APPROVED', 'LOCKED', 'RETURNED', 'REJECTED'];
export const RESULTS = ['PASS', 'FAIL', 'GOOD', 'ACCEPTABLE', 'POOR'];
export const CONDITIONS = ['PRODUCT', 'NO_PRODUCT', 'RUN', 'NO_RUN'];
export type Scalar = string | boolean | string[];
export type Ref = { id: string; code: string; name: string; nameAr?: string; nameEn?: string };
export type Named = { code: string; nameAr: string; nameEn: string; displayOrder?: number };
export type Option = Named & { enabled?: boolean };
export type Field = Option & {
  kind: typeof FIELDS[number]; unitId?: string | null; unitCode?: string | null; unitLabel?: string | null; required?: boolean;
  hardMin?: string | null; hardMax?: string | null; normalMin?: string | null; normalMax?: string | null; precision?: number;
  textLength?: number; defaultJson?: string | null; defaultValue?: Scalar; exceptionRequired?: boolean; description?: string | null;
  helpAr?: string | null; helpEn?: string | null; condition?: string | null; options: Option[]; isQuality?: boolean;
};
export type Section = Option & { condition?: string | null; fields: Field[] };
export type Counter = Named & { unitId: string; unitCode?: string; unitLabel?: string; kind: string; mode: string; precision?: number;
  allowReset?: boolean; rolloverAt?: string | null; ceilingCode?: string | null };
export type Config = {
  nameAr: string; nameEn: string; description?: string | null; categoryId: string; departmentId?: string | null;
  machineId?: string | null; lineId?: string | null; machineCategoryId?: string | null;
  effectiveFrom: string; effectiveTo?: string | null; displayOrder?: number; sections: Section[]; counters: Counter[];
};
export type Version = Config & { id: string; version: number; status: string; lockVersion: number; scopeKey: string; template: { id: string; code: string } };
export type Page<T> = { data: T[]; meta: { page: number; limit: number; total: number; totalPages: number } };
export type SelectionContext = {
  categoryId: string; machineId?: string; lineId?: string; departmentId?: string; productId?: string; runId?: string;
  shiftId?: string; operatorId?: string; observedAt?: string;
};
export type ContextSnapshot = {
  company: Ref; branch: Ref; category: Ref; machine?: Ref; line?: Ref; department?: Ref; product?: Ref & { itemType?: string | null }; run?: Ref; shift?: Ref; operator?: Ref;
  recorder: { id: string; name: string }; timezone: string; packaging?: { packagingType: string; netWeight?: string | null; unit?: { code: string } | null } | null;
};
export type Resolved = { context: SelectionContext & { productionDate: string; shiftDate?: string; observedAt: string; snapshot: ContextSnapshot }; version: Version };
export type FieldReading = { code: string; value: Scalar; exceptionReason?: string | null; result?: string | null; observedAt?: string | null; inspectionId?: string | null };
export type Material = { productId: string; unitId: string; quantity: string; batch?: string | null; lot?: string | null; notes?: string | null;
  quality?: string | null; issueLineId?: string | null; generalIssueLineId?: string | null };
export type Downtime = { reasonId: string; startedAt: string; endedAt?: string | null; notes?: string | null; machineId?: string | null;
  logId?: string | null; segmentId?: string | null; maintenanceRequestId?: string | null };
export type CounterReading = { code: string; opening?: string | null; closing: string; openedAt?: string | null; closedAt?: string | null;
  exception?: string | null; exceptionReason?: string | null; outputEventId?: string | null };
export type RecordContent = { values: FieldReading[]; materials: Material[]; downtime: Downtime[]; readings: CounterReading[]; batch?: string | null; notes?: string | null };
export type RecordRow = { record: { id: string; recordNumber: string }; context: ContextSnapshot; status: string; revision: number; lockVersion: number;
  productionDate: string; observedAt: string; recordedAt: string; recordedById: string; submittedById?: string; reviewedById?: string;
  reviewerName?: string; reviewedAt?: string; reviewNotes?: string; lockedAt?: string; correctionReason?: string; shiftDate?: string;
  version: Pick<Version, 'id' | 'version' | 'nameAr' | 'nameEn' | 'template'> };
export type RecordDetail = RecordRow & Omit<RecordContent, 'values' | 'readings' | 'downtime' | 'materials'> & {
  version: Version;
  values: Array<FieldReading & { abnormal: boolean; options: Option[]; inspection?: { inspectionNumber: string } }>;
  materials: Array<Material & { itemCode: string; itemName: string; unitCode: string; baseQuantity?: string; baseUnitCode?: string }>;
  downtime: Array<Downtime & { reasonAr: string; reasonEn: string; durationMinutes?: string; request?: { requestNumber: string } }>;
  readings: Array<Omit<CounterReading, 'code'> & { counter: Counter; difference?: string | null }>;
};

export function useCapture() {
  const { t, locale } = useTranslation();
  const auth = useAuth();
  function tr(key: string) { const lookup = 'operationalCapture.' + key; return t(lookup); }
  function failure(error: unknown) {
    const key = (error as { messageKey?: string })?.messageKey;
    if (key) {
      const message = t(key === 'operationalCapture.date' ? 'operationalCapture.dateValidation' :
        key === 'operationalCapture.counter' ? 'operationalCapture.counterValidation' : key);
      if (isResolvedTranslation(message, key)) return message;
    }
    return tr('invalid');
  }
  return { tr, locale, failure, auth, productType: (value?: string | null) => itemTypeLabel(value, t), name: (value: { nameAr: string; nameEn: string }) => locale === 'ar' ? value.nameAr : value.nameEn,
    can: (permission: string) => auth.isSuperAdmin || Boolean(auth.permissions?.permissions.includes(permission)) };
}

export function CaptureInput(props: React.ComponentProps<typeof Input>) {
  const id = useId();
  return <Input {...props} id={props.id ?? id} />;
}

export function CaptureSelect(props: React.ComponentProps<typeof Select>) {
  const id = useId();
  return <Select {...props} id={props.id ?? id} />;
}

export function targetWeight(snapshot: ContextSnapshot) {
  const configuration = snapshot.packaging;
  if (configuration?.netWeight == null) return null;
  return [configuration.netWeight, configuration.unit?.code].filter(Boolean).join(' ');
}

export function CaptureReference({ kind, label, value, change, disabled }: {
  kind: string; label: string; value?: string | null; change: (id: string) => void; disabled?: boolean;
}) {
  const { tr, locale } = useCapture();
  const id = useId();
  const adapter = useMemo<LookupAdapter<Ref>>(() => ({
    endpoint: '/production/operational-capture/references', detailEndpoint: '/production/operational-capture/references', detailFilters: true,
    displayLabel: item => item.code + ' · ' + (locale === 'ar' ? item.nameAr ?? item.name : item.nameEn ?? item.name),
    searchFields: ['code', 'name'],
    columns: [{ key: 'code', header: tr('code') }, { key: 'name', header: tr('description'),
      render: item => locale === 'ar' ? item.nameAr ?? item.name : item.nameEn ?? item.name }],
  }), [locale]);
  return <F9Lookup id={id} label={label} value={value ?? ''} disabled={disabled} onChange={change} adapter={adapter} filters={{ kind }} />;
}

export function EnumSelect({ label, value, options, change, disabled }: {
  label: string; value?: string | null; options: readonly string[]; change: (value: string) => void; disabled?: boolean;
}) {
  const { tr } = useCapture();
  return <CaptureSelect label={label} value={value ?? ''} placeholder={tr('select')} disabled={disabled}
    options={options.map(option => ({ value: option, label: tr(option) }))} onChange={event => change(event.target.value)} />;
}

export function CaptureState({ busy, error, denied }: { busy?: boolean; error?: string; denied?: boolean }) {
  const { tr } = useCapture();
  if (denied) return <AlertBanner type="warning" message={tr('accessDenied')} />;
  return <>{error && <AlertBanner type="error" message={error} />}{busy && <LoadingState />}</>;
}
export const SURFACE = 'rounded-lg border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800';
export const GRID = 'grid gap-3 sm:grid-cols-2 xl:grid-cols-4';

export async function saveDownload(path: string, name: string, params?: RequestOptions['params']) {
  const blob = await api.download(path, undefined, { params });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function utcInput(value?: string | null) { return value?.slice(0, 16) ?? ''; }
export function utcTimestamp(value: string) { return value ? value + (value.length === 16 ? ':00Z' : 'Z') : ''; }
export function shownDate(value?: string | null) { return value?.slice(0, 10) ?? '—'; }

export function TimeField({ label, value, change }: { label: string; value?: string | null; change: (value: string) => void }) {
  return <CaptureInput label={label + ' (UTC)'} type="datetime-local" value={utcInput(value)} onChange={event => change(utcTimestamp(event.target.value))} />;
}

export function RecordPager({ page, totalPages, change }: { page: number; totalPages: number; change: (value: number) => void }) {
  const { tr } = useCapture();
  return <div className="flex items-center gap-2">
    <Button variant="secondary" disabled={page <= 1} onClick={() => change(page - 1)}>{tr('previous')}</Button>
    <span>{page} / {Math.max(1, totalPages)}</span>
    <Button variant="secondary" disabled={page >= totalPages} onClick={() => change(page + 1)}>{tr('next')}</Button>
  </div>;
}
