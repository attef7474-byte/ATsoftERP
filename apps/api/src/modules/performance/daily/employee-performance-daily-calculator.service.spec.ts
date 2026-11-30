import { EmployeeDailyPerformanceCalculator } from './employee-performance-daily-calculator.service';
import { dailyIdentityHash, evidencePayloadHash } from './performance-daily.util';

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
  const stagingRows: any[] = [];
  let stagingId = 0;
  const matches = (row: any, where: any) => Object.entries(where || {}).every(([key, value]: any) => {
    if (value && typeof value === 'object' && Array.isArray(value.in)) return value.in.includes(row[key]);
    return row[key] === value;
  });
  const prisma: any = {
    $queryRawUnsafe: jest.fn().mockResolvedValue([{
      snapshotAt: new Date('2026-11-25T12:00:00.000Z'),
      value: new Date('2026-11-25T12:00:00.000Z'),
    }]),
    $transaction: jest.fn().mockImplementation(async (callback: any) => callback(prisma)),
    employeePerformanceDailyResult: {
      findFirst: jest.fn().mockResolvedValue(existingResult),
      update: jest.fn().mockResolvedValue({}),
      create: jest.fn().mockImplementation(async ({ data }: any) => ({ id: 'd1', revision: data.revision, status: data.status, sourceFingerprint: data.sourceFingerprint })),
    },
    employeePerformanceDailyKpiResult: { create: jest.fn().mockResolvedValue({ id: 'kpirow1' }) },
    employeePerformanceEvidenceReference: { createMany: jest.fn().mockImplementation(async ({ data }: any) => ({ count: data.length })) },
    performanceEvidenceStagingBatch: {
      createMany: jest.fn().mockImplementation(async ({ data }: any) => {
        for (const row of data) stagingRows.push({ ...row, id: `stage-${++stagingId}`, consumedAt: null });
        return { count: data.length };
      }),
      groupBy: jest.fn().mockImplementation(async ({ where, _sum }: any) => {
        const grouped = new Map<string, number>();
        for (const row of stagingRows.filter((r) => matches(r, where))) {
          grouped.set(row.kpiCode, (grouped.get(row.kpiCode) || 0) + Number(_sum?.rowCount ? row.rowCount : 0));
        }
        return [...grouped.entries()].map(([kpiCode, total]) => ({ kpiCode, _sum: { rowCount: total } }));
      }),
      findMany: jest.fn().mockImplementation(async ({ where, orderBy, take, select }: any) => {
        const rows = stagingRows
          .filter((r) => matches(r, where))
          .sort((a, b) => a.batchIndex - b.batchIndex)
          .slice(0, take ?? stagingRows.length);
        return rows.map((row) => {
          if (!select) return { ...row };
          const projected: any = {};
          for (const key of Object.keys(select)) if (select[key]) projected[key] = row[key];
          return projected;
        });
      }),
      updateMany: jest.fn().mockImplementation(async ({ where, data }: any) => {
        let count = 0;
        for (const row of stagingRows) {
          if (!matches(row, where)) continue;
          Object.assign(row, data);
          count += 1;
        }
        return { count };
      }),
    },
    performanceDailyEmployeeOutcome: { upsert: jest.fn().mockResolvedValue({}) },
    systemSetting: { findUnique: jest.fn().mockResolvedValue(null) },
    performanceCalculationRun: { findFirst: jest.fn().mockResolvedValue({ id: 'run1' }) },
  };
  const scoring: any = {
    simulate: jest.fn().mockImplementation(async (dto: any) => {
      for (const kpi of Array.isArray(simulation?.kpis) ? simulation.kpis : []) {
        if (Array.isArray(kpi?.evidence) && kpi.evidence.length > 0 && dto.evidenceSink?.push) {
          await dto.evidenceSink.push(kpi.evidence, { kpiCode: kpi?.kpi?.code });
        }
      }
      return simulation;
    }),
  };
  const service = new EmployeeDailyPerformanceCalculator(prisma, scoring);
  return { service, prisma, scoring, tx: prisma };
}

describe('EmployeeDailyPerformanceCalculator', () => {
  it('persists header + KPI snapshot + evidence atomically with full traceability', async () => {
    const simulation: any = completeSimulation();
    const { service, prisma, scoring, tx } = setup(simulation);
    const outcome = await service.calculateWithinTransaction(tx, baseInput);
    expect(outcome).toMatchObject({ outcome: 'CALCULATED', resultId: 'd1', revision: 1, status: 'CALCULATED' });
    const simulateArgs = scoring.simulate.mock.calls[0][0];
    expect(simulateArgs).toMatchObject({ operationalPersonId: 'e1', evidenceLimit: 100000, collectAllEvidence: true, businessTimezone: 'UTC' });
    expect(typeof simulateArgs.evidenceSink.push).toBe('function');
    expect(typeof simulateArgs.evidenceSink.abort).toBe('function');
    expect(scoring.simulate).toHaveBeenCalledWith(simulateArgs, ctx, expect.anything(), expect.anything());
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
    const staged = prisma.performanceEvidenceStagingBatch.createMany.mock.calls[0][0].data[0];
    expect(staged.payloadHash).toBe(evidencePayloadHash(simulation.kpis[0].evidence));
  });

  it('rejects a mutated evidence batch when producer and staging hashes disagree', async () => {
    const simulation: any = completeSimulation();
    const { service, prisma, scoring } = setup(simulation);
    scoring.simulate.mockImplementation(async (dto: any) => {
      await dto.evidenceSink.push(simulation.kpis[0].evidence, { kpiCode: 'PROD_GOOD_OUTPUT', batchHash: 'bad-hash', rowCount: 1 });
      return simulation;
    });
    await expect(service.prepareCalculation(baseInput)).rejects.toMatchObject({ code: 'EVIDENCE_BATCH_HASH_MISMATCH' });
    expect(prisma.performanceEvidenceStagingBatch.createMany).not.toHaveBeenCalled();
    expect(prisma.performanceEvidenceStagingBatch.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ status: 'ABORTED' }),
    }));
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
    sim.kpis[0].evidenceCount = 0;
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
    simulation.kpis[0].evidence = sinkEvidence;
    simulation.kpis[0].evidenceCount = sinkEvidence.length;
    simulation.kpis[0].evidenceFingerprint = { sha256: 'a'.repeat(64), count: sinkEvidence.length };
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
    sim.kpis[0].evidenceCount = 0;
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
    const recovered = completeSimulation();
    scoring.simulate.mockImplementation(async (dto: any) => {
      for (const kpi of recovered.kpis) {
        if (Array.isArray(kpi.evidence) && kpi.evidence.length > 0 && dto.evidenceSink?.push) {
          await dto.evidenceSink.push(kpi.evidence, { kpiCode: kpi.kpi.code });
        }
      }
      return recovered;
    });
    prisma.employeePerformanceDailyResult.create.mockImplementation(async ({ data }: any) => ({ id: 'd2', revision: data.revision, status: data.status, sourceFingerprint: data.sourceFingerprint }));
    const retry = await service.calculateWithinTransaction(tx, { ...baseInput, triggerType: 'MANUAL' });
    expect(retry.outcome).toBe('CALCULATED');
    expect(prisma.employeePerformanceDailyResult.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'd1' }, data: expect.objectContaining({ isCurrent: false, status: 'SUPERSEDED' }) }));
    const retryHeader = prisma.employeePerformanceDailyResult.create.mock.calls[1][0].data;
    expect(retryHeader.revision).toBe(2);
    expect(retryHeader.supersedesId).toBe('d1');
  });

  it('P4-FINAL-04 preserves a valid current result when explicit recalculation hits a structured source ERROR', async () => {
    const failed: any = completeSimulation();
    failed.sourceErrors = [{ kpiId: 'k1', code: 'PROD_GOOD_OUTPUT', message: 'adapter exploded' }];
    const existing = { id: 'valid-1', revision: 3, sourceFingerprint: 'prior-fingerprint', status: 'CALCULATED' };
    const { service, prisma, tx } = setup(failed, existing);
    const outcome = await service.calculateWithinTransaction(tx, {
      ...baseInput, recalculate: true, recalculationReason: 'LATE_SOURCE_DATA',
    });
    expect(outcome).toMatchObject({ outcome: 'ERROR', resultId: 'valid-1', revision: 3, status: 'ERROR' });
    expect(prisma.employeePerformanceDailyResult.update).not.toHaveBeenCalled();
    expect(prisma.employeePerformanceDailyResult.create).not.toHaveBeenCalled();
    expect(prisma.employeePerformanceDailyKpiResult.create).not.toHaveBeenCalled();
    expect(prisma.employeePerformanceEvidenceReference.createMany).not.toHaveBeenCalled();
    expect(prisma.performanceEvidenceStagingBatch.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ status: 'ABORTED' }),
    }));
    const upsert = prisma.performanceDailyEmployeeOutcome.upsert.mock.calls[0][0];
    expect(upsert.create).toMatchObject({ status: 'ERROR', errorCode: 'SOURCE_ADAPTER_FAILURE', resultId: 'valid-1', retryable: true });
    expect(upsert.update).toMatchObject({ status: 'ERROR', errorCode: 'SOURCE_ADAPTER_FAILURE', resultId: 'valid-1', retryable: true });
  });

  it('preserves a valid current result when the source adapter throws', async () => {
    const existing = { id: 'valid-2', revision: 2, sourceFingerprint: 'prior-fingerprint', status: 'CALCULATED' };
    const { service, prisma, scoring, tx } = setup(completeSimulation(), existing);
    scoring.simulate.mockRejectedValueOnce(new Error('adapter exploded'));
    await expect(service.calculateWithinTransaction(tx, { ...baseInput, recalculate: true })).rejects.toThrow('adapter exploded');
    expect(prisma.employeePerformanceDailyResult.update).not.toHaveBeenCalled();
    expect(prisma.employeePerformanceDailyResult.create).not.toHaveBeenCalled();
    expect(prisma.performanceDailyEmployeeOutcome.upsert).not.toHaveBeenCalled();
    expect(prisma.performanceEvidenceStagingBatch.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ status: 'ABORTED' }),
    }));
  });

  it('preserves a valid current result when staged evidence count reconciliation fails after batches', async () => {
    const sim: any = completeSimulation();
    const existing = { id: 'valid-3', revision: 4, sourceFingerprint: 'prior-fingerprint', status: 'CALCULATED' };
    const { service, prisma, scoring, tx } = setup(sim, existing);
    scoring.simulate.mockImplementation(async (dto: any) => {
      await dto.evidenceSink.push(sim.kpis[0].evidence, { kpiCode: 'PROD_GOOD_OUTPUT' });
      await dto.evidenceSink.push([{ ...sim.kpis[0].evidence[0], sourceId: 'extra' }], { kpiCode: 'PROD_GOOD_OUTPUT' });
      return sim;
    });
    await expect(service.calculateWithinTransaction(tx, { ...baseInput, recalculate: true })).rejects.toMatchObject({
      code: 'EVIDENCE_COUNT_MISMATCH',
    });
    expect(prisma.employeePerformanceDailyResult.update).not.toHaveBeenCalled();
    expect(prisma.employeePerformanceDailyResult.create).not.toHaveBeenCalled();
    expect(prisma.performanceDailyEmployeeOutcome.upsert).not.toHaveBeenCalled();
    const committed = prisma.performanceEvidenceStagingBatch.updateMany.mock.calls.filter((call: any[]) => call[0]?.data?.status === 'COMMITTED');
    expect(committed).toHaveLength(0);
  });

  it('does not commit staged evidence when persistence fails after batches', async () => {
    const existing = { id: 'valid-4', revision: 5, sourceFingerprint: 'prior-fingerprint', status: 'CALCULATED' };
    const { service, prisma, tx } = setup(completeSimulation(), existing);
    const failure: any = new Error('evidence write failed');
    failure.code = 'EVIDENCE_PERSIST_FAILED';
    prisma.employeePerformanceEvidenceReference.createMany.mockRejectedValueOnce(failure);
    await expect(service.calculateWithinTransaction(tx, { ...baseInput, recalculate: true })).rejects.toMatchObject({
      code: 'EVIDENCE_PERSIST_FAILED',
    });
    const committed = prisma.performanceEvidenceStagingBatch.updateMany.mock.calls.filter((call: any[]) => call[0]?.data?.status === 'COMMITTED');
    expect(committed).toHaveLength(0);
  });

  it('fails closed when run ownership is lost before publication', async () => {
    const existing = { id: 'valid-5', revision: 6, sourceFingerprint: 'prior-fingerprint', status: 'CALCULATED' };
    const { service, prisma, tx } = setup(completeSimulation(), existing);
    prisma.performanceCalculationRun.findFirst.mockResolvedValueOnce(null);
    await expect(service.calculateWithinTransaction(tx, {
      ...baseInput, recalculate: true, claimToken: 'stale-claim',
    })).rejects.toMatchObject({ code: 'RUN_OWNERSHIP_LOST' });
    expect(prisma.employeePerformanceDailyResult.update).not.toHaveBeenCalled();
    expect(prisma.employeePerformanceDailyResult.create).not.toHaveBeenCalled();
    expect(prisma.performanceDailyEmployeeOutcome.upsert).not.toHaveBeenCalled();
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