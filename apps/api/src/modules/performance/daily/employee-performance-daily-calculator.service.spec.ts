import { EmployeeDailyPerformanceCalculator } from './employee-performance-daily-calculator.service';
import { dailyIdentityHash } from './performance-daily.util';

const ctx: any = { companyId: 'c1', branchId: 'b1' };
const baseInput: any = {
  ctx, dateKey: '2026-11-25', runId: 'run1', operationalPersonId: 'e1', triggerType: 'MANUAL', userId: 'u1',
};

function completeSimulation() {
  return {
    status: 'PREVIEW', provisionalTotal: 88.5, completenessPercent: 100,
    readiness: { status: 'READY_FOR_SCORING' }, sourceErrors: [],
    performanceProfile: { id: 'p1', code: 'OPS', name: 'Operator' },
    kpis: [{
      kpi: { id: 'k1', code: 'PROD_GOOD_OUTPUT', name: 'Good output', nameAr: null, nameEn: 'Good output', domain: 'PRODUCTION', measurementUnit: 'UNIT', direction: 'HIGHER_IS_BETTER' },
      rawStatus: 'CALCULABLE', rawValue: 90, numerator: 90, denominator: 100,
      weightPercent: '100', isRequired: true, isInformational: false,
      score: 88.5, scoreStatus: 'CALCULABLE', weightedContribution: 88.5,
      evidenceCount: 1,
      evidence: [{ sourceType: 'ProductionRun', sourceId: 'r1', sourceNumber: 'PR-1', occurredAt: '2026-11-25T10:00:00.000Z', contribution: { good: 90 }, context: { line: 'L1' } }],
      excluded: { count: 1, reasons: { missingTimestamp: 1 } },
      versions: { kpiCalculationVersion: 2, scoringRuleVersion: 3, targetRevision: 4, weightRevision: 5 },
      explanation: 'Rule explanation', rawExplanation: '2 runs aggregated',
      target: { targetValue: '100' }, targetEvidence: { matched: 1 }, scoringRule: { scoringMode: 'CAPPED_RATIO' },
    }],
  };
}

function setup(simulation: any, existingResult: any = null) {
  const prisma: any = {
    employeePerformanceDailyResult: {
      findFirst: jest.fn().mockResolvedValue(existingResult),
      update: jest.fn().mockResolvedValue({}),
      create: jest.fn().mockImplementation(async ({ data }: any) => ({ id: 'd1', revision: data.revision, status: data.status, sourceFingerprint: data.sourceFingerprint })),
    },
    employeePerformanceDailyKpiResult: { create: jest.fn().mockResolvedValue({ id: 'kpirow1' }) },
    employeePerformanceEvidenceReference: { createMany: jest.fn().mockResolvedValue({ count: 1 }) },
    systemSetting: { findUnique: jest.fn().mockResolvedValue(null) },
    performanceCalculationRun: { findFirst: jest.fn().mockResolvedValue({ id: 'run1' }) },
  };
  const scoring: any = { simulate: jest.fn().mockResolvedValue(simulation) };
  const service = new EmployeeDailyPerformanceCalculator(prisma, scoring);
  return { service, prisma, scoring, tx: prisma };
}

describe('EmployeeDailyPerformanceCalculator', () => {
  it('persists header + KPI snapshot + evidence atomically with full traceability', async () => {
    const { service, prisma, scoring, tx } = setup(completeSimulation());
    const outcome = await service.calculateWithinTransaction(tx, baseInput);
    expect(outcome).toMatchObject({ outcome: 'CALCULATED', resultId: 'd1', revision: 1, status: 'CALCULATED' });
    const simulateArgs = scoring.simulate.mock.calls[0][0];
    expect(simulateArgs).toMatchObject({ operationalPersonId: 'e1', evidenceLimit: 100000, collectAllEvidence: true, businessTimezone: 'UTC' });
    expect(typeof simulateArgs.evidenceSink.push).toBe('function');
    expect(typeof simulateArgs.evidenceSink.abort).toBe('function');
    expect(scoring.simulate).toHaveBeenCalledWith(simulateArgs, ctx, expect.anything());
    const header = prisma.employeePerformanceDailyResult.create.mock.calls[0][0].data;
    expect(header.identityHash).toBe(dailyIdentityHash(ctx, 'e1', '2026-11-25'));
    expect(header.status).toBe('CALCULATED');
    expect(header.weightedScore.toString()).toBe('88.5');
    expect(header.completenessPercent.toString()).toBe('100');
    expect(header.engineVersion).toBe('PERF-DAILY-1.0.0');
    expect(header.performanceProfileCodeSnapshot).toBe('OPS');
    expect(header.sourceFingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(header.kpiResults).toBeUndefined();
    const kpi = prisma.employeePerformanceDailyKpiResult.create.mock.calls[0][0].data;
    expect(kpi.dailyResultId).toBe('d1');
    expect(kpi.rawStatus).toBe('CALCULABLE');
    expect(kpi.exclusionReasonsJson).toContain('missingTimestamp');
    expect(kpi.rawCalculationVersion).toBe('2');
    expect(kpi.targetResolutionJson).toContain('matched');
    expect(kpi.evidence).toBeUndefined(); // evidence persisted via bounded createMany batches, not nested create
    const evidenceCreateMany = prisma.employeePerformanceEvidenceReference.createMany.mock.calls;
    expect(evidenceCreateMany.length).toBeGreaterThan(0);
    const evidenceRows = evidenceCreateMany.flatMap((c: any[]) => c[0].data);
    expect(evidenceRows).toEqual([expect.objectContaining({ dailyResultId: 'd1', dailyKpiResultId: 'kpirow1', sourceId: 'r1', sourceNumber: 'PR-1', contributionType: 'RAW_CONTRIBUTION' })]);
    expect(evidenceRows[0].contributionValueJson).toContain('good');
    expect(evidenceRows[0].contextJson).toContain('L1');
  });

  it('persists data-quality issues such as evidenceHardMaxExceeded in KPI exclusion reasons', async () => {
    const sim: any = completeSimulation();
    sim.status = 'INCOMPLETE';
    sim.provisionalTotal = null;
    sim.completenessPercent = 0;
    sim.kpis[0].rawStatus = 'SOURCE_UNAVAILABLE';
    sim.kpis[0].score = null;
    sim.kpis[0].weightedContribution = null;
    sim.kpis[0].evidence = [];
    sim.kpis[0].dataQuality = { issues: ['evidenceHardMaxExceeded'], notes: [] };
    const { service, prisma, tx } = setup(sim);
    const outcome = await service.calculateWithinTransaction(tx, baseInput);
    expect(outcome.status).toBe('INCOMPLETE');
    const header = prisma.employeePerformanceDailyResult.create.mock.calls[0][0].data;
    expect(header.statusReason).toBe('EVIDENCE_INCOMPLETE_OR_TRUNCATED');
    const kpi = prisma.employeePerformanceDailyKpiResult.create.mock.calls[0][0].data;
    expect(kpi.exclusionReasonsJson).toContain('evidenceHardMaxExceeded');
  });
  it('persists all sink-streamed evidence rows, not only the display sample', async () => {
    const simulation: any = completeSimulation();
    const sinkEvidence = [1, 2, 3].map((i) => ({ sourceType: 'ProductionRun', sourceId: `r${i}`, sourceNumber: `PR-${i}`, occurredAt: '2026-11-25T10:00:00.000Z', contribution: { value: i }, context: { line: 'L1' } }));
    const { service, prisma, scoring, tx } = setup(simulation);
    scoring.simulate.mockImplementation(async (dto: any) => {
      await dto.evidenceSink.push(sinkEvidence.slice(0, 2), { kpiCode: 'PROD_GOOD_OUTPUT' });
      await dto.evidenceSink.push(sinkEvidence.slice(2), { kpiCode: 'PROD_GOOD_OUTPUT' });
      return simulation;
    });
    await service.calculateWithinTransaction(tx, baseInput);
    const rows = prisma.employeePerformanceEvidenceReference.createMany.mock.calls.flatMap((c: any[]) => c[0].data);
    expect(rows.map((r: any) => r.sourceId)).toEqual(['r1', 'r2', 'r3']);
    expect(rows.every((r: any) => r.dailyResultId === 'd1' && r.dailyKpiResultId === 'kpirow1')).toBe(true);
  });

  it('never assigns a score to incomplete data', async () => {
    const sim: any = completeSimulation();
    sim.status = 'INCOMPLETE';
    sim.provisionalTotal = null;
    sim.completenessPercent = 0;
    sim.kpis[0].rawStatus = 'INSUFFICIENT_DATA';
    sim.kpis[0].score = null;
    sim.kpis[0].weightedContribution = null;
    sim.kpis[0].evidence = [];
    const { service, prisma, tx } = setup(sim);
    const outcome = await service.calculateWithinTransaction(tx, baseInput);
    expect(outcome.status).toBe('INCOMPLETE');
    const header = prisma.employeePerformanceDailyResult.create.mock.calls[0][0].data;
    expect(header.weightedScore).toBeNull();
    expect(header.missingKpiCount).toBe(1);
  });

  it('marks real source adapter errors as ERROR and allows a retry revision', async () => {
    const sim: any = completeSimulation();
    sim.sourceErrors = [{ kpiId: 'k1', code: 'PROD_GOOD_OUTPUT', message: 'adapter exploded' }];
    const { service, prisma, tx, scoring } = setup(sim);
    const first = await service.calculateWithinTransaction(tx, baseInput);
    expect(first.outcome).toBe('ERROR');
    const header = prisma.employeePerformanceDailyResult.create.mock.calls[0][0].data;
    expect(header.status).toBe('ERROR');
    expect(header.weightedScore).toBeNull();

    const existing = { id: 'd1', revision: 1, sourceFingerprint: header.sourceFingerprint, status: 'ERROR' };
    prisma.employeePerformanceDailyResult.findFirst.mockResolvedValue(existing);
    scoring.simulate.mockResolvedValue(completeSimulation());
    prisma.employeePerformanceDailyResult.create.mockImplementation(async ({ data }: any) => ({ id: 'd2', revision: data.revision, status: data.status, sourceFingerprint: data.sourceFingerprint }));
    const retry = await service.calculateWithinTransaction(tx, { ...baseInput, triggerType: 'MANUAL' });
    expect(retry.outcome).toBe('CALCULATED');
    expect(prisma.employeePerformanceDailyResult.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'd1' }, data: expect.objectContaining({ isCurrent: false, status: 'SUPERSEDED' }) }));
    const retryHeader = prisma.employeePerformanceDailyResult.create.mock.calls[1][0].data;
    expect(retryHeader.revision).toBe(2);
    expect(retryHeader.supersedesId).toBe('d1');
  });

  it('is idempotent for identical reruns and requires explicit recalculation on changed source', async () => {
    const sim: any = completeSimulation();
    const first = setup(sim);
    await first.service.calculateWithinTransaction(first.tx, baseInput);
    const fingerprint = first.prisma.employeePerformanceDailyResult.create.mock.calls[0][0].data.sourceFingerprint;

    const same = setup(sim, { id: 'd1', revision: 1, sourceFingerprint: fingerprint, status: 'CALCULATED' });
    const unchanged = await same.service.calculateWithinTransaction(same.tx, baseInput);
    expect(unchanged.outcome).toBe('UNCHANGED');
    expect(same.prisma.employeePerformanceDailyResult.create).not.toHaveBeenCalled();

    const changedSim = completeSimulation();
    changedSim.kpis[0].rawValue = 99;
    const changed = setup(changedSim, { id: 'd1', revision: 1, sourceFingerprint: fingerprint, status: 'CALCULATED' });
    const blocked = await changed.service.calculateWithinTransaction(changed.tx, baseInput);
    expect(blocked.outcome).toBe('SOURCE_CHANGED_REQUIRES_RECALCULATION');
    expect(changed.prisma.employeePerformanceDailyResult.create).not.toHaveBeenCalled();

    const explicit = setup(changedSim, { id: 'd1', revision: 1, sourceFingerprint: fingerprint, status: 'CALCULATED' });
    const revised = await explicit.service.calculateWithinTransaction(explicit.tx, { ...baseInput, recalculate: true, recalculationReason: 'LATE_SOURCE_DATA' });
    expect(revised.revision).toBe(2);
    const revisedHeader = explicit.prisma.employeePerformanceDailyResult.create.mock.calls[0][0].data;
    expect(revisedHeader.recalculationReason).toBe('LATE_SOURCE_DATA');
    expect(revisedHeader.supersedesId).toBe('d1');
  });
});