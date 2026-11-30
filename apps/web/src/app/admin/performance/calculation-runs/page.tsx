'use client';

import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { normalizeApiError } from '@/lib/error-utils';
import { useAuth } from '@/lib/auth-context';
import { useTranslation } from '@/lib/i18n/use-translation';
import { useToast } from '@/components/admin/toast-provider';
import { Button, Card, ConfirmDialog, EmptyState, ErrorState, Input, LoadingState, Modal, PageHeader, Pagination, Select } from '@/components/admin/ui';
import { Eye, Play, RefreshCw, Search } from 'lucide-react';

const S = 'core.performance.daily.';
type AnyRow = Record<string, any>;
const todayKey = () => new Date().toISOString().slice(0, 10);
const humanDateTime = (v?: string | null) => { if (!v) return '-'; const d = new Date(v); return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleString(); };
function statusTone(status?: string) {
  switch (String(status || '')) {
    case 'COMPLETED': case 'CALCULATED': return 'bg-emerald-100 text-emerald-800';
    case 'COMPLETED_WITH_ERRORS': case 'INCOMPLETE': return 'bg-amber-100 text-amber-800';
    case 'FAILED': case 'ERROR': return 'bg-red-100 text-red-700';
    case 'RUNNING': return 'bg-blue-100 text-blue-700';
    default: return 'bg-gray-100 text-gray-700';
  }
}
function Pill({ value, prefix }: { value?: string | null; prefix: string }) {
  const { t } = useTranslation();
  const raw = String(value || '-');
  const label = raw === '-' ? '-' : t(prefix + raw);
  return <span className={`inline-flex px-2 py-0.5 rounded text-xs font-medium ${statusTone(raw)}`}>{label.startsWith(prefix) ? raw : label}</span>;
}
export default function CalculationRunsPage() {
  const { t, locale } = useTranslation();
  const { showToast } = useToast();
  const { permissions, isSuperAdmin, activeContext } = useAuth();
  const can = useCallback((p: string) => isSuperAdmin || Boolean(permissions?.permissions.includes(p)), [isSuperAdmin, permissions]);
  const canRead = can('performance-run:read');
  const canExecute = can('performance-run:execute');
  const canBackfill = can('performance-backfill:execute');

  const [filters, setFilters] = useState({ performanceDate: '', status: '', triggerType: '' });
  const [query, setQuery] = useState(filters);
  const [rows, setRows] = useState<AnyRow[]>([]);
  const [meta, setMeta] = useState({ page: 1, limit: 50, total: 0, totalPages: 0 });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<AnyRow | null>(null);
  const [calcOpen, setCalcOpen] = useState(false);
  const [backfillOpen, setBackfillOpen] = useState(false);
  const [running, setRunning] = useState(false);
  const [calcDate, setCalcDate] = useState(todayKey());
  const [backfill, setBackfill] = useState({ dateFrom: todayKey(), dateTo: todayKey(), reason: 'ADMIN_RECALCULATION' });

  const fetchRows = useCallback(async (page = 1) => {
    if (!canRead) return;
    setLoading(true); setError(null);
    try {
      const res = await api.get('/performance/calculation-runs', { params: { ...query, page, limit: meta.limit } }) as any;
      setRows(res.data || []); setMeta(res.meta || { page, limit: meta.limit, total: 0, totalPages: 0 });
    } catch (e) { setError(normalizeApiError(e, t as any).message); } finally { setLoading(false); }
  }, [canRead, meta.limit, query, t]);
  useEffect(() => { fetchRows(1); }, [fetchRows]);

  const openDetail = async (id: string) => {
    try { const d = await api.get(`/performance/calculation-runs/${id}`) as any; setSelected(d); } catch (e) { showToast(normalizeApiError(e, t as any).message, 'error'); }
  };
  const runCalculate = async () => {
    setRunning(true);
    try { await api.post('/performance/calculate/daily', { performanceDate: calcDate }); showToast(t(S + 'runStarted'), 'success'); setCalcOpen(false); await fetchRows(1); }
    catch (e) { showToast(normalizeApiError(e, t as any).message, 'error'); } finally { setRunning(false); }
  };
  const runBackfill = async () => {
    setRunning(true);
    try { await api.post('/performance/backfill/daily', backfill); showToast(t(S + 'runStarted'), 'success'); setBackfillOpen(false); await fetchRows(1); }
    catch (e) { showToast(normalizeApiError(e, t as any).message, 'error'); } finally { setRunning(false); }
  };

  const statusOptions = [{ value: '', label: t(S + 'allStatuses') }, ...['PENDING','RUNNING','COMPLETED','COMPLETED_WITH_ERRORS','FAILED'].map((v) => ({ value: v, label: t(S + 'runStatus_' + v) }))];
  const triggerOptions = [{ value: '', label: t(S + 'allStatuses') }, ...['SCHEDULED','MANUAL','RECALCULATION','BACKFILL'].map((v) => ({ value: v, label: t(S + 'trigger_' + v) }))];
  const reasons = ['LATE_SOURCE_DATA','CONFIGURATION_CORRECTION','DATA_CORRECTION','ADMIN_RECALCULATION','ENGINE_VERSION_CHANGE'].map((v) => ({ value: v, label: t(S + 'reason_' + v) }));
  if (!canRead) return <div className="p-4"><Card className="p-4 text-sm text-amber-700">{t(S + 'permissionNotice')}</Card></div>;
  return (
    <div className="space-y-4 p-4" dir={locale === 'ar' ? 'rtl' : 'ltr'}>
      <PageHeader title={t(S + 'calculationRuns')} subtitle={t(S + 'subtitle')} actions={<div className="flex gap-2"><Button variant="secondary" size="sm" onClick={() => fetchRows(meta.page)}><RefreshCw className="h-4 w-4 mr-1" />{t(S + 'refresh')}</Button>{canExecute && <Button size="sm" onClick={() => setCalcOpen(true)}><Play className="h-4 w-4 mr-1" />{t(S + 'calculate')}</Button>}{canBackfill && <Button variant="secondary" size="sm" onClick={() => setBackfillOpen(true)}>{t(S + 'backfill')}</Button>}</div>} />
      <Card className="p-4 space-y-3">
        <div className="text-sm text-gray-600"><span className="font-medium">{t(S + 'context')}:</span> {activeContext?.companyName || '-'} / {activeContext?.branchName || '-'}</div>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          <Input label={t(S + 'performanceDate')} type="date" value={filters.performanceDate} onChange={(e) => setFilters({ ...filters, performanceDate: e.target.value })} />
          <Select label={t(S + 'status')} value={filters.status} options={statusOptions} onChange={(e) => setFilters({ ...filters, status: e.target.value })} />
          <Select label={t(S + 'trigger')} value={filters.triggerType} options={triggerOptions} onChange={(e) => setFilters({ ...filters, triggerType: e.target.value })} />
          <div className="flex items-end gap-2"><Button variant="secondary" size="sm" onClick={() => { const r = { performanceDate: '', status: '', triggerType: '' }; setFilters(r); setQuery(r); }}>{t(S + 'clear')}</Button><Button size="sm" onClick={() => setQuery(filters)}><Search className="h-4 w-4 mr-1" />{t(S + 'apply')}</Button></div>
        </div>
      </Card>
      <Card className="p-4">
        {loading ? <LoadingState message={t(S + 'loading')} /> : error ? <ErrorState message={error} onRetry={() => fetchRows(meta.page)} /> : rows.length === 0 ? <EmptyState message={t(S + 'noData')} /> : (
          <>
            <div className="overflow-x-auto border rounded"><table className="w-full text-sm"><thead><tr className="bg-gray-50 border-b text-left">
              <th className="p-2">{t(S + 'runId')}</th><th className="p-2">{t(S + 'date')}</th><th className="p-2">{t(S + 'trigger')}</th><th className="p-2">{t(S + 'status')}</th><th className="p-2">{t(S + 'eligible')}</th><th className="p-2">{t(S + 'calculatedCount')}</th><th className="p-2">{t(S + 'incompleteCount')}</th><th className="p-2">{t(S + 'failedCount')}</th><th className="p-2">{t(S + 'unchangedCount')}</th><th className="p-2">{t(S + 'calculatedAt')}</th><th className="p-2">{t(S + 'actions')}</th>
            </tr></thead><tbody>
              {rows.map((r) => (<tr key={r.id} className="border-b hover:bg-gray-50">
                <td className="p-2 font-mono text-xs">{String(r.id).slice(0, 8)}</td><td className="p-2">{String(r.performanceDate || '').slice(0, 10)}</td><td className="p-2"><Pill value={r.triggerType} prefix={S + 'trigger_'} /></td><td className="p-2"><Pill value={r.status} prefix={S + 'runStatus_'} /></td><td className="p-2">{r.eligibleEmployees ?? 0}</td><td className="p-2">{r.calculated ?? 0}</td><td className="p-2">{r.incomplete ?? 0}</td><td className="p-2">{r.failed ?? 0}</td><td className="p-2">{r.unchanged ?? 0}</td><td className="p-2">{humanDateTime(r.completedAt || r.startedAt || r.createdAt)}</td><td className="p-2"><Button variant="secondary" size="sm" onClick={() => openDetail(r.id)}><Eye className="h-3 w-3 mr-1" />{t(S + 'viewDetail')}</Button></td>
              </tr>))}
            </tbody></table></div>
            <Pagination page={meta.page} totalPages={meta.totalPages} total={meta.total} onPageChange={fetchRows} />
          </>
        )}
      </Card>
      <Modal open={!!selected} onClose={() => setSelected(null)} title={t(S + 'calculationRuns')} size="lg">
        {selected && (
          <div className="space-y-3 text-sm">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div><div className="text-gray-500">{t(S + 'runId')}</div><div className="font-mono text-xs break-all">{selected.id}</div></div>
              <div><div className="text-gray-500">{t(S + 'date')}</div><div>{String(selected.performanceDate || '').slice(0,10)}</div></div>
              <div><div className="text-gray-500">{t(S + 'trigger')}</div><div><Pill value={selected.triggerType} prefix={S + 'trigger_'} /></div></div>
              <div><div className="text-gray-500">{t(S + 'status')}</div><div><Pill value={selected.status} prefix={S + 'runStatus_'} /></div></div>
              <div><div className="text-gray-500">{t(S + 'eligible')}</div><div>{selected.eligibleEmployees ?? 0}</div></div>
              <div><div className="text-gray-500">{t(S + 'calculatedCount')}</div><div>{selected.calculated ?? 0}</div></div>
              <div><div className="text-gray-500">{t(S + 'incompleteCount')}</div><div>{selected.incomplete ?? 0}</div></div>
              <div><div className="text-gray-500">{t(S + 'failedCount')}</div><div>{selected.failed ?? 0}</div></div>
              <div><div className="text-gray-500">{t(S + 'unchangedCount')}</div><div>{selected.unchanged ?? 0}</div></div>
              <div><div className="text-gray-500">{t(S + 'sourceChangedCount')}</div><div>{selected.sourceChanged ?? 0}</div></div>
              <div><div className="text-gray-500">{t(S + 'calculatedAt')}</div><div>{humanDateTime(selected.startedAt)}</div></div>
              <div><div className="text-gray-500">{t(S + 'calculatedAt')}</div><div>{humanDateTime(selected.completedAt)}</div></div>
            </div>
            {selected.errorSummary && <div className="text-red-700 bg-red-50 border border-red-200 rounded p-2 text-xs whitespace-pre-wrap">{selected.errorSummary}</div>}
          </div>
        )}
      </Modal>

      <ConfirmDialog open={calcOpen} onClose={() => !running && setCalcOpen(false)} onConfirm={runCalculate} title={t(S + 'confirmCalculate')} message={t(S + 'calculateHelp')} confirmLabel={t(S + 'calculate')} cancelLabel={t('common.cancel')} loading={running}>
        <div className="mb-4"><Input label={t(S + 'performanceDate')} type="date" value={calcDate} onChange={(e) => setCalcDate(e.target.value)} /></div>
      </ConfirmDialog>
      <ConfirmDialog open={backfillOpen} onClose={() => !running && setBackfillOpen(false)} onConfirm={runBackfill} title={t(S + 'backfill')} message={t(S + 'backfillSafety')} confirmLabel={t(S + 'backfill')} cancelLabel={t('common.cancel')} loading={running} variant="danger">
        <div className="mb-4 space-y-3">
          <Input label={t(S + 'backfillFrom')} type="date" value={backfill.dateFrom} onChange={(e) => setBackfill({ ...backfill, dateFrom: e.target.value })} />
          <Input label={t(S + 'backfillTo')} type="date" value={backfill.dateTo} onChange={(e) => setBackfill({ ...backfill, dateTo: e.target.value })} />
          <Select label={t(S + 'recalculationReason')} value={backfill.reason} options={reasons} onChange={(e) => setBackfill({ ...backfill, reason: e.target.value })} />
        </div>
      </ConfirmDialog>
    </div>
  );
}