import { ForbiddenException } from '@nestjs/common';
import { DailyPerformanceBatchService } from './daily-performance-batch.service';
import { PerformanceDailyCommandService } from './performance-daily-command.service';

const ctx: any = { companyId: 'c1', branchId: 'b1' };

function setup() {
  const runStore: any = { current: null as any };
  const tx: any = {
    $queryRaw: jest.fn().mockResolvedValue([{ result: 0, count: 1 }]),
    $queryRawUnsafe: jest.fn().mockResolvedValue([{ value: new Date('2026-11-29T12:00:00.000Z') }]),
    operationalPersonAssignment: {
      findMany: jest.fn().mockImplementation(async ({ where }: any) => {
        // Intraday ambiguity detection queries by personnelId; return single-context row for that person.
        if (where?.personnelId) return [{ id: `asg-${where.personnelId}`, personnelId: where.personnelId, departmentId: 'dept1', jobTitleId: 'job1', status: 'ACTIVE', effectiveFrom: new Date('2026-01-01'), effectiveTo: null }];
        return [{ personnelId: 'e1' }, { personnelId: 'e2' }];
      }),
    },
    performanceCalculationRun: {
      findFirst: jest.fn().mockResolvedValue(null),
      count: jest.fn().mockResolvedValue(0),
      findUnique: jest.fn().mockImplementation(async ({ where }: any) => {
        if (where?.id && runStore.current?.id === where.id) return { ...runStore.current };
        if (where?.requestKeyHash && runStore.current?.requestKeyHash === where.requestKeyHash) return { ...runStore.current };
        return null;
      }),
      create: jest.fn().mockImplementation(async ({ data }: any) => { runStore.current = { ...data, id: 'run1' }; return { ...runStore.current }; }),
      update: jest.fn().mockImplementation(async ({ where, data }: any) => { runStore.current = { ...(runStore.current || { id: where.id }), ...data }; return { ...runStore.current }; }),
      updateMany: jest.fn().mockImplementation(async ({ data }: any) => { if (runStore.current) runStore.current = { ...runStore.current, ...data }; return { count: runStore.current ? 1 : 0 }; }),
    },
    performanceDailyRetryAttempt: {
      findUnique: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn().mockImplementation(async ({ data }: any) => ({ ...data, id: `attempt-${data.attemptNumber}` })),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    performanceDailyEmployeeOutcome: { upsert: jest.fn().mockResolvedValue({}) },
  };
  const prisma: any = {
    $queryRaw: jest.fn().mockResolvedValue([{ result: 0, count: 1 }]),
    $queryRawUnsafe: jest.fn().mockResolvedValue([{ value: new Date('2026-11-29T12:00:00.000Z') }]),
    $transaction: jest.fn().mockImplementation(async (fn: any) => fn(tx)),
    performanceCalculationRun: {
      findUnique: jest.fn().mockImplementation(async ({ where }: any) => runStore.current?.id === where?.id || runStore.current?.requestKeyHash === where?.requestKeyHash ? { ...runStore.current } : null),
      findFirst: jest.fn().mockResolvedValue(null),
      updateMany: jest.fn().mockImplementation(async ({ data }: any) => { if (runStore.current) runStore.current = { ...runStore.current, ...data }; return { count: runStore.current ? 1 : 0 }; }),
    },
    performanceDailyRetryAttempt: {
      findUnique: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([]),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    performanceDailyEmployeeOutcome: {
      findMany: jest.fn().mockResolvedValue([]),
      upsert: jest.fn().mockResolvedValue({}),
    },
    employeePerformanceDailyResult: { findFirst: jest.fn(), count: jest.fn().mockResolvedValue(0) },
    systemSetting: { findUnique: jest.fn().mockResolvedValue(null) },
  };
  const calculator: any = {
    cleanupAbandonedStaging: jest.fn().mockResolvedValue(0),
    abortStaging: jest.fn().mockResolvedValue(undefined),
    prepareCalculation: jest.fn().mockResolvedValue({ prepared: true, stagingKey: 'stage-1' }),
    persistWithinTransaction: jest.fn().mockResolvedValue({ outcome: 'CALCULATED', status: 'CALCULATED', resultId: 'd1', revision: 1, sourceFingerprint: 'fp' }),
  };
  const contextService: any = { resolve: jest.fn() };
  const audit: any = { logWithClientBusiness: jest.fn(), logBusiness: jest.fn() };
  const batch = new DailyPerformanceBatchService(prisma, calculator, contextService, audit);
  return { batch, prisma, tx, calculator, contextService, audit };
}

const input: any = { ctx, dateKeys: ['2026-11-25'], triggerType: 'MANUAL', userId: 'u1' };

describe('DailyPerformanceBatchService', () => {
  it('scopes eligible employees per day to the tenant/branch effective-dated assignment window and audits the run', async () => {
    const { batch, tx, calculator, audit } = setup();
    const result = await batch.run(input);
    expect(result).toMatchObject({ id: 'run1', status: 'COMPLETED', eligibleEmployees: 2, calculated: 2, failed: 0, idempotent: false });
    const where = tx.operationalPersonAssignment.findMany.mock.calls[0][0].where;
    expect(where).toMatchObject({ companyId: 'c1', branchId: 'b1', deletedAt: null });
    // Historical eligibility authority: effective-dated window overlap, not current status-only filter.
    expect(where.status).toBeUndefined();
    expect(where.effectiveFrom).toEqual({ lt: expect.any(Date) });
    expect(where.OR).toEqual([{ effectiveTo: null }, { effectiveTo: { gt: expect.any(Date) } }]);
    expect(calculator.persistWithinTransaction).toHaveBeenCalledTimes(2);
    expect(audit.logWithClientBusiness).toHaveBeenCalledWith(tx, expect.objectContaining({ action: 'PERFORMANCE_DAILY_MANUAL_CALCULATE', companyId: 'c1', branchId: 'b1' }));
  });

  it('prepares read-only evidence before opening each persistence transaction', async () => {
    const { batch, calculator } = setup();
    await batch.run(input);
    expect(calculator.prepareCalculation).toHaveBeenCalledTimes(2);
    expect(calculator.persistWithinTransaction).toHaveBeenCalledTimes(2);
    for (let i = 0; i < 2; i += 1) {
      expect(calculator.prepareCalculation.mock.invocationCallOrder[i]).toBeLessThan(calculator.persistWithinTransaction.mock.invocationCallOrder[i]);
    }
  });
  it('returns an idempotent existing run for an identical request', async () => {
    const { batch, tx, calculator } = setup();
    tx.performanceCalculationRun.findUnique.mockResolvedValue({ id: 'run0', status: 'COMPLETED', calculated: 2 });
    const result = await batch.run(input);
    expect(result).toMatchObject({ id: 'run0', idempotent: true });
    expect(calculator.persistWithinTransaction).not.toHaveBeenCalled();
  });

  it('records one employee failure without aborting the other employee', async () => {
    const { batch, calculator, tx } = setup();
    calculator.persistWithinTransaction
      .mockRejectedValueOnce(new Error('source adapter technical failure'))
      .mockResolvedValueOnce({ outcome: 'CALCULATED', status: 'CALCULATED', resultId: 'd2', revision: 1, sourceFingerprint: 'fp' });
    const result = await batch.run(input);
    expect(result).toMatchObject({ status: 'COMPLETED_WITH_ERRORS', failed: 1, calculated: 1 });
    expect(result.errorSummary).toContain('source adapter technical failure');
    const finalUpdate = tx.performanceCalculationRun.updateMany.mock.calls.find((c: any[]) => c[0]?.data?.status === 'COMPLETED_WITH_ERRORS');
    expect(finalUpdate).toBeDefined();
    const metadata = JSON.parse(finalUpdate[0].data.metadataJson);
    expect(metadata.partialRecovery).toMatchObject({ required: true, failed: 1, retryRequired: true });
    expect(metadata.partialRecovery.failedEmployeeDateKeys).toContainEqual(expect.objectContaining({ employeeId: 'e1', dateKey: '2026-11-25' }));
    expect(JSON.parse(finalUpdate[0].data.errorSummary)).toMatchObject({ version: 1, partialRecoveryRequired: true });
  });

  it('creates an exact bounded retry lineage for a failed parent request', async () => {
    const { batch, tx, calculator } = setup();
    let uniqueLookup = 0;
    tx.performanceCalculationRun.findUnique.mockImplementation(async ({ where }: any) => {
      uniqueLookup += 1;
      if (uniqueLookup === 1) {
        return { id: 'run-failed', status: 'FAILED', requestKeyHash: where?.requestKeyHash, metadataJson: JSON.stringify({ retryAttempt: 0 }), errorSummary: 'prior technical failure' };
      }
      return null;
    });
    await batch.run({ ...input, clientRequestId: 'req-1' });
    const created = tx.performanceCalculationRun.create.mock.calls[0][0].data;
    // Retry identity is derived from the owned parent run ID, never from a prefix pattern on the
    // client request or from an unscoped "startsWith" lookup.
    expect(created.clientRequestId).toBe('sys-retry:run-failed:attempt:1');
    const metadata = JSON.parse(created.metadataJson);
    expect(metadata).toMatchObject({
      retryAttempt: 1,
      maxRetryAttempts: 5,
      previousAttemptRunId: 'run-failed',
      previousAttemptNumber: 0,
      parentClientRequestId: 'req-1',
      retryReason: 'PRIOR_ATTEMPT_FAILED_OR_INCOMPLETE',
    });
    expect(metadata.parentRequestKeyHash).toEqual(expect.any(String));
    expect(calculator.persistWithinTransaction).toHaveBeenCalledTimes(2);
  });

  it('selectively retries only failed durable outcomes from an owned run', async () => {
    const { batch, prisma, tx, calculator } = setup();
    prisma.performanceCalculationRun.findFirst.mockResolvedValue({
      id: 'run-failed', requestKeyHash: 'root-hash', clientRequestId: 'req-root', clientRequestHash: 'client-hash',
      companyId: 'c1', branchId: 'b1', periodType: 'DAILY',
      performanceDate: new Date('2026-11-25T00:00:00.000Z'), dateFrom: new Date('2026-11-25T00:00:00.000Z'),
      dateTo: new Date('2026-11-25T23:59:59.999Z'), businessTimezone: 'UTC', triggerType: 'SCHEDULED',
      triggeredByUserId: null, engineVersion: 'PERF-DAILY-1.0.0',
      metadataJson: JSON.stringify({ clientRequestId: 'req-root' }), status: 'COMPLETED_WITH_ERRORS',
    });
    let lookup = 0;
    tx.performanceCalculationRun.findUnique.mockImplementation(async () => {
      lookup += 1;
      if (lookup === 1) return { id: 'run-failed', status: 'COMPLETED_WITH_ERRORS', requestKeyHash: 'root-hash', clientRequestId: 'req-root', metadataJson: JSON.stringify({ retryAttempt: 0 }) };
      if (lookup === 2) return null;
      return { id: 'retry-run', status: 'COMPLETED', metadataJson: JSON.stringify({ retryAttempt: 1, previousAttemptRunId: 'run-failed' }) };
    });
    prisma.performanceDailyEmployeeOutcome.findMany.mockResolvedValue([{ operationalPersonId: 'e1', attempts: 1 }]);

    const result = await batch.run({ ...input, retryOfRunId: 'run-failed', retryFailedOnly: true });

    expect(result).toMatchObject({ id: 'retry-run', status: 'COMPLETED', idempotent: false });
    expect(calculator.prepareCalculation).toHaveBeenCalledTimes(1);
    expect(calculator.prepareCalculation.mock.calls[0][0]).toMatchObject({ operationalPersonId: 'e1', triggerType: 'SCHEDULED' });
    const attempt = tx.performanceDailyRetryAttempt.create.mock.calls[0][0].data;
    expect(attempt).toMatchObject({ parentRunId: 'run-failed', previousRunId: 'run-failed', attemptNumber: 1 });
    expect(JSON.parse(attempt.metadataJson)).toMatchObject({ originalTriggerType: 'SCHEDULED', retryTriggerType: 'MANUAL' });
  });

  it('refuses a retry for a run outside the active tenant/branch', async () => {
    const { batch, prisma } = setup();
    prisma.performanceCalculationRun.findFirst.mockResolvedValue(null);
    await expect(batch.run({ ...input, retryOfRunId: 'foreign-run', retryFailedOnly: true })).rejects.toMatchObject({
      response: expect.objectContaining({ messageKey: 'performance.runNotFoundInContext' }),
    });
  });

  it('requires a replay to start from the latest attempt in the persisted lineage', async () => {
    const { batch, prisma, tx } = setup();
    prisma.performanceCalculationRun.findFirst.mockResolvedValue({ id: 'retry-old', status: 'FAILED' });
    prisma.performanceDailyRetryAttempt.findMany.mockResolvedValue([{ id: 'a2', runId: 'retry-latest', attemptNumber: 2, status: 'FAILED' }]);
    await expect(batch.run({ ...input, retryOfRunId: 'retry-old', retryFailedOnly: true })).rejects.toMatchObject({
      response: expect.objectContaining({ messageKey: 'performance.retryRequiresLatestAttempt' }),
    });
  });

  it('fails closed when the bounded retry ceiling is exhausted', async () => {
    const { batch, tx, calculator } = setup();
    let lookup = 0;
    tx.performanceCalculationRun.findUnique.mockImplementation(async () => {
      lookup += 1;
      return lookup === 1 ? { id: 'run-failed', status: 'FAILED', requestKeyHash: 'exhaust-hash', metadataJson: JSON.stringify({ retryAttempt: 5 }) } : null;
    });
    tx.performanceDailyRetryAttempt.findMany.mockResolvedValue(
      Array.from({ length: 5 }, (_, index) => ({ id: `a${5 - index}`, runId: `r${5 - index}`, attemptNumber: 5 - index, status: 'FAILED' })),
    );
    const result: any = await batch.run({ ...input, clientRequestId: 'req-exhaust' });
    expect(result).toMatchObject({ retryExhausted: true, idempotent: false });
    expect(result.errors[0]).toMatchObject({ code: 'MAX_RETRY_ATTEMPTS_EXHAUSTED' });
    expect(tx.performanceCalculationRun.create).not.toHaveBeenCalled();
    expect(calculator.prepareCalculation).not.toHaveBeenCalled();
  });

  it('records a systemic DB failure as FAILED instead of success', async () => {
    const { batch, prisma, audit } = setup();
    prisma.$transaction.mockRejectedValueOnce(new Error('Database connection lost'));
    const result = await batch.run(input);
    expect(result).toMatchObject({ id: 'run1', status: 'FAILED' });
    expect(String(result.errorSummary)).toContain('Database connection lost');
    expect(audit.logBusiness).toHaveBeenCalledWith(expect.objectContaining({ action: 'PERFORMANCE_DAILY_RUN_FAILED' }));
  });

  it('blocks archived context for new calculations', async () => {
    const { batch } = setup();
    await expect(batch.run({ ...input, ctx: { ...ctx, isArchived: true } })).rejects.toMatchObject({ response: expect.objectContaining({ messageKey: 'performance.archivedContextBlocked' }) });
  });
});

describe('PerformanceDailyCommandService scheduler capability', () => {
  it('reports unchanged and changed source fingerprints without writing', async () => {
    const owned: any = { id: 'd1', operationalPersonId: 'p1', performanceDate: new Date('2026-11-25T00:00:00.000Z'), sourceFingerprint: 'fp1', status: 'CALCULATED', businessTimezone: 'UTC' };
    const prisma: any = { employeePerformanceDailyResult: { findFirst: jest.fn().mockResolvedValue(owned) } };
    const batch: any = { run: jest.fn() };
    const calculator: any = { previewFingerprint: jest.fn().mockResolvedValue({ fingerprint: 'fp1', status: 'CALCULATED' }) };
    const service = new PerformanceDailyCommandService(prisma, batch, calculator);
    const unchanged = await service.sourceStatus('d1', ctx);
    expect(unchanged).toMatchObject({ status: 'UNCHANGED', storedFingerprint: 'fp1', currentFingerprint: 'fp1' });
    expect(prisma.employeePerformanceDailyResult.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'd1', companyId: 'c1', branchId: 'b1' } }));
    calculator.previewFingerprint.mockResolvedValue({ fingerprint: 'fp2', status: 'INCOMPLETE' });
    const changed = await service.sourceStatus('d1', ctx);
    expect(changed).toMatchObject({ status: 'SOURCE_CHANGED', currentFingerprint: 'fp2', currentStatus: 'INCOMPLETE' });
    expect(batch.run).not.toHaveBeenCalled();
  });

  it('rejects source status for a result outside the active tenant', async () => {
    const prisma: any = { employeePerformanceDailyResult: { findFirst: jest.fn().mockResolvedValue(null) } };
    const service = new PerformanceDailyCommandService(prisma, { run: jest.fn() } as any, {} as any);
    await expect(service.sourceStatus('foreign', ctx)).rejects.toMatchObject({ response: expect.objectContaining({ messageKey: 'performance.dailyResultNotFound' }) });
  });
  it('derives selective retry dates from an owned run and preserves retry mode', async () => {
    const owned: any = {
      id: 'run-failed',
      dateFrom: new Date('2026-11-24T00:00:00.000Z'),
      dateTo: new Date('2026-11-25T23:59:59.999Z'),
      businessTimezone: 'UTC',
    };
    const prisma: any = { performanceCalculationRun: { findFirst: jest.fn().mockResolvedValue(owned) } };
    const batch: any = { run: jest.fn().mockResolvedValue({ id: 'retry-run' }) };
    const service = new PerformanceDailyCommandService(prisma, batch, {} as any);
    const result = await service.retryFailed({ retryOfRunId: 'run-failed' }, ctx, 'u1');
    expect(result).toMatchObject({ id: 'retry-run' });
    expect(batch.run).toHaveBeenCalledWith(expect.objectContaining({
      dateKeys: ['2026-11-24', '2026-11-25'],
      businessTimezone: 'UTC',
      retryOfRunId: 'run-failed',
      retryFailedOnly: true,
      triggerType: 'MANUAL',
      userId: 'u1',
    }));
  });

  it('rejects a selective retry for a run outside the active context', async () => {
    const prisma: any = { performanceCalculationRun: { findFirst: jest.fn().mockResolvedValue(null) } };
    const batch: any = { run: jest.fn() };
    const service = new PerformanceDailyCommandService(prisma, batch, {} as any);
    await expect(service.retryFailed({ retryOfRunId: 'foreign' }, ctx)).rejects.toMatchObject({
      response: expect.objectContaining({ messageKey: 'performance.runNotFoundInContext' }),
    });
    expect(batch.run).not.toHaveBeenCalled();
  });

  it('is disabled unless explicitly enabled in the disposable environment', async () => {
    const prisma: any = {};
    const batch: any = { run: jest.fn() };
    const service = new PerformanceDailyCommandService(prisma, batch, {} as any);
    const previous = process.env.PERFORMANCE_DAILY_SCHEDULER_ENABLED;
    delete process.env.PERFORMANCE_DAILY_SCHEDULER_ENABLED;
    try {
      await expect(service.scheduled({}, ctx, 'u1')).rejects.toBeInstanceOf(ForbiddenException);
      expect(batch.run).not.toHaveBeenCalled();
    } finally {
      if (previous === undefined) delete process.env.PERFORMANCE_DAILY_SCHEDULER_ENABLED;
      else process.env.PERFORMANCE_DAILY_SCHEDULER_ENABLED = previous;
    }
  });
});