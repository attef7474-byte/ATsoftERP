'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api';
import { normalizeApiError } from '@/lib/error-utils';
import { useAuth } from '@/lib/auth-context';
import { useTranslation } from '@/lib/i18n/use-translation';
import { useToast } from '@/components/admin/toast-provider';
import { Button, Card, ConfirmDialog, EmptyState, ErrorState, Input, LoadingState, Modal, PageHeader, Pagination, Select } from '@/components/admin/ui';
import { AlertTriangle, Calculator, Eye, History, RefreshCw, Search } from 'lucide-react';
const S = 'core.performance.daily.';
type AnyRow = Record<string, any>;
const asList = (v: any): any[] => Array.isArray(v) ? v : Array.isArray(v?.data) ? v.data : Array.isArray(v?.items) ? v.items : [];
const todayKey = () => new Date().toISOString().slice(0, 10);
const humanDate = (v?: string | null) => (v ? String(v).slice(0, 10) : '-');
const humanDateTime = (v?: string | null) => { if (!v) return '-'; const d = new Date(v); return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleString(); };
const scoreLabel = (row: AnyRow, t: (k: string, ns?: any, p?: any) => string) => row?.status === 'CALCULATED' && row?.weightedScore != null ? t(S + 'scoreValue', undefined, { score: Number(row.weightedScore).toFixed(2) }) : t(S + 'noScore');
function statusTone(status?: string) {
  switch (String(status || '')) {
    case 'CALCULATED': case 'COMPLETED': return 'bg-emerald-100 text-emerald-800';
    case 'INCOMPLETE': case 'COMPLETED_WITH_ERRORS': case 'SOURCE_CHANGED': return 'bg-amber-100 text-amber-800';
    case 'ERROR': case 'FAILED': return 'bg-red-100 text-red-700';
    case 'RUNNING': return 'bg-blue-100 text-blue-700';
    default: return 'bg-gray-100 text-gray-700';
  }
}
function StatusPill({ value, kind = 'status' }: { value?: string | null; kind?: 'status' | 'run' | 'source' | 'rawStatus' }) {
  const { t } = useTranslation();
  const raw = String(value || '-');
  const key = kind === 'run' ? S + 'runStatus_' + raw : kind === 'source' ? (raw === 'SOURCE_CHANGED' ? S + 'sourceChanged' : S + 'sourceUnchanged') : kind === 'rawStatus' ? S + 'rawStatus_' + raw : S + 'status_' + raw;
  const label = raw === '-' ? '-' : t(key);
  return <span className={`inline-flex px-2 py-0.5 rounded text-xs font-medium ${statusTone(raw)}`}>{label.startsWith(S) ? raw : label}</span>;
}
function JsonBlock({ value }: { value: any }) {
  if (value == null || value === '') return <span className="text-gray-400">-</span>;
  let text = ''; try { text = typeof value === 'string' ? value : JSON.stringify(value, null, 2); } catch { text = String(value); }
  return <pre className="text-xs whitespace-pre-wrap break-all bg-gray-50 border rounded p-2 max-h-48 overflow-auto">{text}</pre>;
}
export default function DailyPerformancePage() {
  const { t, locale } = useTranslation();
  const { showToast } = useToast();
  const { permissions, isSuperAdmin, activeContext } = useAuth();
  const can = useCallback((p: string) => isSuperAdmin || Boolean(permissions?.permissions.includes(p)), [isSuperAdmin, permissions]);
  const canRead = can('performance-result:read');
  const canEvidence = can('performance-evidence:read');
  const canCalculate = can('performance-run:execute');
  const canRecalculate = can('performance-recalculate:execute');

  const [filters, setFilters] = useState({ performanceDate: todayKey(), employeeId: '', departmentId: '', performanceProfileId: '', status: '' });
  const [query, setQuery] = useState(filters);
  const [rows, setRows] = useState<AnyRow[]>([]);
  const [meta, setMeta] = useState({ page: 1, limit: 50, total: 0, totalPages: 0 });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [employees, setEmployees] = useState<AnyRow[]>([]);
  const [departments, setDepartments] = useState<AnyRow[]>([]);
  const [profiles, setProfiles] = useState<AnyRow[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<AnyRow | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [kpis, setKpis] = useState<AnyRow[]>([]);
  const [evidence, setEvidence] = useState<AnyRow[]>([]);
  const [revisions, setRevisions] = useState<AnyRow[]>([]);
  const [sourceStatus, setSourceStatus] = useState<AnyRow | null>(null);
  const [selectedKpi, setSelectedKpi] = useState<AnyRow | null>(null);
  const [calculateOpen, setCalculateOpen] = useState(false);
  const [recalculateOpen, setRecalculateOpen] = useState(false);
  const [running, setRunning] = useState(false);
  const [recalcReason, setRecalcReason] = useState('ADMIN_RECALCULATION');

  const loadLookups = useCallback(async () => {
    try {
      const [empRes, depRes, profRes] = await Promise.all([
        api.get('/production/operational-people', { params: { page: 1, limit: 200, isActive: 'true' } }) as any,
        api.get('/departments', { params: { page: 1, limit: 200 } }) as any,
        api.get('/performance/profiles', { params: { page: 1, limit: 200 } }) as any,
      ]);
      setEmployees(asList(empRes)); setDepartments(asList(depRes)); setProfiles(asList(profRes));
    } catch { /* degrade gracefully */ }
  }, []);

  const fetchRows = useCallback(async (page = 1) => {
    if (!canRead) return;
    setLoading(true); setError(null);
    try {
      const res = await api.get('/performance/daily', { params: { ...query, page, limit: meta.limit } }) as any;
      setRows(res.data || []); setMeta(res.meta || { page, limit: meta.limit, total: 0, totalPages: 0 });
    } catch (e) { setError(normalizeApiError(e, t as any).message); } finally { setLoading(false); }
  }, [canRead, meta.limit, query, t]);

  const fetchDetail = useCallback(async (id: string) => {
    if (!canRead) return;
    setDetailLoading(true);
    try {
      const [d, k, r] = await Promise.all([
        api.get(`/performance/daily/${id}`) as any,
        api.get(`/performance/daily/${id}/kpis`) as any,
        api.get(`/performance/daily/${id}/revisions`) as any,
      ]);
      setDetail(d || null); setKpis(Array.isArray(k) ? k : asList(k)); setRevisions(Array.isArray(r) ? r : asList(r));
      if (canEvidence) { try { const ev = await api.get(`/performance/daily/${id}/evidence`) as any; setEvidence(Array.isArray(ev) ? ev : asList(ev)); } catch { setEvidence([]); } } else setEvidence([]);
      try { const ss = await api.get(`/performance/daily/${id}/source-status`) as any; setSourceStatus(ss || null); } catch { setSourceStatus(null); }
    } catch (e) { showToast(normalizeApiError(e, t as any).message, 'error'); } finally { setDetailLoading(false); }
  }, [canEvidence, canRead, showToast, t]);

  useEffect(() => { loadLookups(); }, [loadLookups]);
  useEffect(() => { fetchRows(1); }, [fetchRows]);
  const openDetail = async (id: string) => { setSelectedId(id); setSelectedKpi(null); await fetchDetail(id); };
  const closeDetail = () => { setSelectedId(null); setDetail(null); setKpis([]); setEvidence([]); setRevisions([]); setSourceStatus(null); setSelectedKpi(null); };
  const newRequestId = () => `web-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  const [lastCalcRequestId, setLastCalcRequestId] = useState<string | null>(null);
  const [staleNotice, setStaleNotice] = useState<string | null>(null);
  const handleRunResponse = async (res: any, fallbackMsgKey: string) => {
    const stale = res?.stale === true || (res?.idempotent === true && res?.stale !== false && String(res?.status) === 'COMPLETED');
    if (stale) {
      setStaleNotice(t(S + 'staleResponseNotice'));
      showToast(t(S + 'staleResponseNotice'), 'info');
      await fetchRows(meta.page);
      if (selectedId) await fetchDetail(selectedId);
      return;
    }
    setStaleNotice(null);
    showToast(t(fallbackMsgKey), 'success');
    await fetchRows(meta.page);
    if (selectedId) await fetchDetail(selectedId);
  };
  const runCalculate = async () => {
    setRunning(true);
    const clientRequestId = newRequestId();
    setLastCalcRequestId(clientRequestId);
    try {
      const res = await api.post('/performance/calculate/daily', { performanceDate: query.performanceDate || todayKey(), clientRequestId }) as any;
      await handleRunResponse(res, S + 'runStarted');
      setCalculateOpen(false);
    } catch (e) { showToast(normalizeApiError(e, t as any).message, 'error'); } finally { setRunning(false); }
  };
  const runRecalculate = async () => {
    if (!selectedId) return;
    setRunning(true);
    const clientRequestId = newRequestId();
    try {
      const res = await api.post('/performance/recalculate/daily', { dailyResultId: selectedId, reason: recalcReason, clientRequestId }) as any;
      await handleRunResponse(res, S + 'recalculationStarted');
      setRecalculateOpen(false);
    } catch (e) { showToast(normalizeApiError(e, t as any).message, 'error'); } finally { setRunning(false); }
  };
  const evidenceForKpi = useMemo(() => selectedKpi ? evidence.filter((e) => String(e.dailyKpiResultId) === String(selectedKpi.id)) : [], [evidence, selectedKpi]);
  const employeeOptions = [{ value: '', label: t(S + 'selectEmployee') }, ...employees.map((e: any) => ({ value: e.id, label: `${e.name || e.code || e.id}${e.code ? ` (${e.code})` : ''}` }))];
  const departmentOptions = [{ value: '', label: t(S + 'selectDepartment') }, ...departments.map((d: any) => ({ value: d.id, label: d.name || d.code || d.id }))];
  const profileOptions = [{ value: '', label: t(S + 'selectProfile') }, ...profiles.map((p: any) => ({ value: p.id, label: p.name || p.code || p.id }))];
  const statusOptions = [{ value: '', label: t(S + 'allStatuses') }, ...['CALCULATED','INCOMPLETE','NOT_APPLICABLE','ERROR','SUPERSEDED'].map((v) => ({ value: v, label: t(S + 'status_' + v) }))];
  const recalcReasons = ['LATE_SOURCE_DATA','CONFIGURATION_CORRECTION','DATA_CORRECTION','ADMIN_RECALCULATION','ENGINE_VERSION_CHANGE'].map((v) => ({ value: v, label: t(S + 'reason_' + v) }));
  if (!canRead) return <div className="p-4"><Card className="p-4 text-sm text-amber-700">{t(S + 'permissionNotice')}</Card></div>;
  return (
    <div className="space-y-4 p-4" dir={locale === 'ar' ? 'rtl' : 'ltr'}>
      <PageHeader title={t(S + 'title')} subtitle={t(S + 'subtitle')} actions={<div className="flex gap-2"><Button variant="secondary" size="sm" onClick={() => fetchRows(meta.page)}><RefreshCw className="h-4 w-4 mr-1" />{t(S + 'refresh')}</Button>{canCalculate && <Button size="sm" onClick={() => setCalculateOpen(true)}><Calculator className="h-4 w-4 mr-1" />{t(S + 'calculate')}</Button>}</div>} />
      {staleNotice && <div className="rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-800 flex gap-2"><AlertTriangle className="h-4 w-4 mt-0.5" /><div>{staleNotice}</div></div>}
      <Card className="p-4 space-y-3">
        <div className="text-sm text-gray-600"><span className="font-medium">{t(S + 'context')}:</span> {activeContext?.companyName || activeContext?.companyCode || '-'} / {activeContext?.branchName || activeContext?.branchCode || '-'}</div>
        <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
          <Input label={t(S + 'performanceDate')} type="date" value={filters.performanceDate} onChange={(e) => setFilters({ ...filters, performanceDate: e.target.value })} />
          <Select label={t(S + 'employee')} value={filters.employeeId} options={employeeOptions} onChange={(e) => setFilters({ ...filters, employeeId: e.target.value })} />
          <Select label={t(S + 'department')} value={filters.departmentId} options={departmentOptions} onChange={(e) => setFilters({ ...filters, departmentId: e.target.value })} />
          <Select label={t(S + 'profile')} value={filters.performanceProfileId} options={profileOptions} onChange={(e) => setFilters({ ...filters, performanceProfileId: e.target.value })} />
          <Select label={t(S + 'status')} value={filters.status} options={statusOptions} onChange={(e) => setFilters({ ...filters, status: e.target.value })} />
        </div>
        <div className="flex gap-2 justify-end">
          <Button variant="secondary" size="sm" onClick={() => { const reset = { performanceDate: todayKey(), employeeId: '', departmentId: '', performanceProfileId: '', status: '' }; setFilters(reset); setQuery(reset); }}>{t(S + 'clear')}</Button>
          <Button size="sm" onClick={() => setQuery(filters)}><Search className="h-4 w-4 mr-1" />{t(S + 'apply')}</Button>
        </div>
      </Card>
      <Card className="p-4">
        <div className="mb-3 text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded p-2">{t(S + 'noRankingNotice')}</div>
        {loading ? <LoadingState message={t(S + 'loading')} /> : error ? <ErrorState message={error} onRetry={() => fetchRows(meta.page)} /> : rows.length === 0 ? <EmptyState message={t(S + 'noData')} /> : (
          <>
            <div className="overflow-x-auto border rounded"><table className="w-full text-sm"><thead><tr className="bg-gray-50 border-b text-left">
              <th className="p-2">{t(S + 'employee')}</th><th className="p-2">{t(S + 'code')}</th><th className="p-2">{t(S + 'department')}</th><th className="p-2">{t(S + 'jobProfile')}</th><th className="p-2">{t(S + 'date')}</th><th className="p-2">{t(S + 'score')}</th><th className="p-2">{t(S + 'completeness')}</th><th className="p-2">{t(S + 'status')}</th><th className="p-2">{t(S + 'calculatedAt')}</th><th className="p-2">{t(S + 'revision')}</th><th className="p-2">{t(S + 'actions')}</th>
            </tr></thead><tbody>
              {rows.map((row) => (<tr key={row.id} className="border-b hover:bg-gray-50">
                <td className="p-2">{row.operationalPerson?.name || '-'}</td><td className="p-2">{row.operationalPerson?.code || '-'}</td><td className="p-2">{row.assignmentSnapshot || '-'}</td><td className="p-2">{row.performanceProfileNameSnapshot || row.performanceProfileCodeSnapshot || '-'}</td><td className="p-2">{humanDate(row.performanceDate)}</td><td className="p-2 font-medium">{scoreLabel(row, t)}</td><td className="p-2">{Number(row.completenessPercent || 0).toFixed(2)}%</td><td className="p-2"><StatusPill value={row.status} /></td><td className="p-2">{humanDateTime(row.calculatedAt)}</td><td className="p-2">{row.revision}</td><td className="p-2"><Button variant="secondary" size="sm" onClick={() => openDetail(row.id)}><Eye className="h-3 w-3 mr-1" />{t(S + 'viewDetail')}</Button></td>
              </tr>))}
            </tbody></table></div>
            <Pagination page={meta.page} totalPages={meta.totalPages} total={meta.total} onPageChange={fetchRows} />
          </>
        )}
      </Card>
      <Modal open={!!selectedId} onClose={closeDetail} title={t(S + 'details')} size="xl">
        {detailLoading ? <LoadingState message={t(S + 'detailLoading')} /> : detail && (
          <div className="space-y-4 max-h-[75vh] overflow-y-auto pr-1">
            {sourceStatus?.status === 'SOURCE_CHANGED' && <div className="rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-800 flex gap-2"><AlertTriangle className="h-4 w-4 mt-0.5" /><div>{t(S + 'sourceChanged')}</div></div>}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-sm">
              <div><div className="text-gray-500">{t(S + 'employee')}</div><div className="font-medium">{detail.operationalPerson?.name || '-'}</div></div>
              <div><div className="text-gray-500">{t(S + 'assignment')}</div><div>{detail.assignmentSnapshot || '-'}</div></div>
              <div><div className="text-gray-500">{t(S + 'profile')}</div><div>{detail.performanceProfileNameSnapshot || detail.performanceProfileCodeSnapshot || t(S + 'noProfileResult')}</div></div>
              <div><div className="text-gray-500">{t(S + 'supervisor')}</div><div>{detail.supervisorNameSnapshot || '-'}</div></div>
              <div><div className="text-gray-500">{t(S + 'date')}</div><div>{humanDate(detail.performanceDate)}</div></div>
              <div><div className="text-gray-500">{t(S + 'status')}</div><div><StatusPill value={detail.status} /></div></div>
              <div><div className="text-gray-500">{t(S + 'score')}</div><div className="font-medium">{scoreLabel(detail, t)}</div></div>
              <div><div className="text-gray-500">{t(S + 'completeness')}</div><div>{Number(detail.completenessPercent || 0).toFixed(2)}%</div></div>
              <div><div className="text-gray-500">{t(S + 'engineVersion')}</div><div>{detail.engineVersion || '-'}</div></div>
              <div><div className="text-gray-500">{t(S + 'calculationVersion')}</div><div>{detail.calculationVersion || '-'}</div></div>
              <div><div className="text-gray-500">{t(S + 'revision')}</div><div>{detail.revision}</div></div>
              <div><div className="text-gray-500">{t(S + 'calculatedAt')}</div><div>{humanDateTime(detail.calculatedAt)}</div></div>
            </div>
            {detail.status !== 'CALCULATED' && <div className="text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded p-2">{detail.status === 'NOT_APPLICABLE' ? t(S + 'notApplicableResult') : t(S + 'scorePending')} {detail.statusReason ? `(${detail.statusReason})` : ''}</div>}
            {detail.errorDetail && <div className="text-sm text-red-700 bg-red-50 border border-red-200 rounded p-2"><span className="font-medium">{t(S + 'errorDetail')}:</span> {detail.errorDetail}</div>}
            <div className="flex flex-wrap gap-2">
              {canRecalculate && detail.isCurrent && <Button variant="secondary" size="sm" onClick={() => setRecalculateOpen(true)}><History className="h-4 w-4 mr-1" />{t(S + 'recalculate')}</Button>}
              <Button variant="secondary" size="sm" onClick={() => selectedId && fetchDetail(selectedId)}><RefreshCw className="h-4 w-4 mr-1" />{t(S + 'sourceStatusCheck')}</Button>
            </div>
            <div>
              <h3 className="font-semibold mb-2">{t(S + 'kpiBreakdown')}</h3>
              <div className="overflow-x-auto border rounded"><table className="w-full text-xs"><thead><tr className="bg-gray-50 border-b text-left"><th className="p-2">{t(S + 'kpi')}</th><th className="p-2">{t(S + 'rawValue')}</th><th className="p-2">{t(S + 'target')}</th><th className="p-2">{t(S + 'kpiScore')}</th><th className="p-2">{t(S + 'weight')}</th><th className="p-2">{t(S + 'contribution')}</th><th className="p-2">{t(S + 'kpiStatus')}</th><th className="p-2">{t(S + 'evidence')}</th></tr></thead><tbody>
                {kpis.map((kpi) => { const target = (() => { try { return kpi.targetSnapshotJson ? JSON.parse(kpi.targetSnapshotJson) : null; } catch { return null; } })();
                  return (<tr key={kpi.id} className="border-b hover:bg-gray-50 cursor-pointer" onClick={() => setSelectedKpi(kpi)}><td className="p-2">{kpi.kpiNameSnapshot || kpi.kpiCodeSnapshot}</td><td className="p-2">{kpi.rawValue ?? '-'} {kpi.measurementUnitSnapshot || ''}</td><td className="p-2">{target?.targetValue ?? '-'}</td><td className="p-2">{kpi.score ?? '-'}</td><td className="p-2">{Number(kpi.weightPercent || 0).toFixed(2)}%</td><td className="p-2">{kpi.weightedContribution ?? '-'}</td><td className="p-2"><StatusPill value={kpi.rawStatus} kind="rawStatus" /></td><td className="p-2">{kpi.evidenceCount ?? 0}</td></tr>);
                })}
                {kpis.length === 0 && <tr><td colSpan={8} className="p-4 text-center text-gray-500">{t('common.noData')}</td></tr>}
              </tbody></table></div>
            </div>            {selectedKpi && (
              <Card className="p-3 space-y-2">
                <div className="flex items-center justify-between"><h4 className="font-semibold">{selectedKpi.kpiNameSnapshot || selectedKpi.kpiCodeSnapshot}</h4><Button variant="ghost" size="sm" onClick={() => setSelectedKpi(null)}>{t(S + 'close')}</Button></div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                  <div><div className="text-gray-500 mb-1">{t(S + 'explanation')}</div><div className="bg-gray-50 border rounded p-2">{selectedKpi.rawExplanation || selectedKpi.explanation || '-'}</div></div>
                  <div><div className="text-gray-500 mb-1">{t(S + 'scoreExplanation')}</div><div className="bg-gray-50 border rounded p-2">{selectedKpi.explanation || '-'}</div></div>
                  <div><div className="text-gray-500 mb-1">{t(S + 'versions')}</div><JsonBlock value={selectedKpi.versionsJson} /></div>
                  <div><div className="text-gray-500 mb-1">{t(S + 'target')}</div><JsonBlock value={selectedKpi.targetSnapshotJson} /></div>
                </div>
                <div><div className="text-gray-500 text-xs mb-1">{t(S + 'evidenceRefs')}</div>
                  {!canEvidence ? <div className="text-xs text-amber-700">{t(S + 'permissionNotice')}</div> : evidenceForKpi.length === 0 ? <div className="text-xs text-gray-500">{t(S + 'noEvidence')}</div> : (
                    <div className="overflow-x-auto border rounded"><table className="w-full text-xs"><thead><tr className="bg-gray-50 border-b"><th className="p-2 text-left">{t(S + 'evidence')}</th><th className="p-2 text-left">{t(S + 'sourceNumber')}</th><th className="p-2 text-left">{t(S + 'occurredAt')}</th><th className="p-2 text-left">{t(S + 'contributionType')}</th></tr></thead><tbody>{evidenceForKpi.map((e) => <tr key={e.id} className="border-b"><td className="p-2">{e.sourceType}</td><td className="p-2">{e.sourceNumber || e.sourceId}</td><td className="p-2">{humanDateTime(e.occurredAt)}</td><td className="p-2">{e.contributionType}</td></tr>)}</tbody></table></div>
                  )}
                </div>
              </Card>
            )}            <div>
              <h3 className="font-semibold mb-2">{t(S + 'revisionHistory')}</h3>
              <div className="overflow-x-auto border rounded"><table className="w-full text-xs"><thead><tr className="bg-gray-50 border-b text-left"><th className="p-2">{t(S + 'revision')}</th><th className="p-2">{t(S + 'status')}</th><th className="p-2">{t(S + 'score')}</th><th className="p-2">{t(S + 'calculatedAt')}</th><th className="p-2">{t(S + 'whyRecalculated')}</th></tr></thead><tbody>
                {revisions.map((r) => <tr key={r.id} className="border-b"><td className="p-2">{r.revision}{r.isCurrent ? ` (${t(S + 'current')})` : ''}</td><td className="p-2"><StatusPill value={r.status} /></td><td className="p-2">{r.weightedScore ?? '-'}</td><td className="p-2">{humanDateTime(r.calculatedAt)}</td><td className="p-2">{r.recalculationReason ? t(S + 'reason_' + r.recalculationReason) : '-'}</td></tr>)}
                {revisions.length === 0 && <tr><td colSpan={5} className="p-4 text-center text-gray-500">{t(S + 'noRevisions')}</td></tr>}
              </tbody></table></div>
            </div>
          </div>
        )}
      </Modal>

      <ConfirmDialog open={calculateOpen} onClose={() => !running && setCalculateOpen(false)} onConfirm={runCalculate} title={t(S + 'confirmCalculate')} message={`${t(S + 'calculateHelp')} ${t(S + 'context')}: ${activeContext?.companyName || '-'} / ${activeContext?.branchName || '-'} - ${query.performanceDate || todayKey()}`} confirmLabel={t(S + 'calculate')} cancelLabel={t('common.cancel')} loading={running} />
      <ConfirmDialog open={recalculateOpen} onClose={() => !running && setRecalculateOpen(false)} onConfirm={runRecalculate} title={t(S + 'confirmRecalculate')} message={t(S + 'recalcWarning')} confirmLabel={t(S + 'recalculate')} cancelLabel={t('common.cancel')} loading={running} variant="danger">
        <div className="mb-4"><Select label={t(S + 'recalculationReason')} value={recalcReason} options={recalcReasons} onChange={(e) => setRecalcReason(e.target.value)} /></div>
      </ConfirmDialog>
    </div>
  );
}