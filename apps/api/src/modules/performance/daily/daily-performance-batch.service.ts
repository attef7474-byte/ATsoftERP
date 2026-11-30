import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { hostname } from 'os';
import { randomUUID } from 'crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { ActiveOperationalContext } from '../../../common/operational-context/operational-context.types';
import { PerformanceContextService } from '../context/performance-context.service';
import { EmployeeDailyPerformanceCalculator, DailyCalculationInput, DailyCalculationOutcome, PreparedDailyCalculation } from './employee-performance-daily-calculator.service';
import {
  PERFORMANCE_DAILY_ENGINE_VERSION,
  PERFORMANCE_DAILY_MAX_BATCH,
  PERFORMANCE_DAILY_MAX_BACKFILL_DAYS,
  PERFORMANCE_DAILY_MAX_RETRY_ATTEMPTS,
} from './performance-daily.constants';
import { acquirePerformanceDailyBoundary, clientRequestHash, daysBetweenInclusive, parsePerformanceDate, resolveBusinessTimezone, runRequestHash } from './performance-daily.util';
import { resolveEligibleEmployeeIds, detectIntradayAssignmentChanges } from './performance-eligibility.util';

export interface DailyRunInput {
  ctx: ActiveOperationalContext;
  dateKeys: string[];
  triggerType: string;
  userId?: string;
  reason?: string;
  operationalPersonId?: string;
  departmentId?: string;
  performanceProfileId?: string;
  clientRequestId?: string;
  requestedDailyResultId?: string;
  requestedRevision?: number;
  requestedRevisionWasStale?: boolean;
  /** Preserved historical timezone for deterministic recalculation; validated if provided. */
  businessTimezone?: string;
  /** P4-FINAL-03: retry only durable failed employee outcomes from an owned prior run. */
  retryOfRunId?: string;
  retryFailedOnly?: boolean;
}

const MAX_RETRY_ATTEMPTS = PERFORMANCE_DAILY_MAX_RETRY_ATTEMPTS;
const FATAL_CODES = new Set(['P1001', 'P1002', 'P1017', 'P2024', 'P2034', 'RUN_OWNERSHIP_LOST', 'HEARTBEAT_RENEWAL_FAILED']);
const isFatal = (e: any) => FATAL_CODES.has(String(e?.code || '')) || /transaction is aborted|connection to server|connection was closed/i.test(String(e?.message || ''));

@Injectable()
export class DailyPerformanceBatchService {
  constructor(
    private prisma: PrismaService,
    private calculator: EmployeeDailyPerformanceCalculator,
    private contextService: PerformanceContextService,
    private audit: AuditService,
  ) {}

  /** DB-authoritative lifecycle time; host clocks never fence a distributed run. */
  private async dbNow(db: Prisma.TransactionClient | any = this.prisma): Promise<Date> {
    const rows: any[] = await db.$queryRawUnsafe('SELECT SYSUTCDATETIME() AS value');
    const raw = rows?.[0]?.value;
    const parsed = raw instanceof Date ? raw : new Date(raw);
    if (Number.isNaN(parsed.getTime())) throw new Error('SERVER_TIME_UNAVAILABLE');
    return parsed;
  }

  private async resolveTimezone(input: DailyRunInput): Promise<string> {
    // Historical preservation: caller may supply an already-stored valid timezone (e.g. recalculation).
    if (input.businessTimezone && String(input.businessTimezone).trim()) {
      const { resolvePerformanceBusinessTimezone } = await import('./performance-daily.util');
      return resolvePerformanceBusinessTimezone(String(input.businessTimezone).trim());
    }
    // Invalid timezone configuration must fail explicitly; missing config resolves to explicit UTC default.
    return resolveBusinessTimezone(this.prisma, input.ctx);
  }

  private readonly INTERNAL_RETRY_PREFIX = 'sys-retry:';

  private validate(input: DailyRunInput, businessTimezone = 'UTC') {
    if (!input.ctx?.companyId || !input.ctx?.branchId) {
      throw new BadRequestException({ messageKey: 'operationalContext.headersRequired' });
    }
    if (input.ctx.isArchived && input.triggerType !== 'BACKFILL') {
      throw new BadRequestException({ messageKey: 'performance.archivedContextBlocked' });
    }
    if (input.clientRequestId && String(input.clientRequestId).startsWith(this.INTERNAL_RETRY_PREFIX)) {
      throw new BadRequestException({ messageKey: 'performance.reservedClientRequestId', message: 'clientRequestId uses reserved internal prefix' });
    }
    if (!input.dateKeys.length) throw new BadRequestException({ messageKey: 'validation.required', errors: [{ field: 'performanceDate' }] });
    if (daysBetweenInclusive(input.dateKeys[0], input.dateKeys[input.dateKeys.length - 1], businessTimezone) > PERFORMANCE_DAILY_MAX_BACKFILL_DAYS) {
      throw new BadRequestException({ messageKey: 'performance.backfillRangeTooLarge' });
    }
  }

  private async eligibleEmployees(tx: Prisma.TransactionClient, input: DailyRunInput, dateKey: string, businessTimezone = 'UTC') {
    const window = parsePerformanceDate(dateKey, businessTimezone);
    const ids = await resolveEligibleEmployeeIds(tx, input.ctx, { start: window.localStart, end: window.localEnd }, {
      operationalPersonId: input.operationalPersonId,
      departmentId: input.departmentId,
      performanceProfileId: input.performanceProfileId,
    }, PERFORMANCE_DAILY_MAX_BATCH + 1);
    if (ids.length > PERFORMANCE_DAILY_MAX_BATCH) {
      throw new BadRequestException({ messageKey: 'performance.batchTooLarge', message: `Maximum ${PERFORMANCE_DAILY_MAX_BATCH} employees per run` });
    }
    return ids;
  }

  private async isRunStale(run: any): Promise<boolean> {
    if (!run?.id) return false;
    if (String(run.status) !== 'COMPLETED' && String(run.status) !== 'COMPLETED_WITH_ERRORS') return false;
    const superseded = await this.prisma.employeePerformanceDailyResult.count({
      where: { calculationRunId: run.id, isCurrent: false },
    });
    if (superseded > 0) return true;
    const scopePerson = run?.metadataJson ? (() => { try { return JSON.parse(run.metadataJson)?.operationalPersonId; } catch { return null; } })() : null;
    if (scopePerson && run?.performanceDate) {
      const current = await this.prisma.employeePerformanceDailyResult.findFirst({
        where: { companyId: run.companyId, branchId: run.branchId, operationalPersonId: scopePerson, performanceDate: run.performanceDate, isCurrent: true },
        select: { calculationRunId: true },
      });
      if (current && current.calculationRunId !== run.id) return true;
    }
    return false;
  }

  /** P4-FINAL-03: exact, DB-backed attempt allocation. No clientRequestId prefix authority. */
  private async allocateRetry(
    tx: Prisma.TransactionClient,
    input: DailyRunInput,
    failedRun: any,
    baseRunData: any,
    rootRequestKeyHash: string,
  ): Promise<{ kind: 'existing'; run: any } | { kind: 'exhausted'; run: any } | { kind: 'allocated'; data: any } | null> {
    const ownAttempt = await tx.performanceDailyRetryAttempt.findUnique({ where: { runId: failedRun.id } }).catch(() => null);
    const parentRunId = ownAttempt?.parentRunId ?? failedRun.id;
    const attempts = await tx.performanceDailyRetryAttempt.findMany({
      where: { companyId: input.ctx.companyId, branchId: input.ctx.branchId, parentRunId },
      orderBy: [{ attemptNumber: 'desc' }],
      take: MAX_RETRY_ATTEMPTS,
    });
    const latest = attempts[0] ?? null;
    if (latest && ['COMPLETED', 'RUNNING', 'PENDING', 'ALLOCATED'].includes(String(latest.status))) {
      const run = await tx.performanceCalculationRun.findFirst({
        where: { id: latest.runId, companyId: input.ctx.companyId, branchId: input.ctx.branchId },
        select: { id: true, status: true },
      });
      const activeRunStatus = run ? String(run.status) : null;
      // Attempt status alone is not authority. A run that already failed or disappeared must
      // not block the next bounded attempt; close the stale attempt row explicitly.
      if (run && ['COMPLETED', 'RUNNING', 'PENDING'].includes(activeRunStatus!) && ['COMPLETED', 'RUNNING', 'PENDING'].includes(String(latest.status))) {
        return { kind: 'existing', run };
      }
      await tx.performanceDailyRetryAttempt.updateMany({
        where: { id: latest.id, status: { in: ['COMPLETED', 'RUNNING', 'PENDING', 'ALLOCATED'] } },
        data: { status: 'FAILED', completedAt: await this.dbNow(tx) },
      }).catch(() => undefined);
    }
    if (attempts.length >= MAX_RETRY_ATTEMPTS) return { kind: 'exhausted', run: failedRun };
    const attemptNumber = Number(latest?.attemptNumber ?? 0) + 1;
    const previousRunId = String(latest?.runId ?? failedRun.id);
    const previousAttemptNumber = Number(latest?.attemptNumber ?? 0);
    const ownMetadata: any = ownAttempt?.metadataJson ? (() => { try { return JSON.parse(ownAttempt.metadataJson); } catch { return null; } })() : null;
    const parentClientRequestId = ownMetadata?.parentClientRequestId != null
      ? String(ownMetadata.parentClientRequestId)
      : String(baseRunData.clientRequestId);
    // Original trigger/dates are preserved from the owned parent run, not from the retry request.
    const originalTriggerType = String(baseRunData.triggerType || input.triggerType);
    const baseScope: any = (() => { try { return JSON.parse(baseRunData.metadataJson || '{}'); } catch { return {}; } })();
    const runId = randomUUID();
    // Derivation is tenant-safe and replay-safe: run IDs are globally unique, so two tenants
    // reusing one external clientRequestId cannot collide on a retry attempt row.
    const retryClientRequestId = `${this.INTERNAL_RETRY_PREFIX}${parentRunId}:attempt:${attemptNumber}`;
    const retryRequestKeyHash = runRequestHash(input.ctx, input.dateKeys, originalTriggerType, {
      ...baseScope,
      retryAttempt: attemptNumber,
      parentRunId,
      previousRunId,
      attemptRunId: runId,
    });
    const existingRetry = await tx.performanceCalculationRun.findUnique({ where: { requestKeyHash: retryRequestKeyHash } });
    if (existingRetry) return { kind: 'existing', run: existingRetry };
    const metadata = {
      ...baseScope,
      retryAttempt: attemptNumber,
      maxRetryAttempts: MAX_RETRY_ATTEMPTS,
      parentRunId,
      parentClientRequestId,
      parentRequestKeyHash: rootRequestKeyHash,
      previousAttemptRunId: previousRunId,
      previousAttemptNumber,
      attemptRunId: runId,
      originalTriggerType,
      retryTriggerType: input.triggerType,
      retryReason: 'PRIOR_ATTEMPT_FAILED_OR_INCOMPLETE',
    };
    await tx.performanceDailyRetryAttempt.create({
      data: {
        companyId: input.ctx.companyId,
        branchId: input.ctx.branchId,
        parentRunId,
        previousRunId,
        runId,
        attemptNumber,
        requestKeyHash: retryRequestKeyHash,
        clientRequestId: retryClientRequestId,
        status: 'ALLOCATED',
        metadataJson: JSON.stringify(metadata),
      },
    });
    return {
      kind: 'allocated',
      data: {
        ...baseRunData,
        triggerType: originalTriggerType,
        id: runId,
        requestKeyHash: retryRequestKeyHash,
        clientRequestId: retryClientRequestId,
        clientRequestHash: clientRequestHash(input.ctx, originalTriggerType, retryClientRequestId),
        metadataJson: JSON.stringify(metadata),
      },
    };
  }

  private async recordEmployeeOutcome(
    runId: string,
    input: DailyRunInput,
    dateKey: string,
    employeeId: string,
    status: string,
    errorCode: string | null,
    resultId: string | null,
    attempts: number,
  ) {
    await this.prisma.performanceDailyEmployeeOutcome.upsert({
      where: { runId_operationalPersonId_dateKey: { runId, operationalPersonId: employeeId, dateKey } },
      create: {
        runId,
        companyId: input.ctx.companyId,
        branchId: input.ctx.branchId,
        operationalPersonId: employeeId,
        dateKey,
        status,
        errorCode,
        resultId,
        retryable: status === 'ERROR',
        attempts,
      },
      update: { status, errorCode, resultId, retryable: status === 'ERROR', attempts },
    });
  }

  private async updateRetryAttemptStatus(runId: string, status: 'RUNNING' | 'COMPLETED' | 'RETRY_REQUIRED' | 'FAILED'): Promise<void> {
    await this.prisma.performanceDailyRetryAttempt.updateMany({
      where: { runId },
      data: { status, completedAt: status === 'RUNNING' ? null : await this.dbNow() },
    });
  }

  private auditAction(triggerType: string) {
    if (triggerType === 'SCHEDULED') return 'PERFORMANCE_DAILY_SCHEDULED_CALCULATE';
    if (triggerType === 'BACKFILL') return 'PERFORMANCE_DAILY_BACKFILL';
    if (triggerType === 'RECALCULATION') return 'PERFORMANCE_DAILY_RECALCULATE';
    return 'PERFORMANCE_DAILY_MANUAL_CALCULATE';
  }


  async recoverStaleRuns(olderThanMinutes = 120) {
    // DB-authoritative cutoff: host clocks must never decide which live worker is stale.
    const stale: Array<{ id: string; claimToken: string | null }> = await this.prisma.$queryRaw`
      DECLARE @cutoff datetime2 = DATEADD(MINUTE, -${olderThanMinutes}, SYSUTCDATETIME());
      SELECT TOP (100) [id], [claimToken]
      FROM [dbo].[performance_calculation_runs]
      WHERE [status] = 'RUNNING'
        AND ([heartbeatAt] < @cutoff OR ([heartbeatAt] IS NULL AND [startedAt] < @cutoff))
      ORDER BY [startedAt] ASC;
    `;
    let recovered = 0;
    for (const run of stale) {
      const res: Array<{ count: number }> = await this.prisma.$queryRaw`
        DECLARE @cutoff datetime2 = DATEADD(MINUTE, -${olderThanMinutes}, SYSUTCDATETIME());
        DECLARE @now datetime2 = SYSUTCDATETIME();
        UPDATE [dbo].[performance_calculation_runs]
        SET [status] = 'FAILED',
            [completedAt] = @now,
            [recoveredAt] = @now,
            [recoveryReason] = 'STALE_HEARTBEAT',
            [errorSummary] = 'Interrupted RUNNING run recovered by stale-heartbeat policy; retry required.'
        WHERE [id] = ${run.id}
          AND [status] = 'RUNNING'
          AND [claimToken] = ${run.claimToken}
          AND ([heartbeatAt] < @cutoff OR ([heartbeatAt] IS NULL AND [startedAt] < @cutoff));
        SELECT @@ROWCOUNT AS [count];
      `;
      if (Number(res[0]?.count ?? 0) > 0) {
        recovered += 1;
        await this.updateRetryAttemptStatus(run.id, 'FAILED').catch(() => undefined);
      }
    }
    return { recovered, scanned: stale.length };
  }
  async run(input: DailyRunInput) {
    const businessTimezone = await this.resolveTimezone(input);
    this.validate(input, businessTimezone);
    // Restart safety: evidence staged by an interrupted process cannot be consumed by a later run.
    if (typeof this.calculator.cleanupAbandonedStaging === 'function') await this.calculator.cleanupAbandonedStaging();
    let retryBase: any = null;
    if (input.retryFailedOnly || input.retryOfRunId) {
      if (!input.retryOfRunId) throw new BadRequestException({ messageKey: 'performance.retryRunRequired' });
      retryBase = await this.prisma.performanceCalculationRun.findFirst({
        where: { id: input.retryOfRunId, companyId: input.ctx.companyId, branchId: input.ctx.branchId },
        select: {
          id: true, requestKeyHash: true, clientRequestId: true, clientRequestHash: true,
          companyId: true, branchId: true, periodType: true, performanceDate: true,
          dateFrom: true, dateTo: true, businessTimezone: true, triggerType: true,
          triggeredByUserId: true, engineVersion: true, metadataJson: true, status: true,
        },
      });
      if (!retryBase) throw new BadRequestException({ messageKey: 'performance.runNotFoundInContext' });
      // A retry may only follow a failed/incomplete run, and only from the latest attempt in its lineage.
      if (!['FAILED', 'COMPLETED_WITH_ERRORS'].includes(String(retryBase.status))) {
        throw new BadRequestException({ messageKey: 'performance.retryNotAllowed' });
      }
      const priorAttempt = await this.prisma.performanceDailyRetryAttempt.findUnique({ where: { runId: retryBase.id } }).catch(() => null);
      const parentRunId = priorAttempt?.parentRunId ?? retryBase.id;
      const lineage = await this.prisma.performanceDailyRetryAttempt.findMany({
        where: { companyId: input.ctx.companyId, branchId: input.ctx.branchId, parentRunId },
        orderBy: [{ attemptNumber: 'desc' }],
      });
      const latest = lineage[0];
      if (latest && latest.runId !== retryBase.id) {
        throw new BadRequestException({ messageKey: 'performance.retryRequiresLatestAttempt' });
      }
      if (latest && ['COMPLETED', 'RUNNING', 'PENDING'].includes(String(latest.status))) {
        throw new BadRequestException({ messageKey: 'performance.retryNotAllowed' });
      }
    }
    const first = parsePerformanceDate(input.dateKeys[0], businessTimezone);
    const last = parsePerformanceDate(input.dateKeys[input.dateKeys.length - 1], businessTimezone);
    const scope = {
      operationalPersonId: input.operationalPersonId ?? null,
      departmentId: input.departmentId ?? null,
      performanceProfileId: input.performanceProfileId ?? null,
      clientRequestId: input.clientRequestId ?? null,
      reason: input.reason ?? null,
      requestedDailyResultId: input.requestedDailyResultId ?? null,
      requestedRevision: input.requestedRevision ?? null,
      requestedRevisionWasStale: input.requestedRevisionWasStale === true,
      resolvedToCurrentLogicalIdentity: input.requestedRevisionWasStale === true ? true : undefined,
    };
    const requestKeyHash = runRequestHash(input.ctx, input.dateKeys, input.triggerType, scope);
    const effectiveClientRequestId = input.clientRequestId || requestKeyHash;
    const startedAt = await this.dbNow();
    const baseRunData = {
      companyId: input.ctx.companyId,
      branchId: input.ctx.branchId,
      requestKeyHash,
      clientRequestId: effectiveClientRequestId,
      clientRequestHash: clientRequestHash(input.ctx, input.triggerType, effectiveClientRequestId),
      periodType: 'DAILY',
      performanceDate: first.performanceDate,
      dateFrom: first.localStart,
      dateTo: last.localEnd,
      businessTimezone,
      triggerType: input.triggerType,
      triggeredByUserId: input.userId ?? null,
      engineVersion: PERFORMANCE_DAILY_ENGINE_VERSION,
      startedAt,
      metadataJson: JSON.stringify({ ...scope, businessTimezone }),
    };

    // A selective retry starts from the owned prior run's logical identity so the durable
    // lineage is resolved from the database, not from a newly invented request key.
    let effectiveRequestKeyHash = retryBase?.requestKeyHash ?? requestKeyHash;
    let effectiveBaseRunData: any = retryBase ? {
      companyId: retryBase.companyId,
      branchId: retryBase.branchId,
      requestKeyHash: retryBase.requestKeyHash,
      clientRequestId: retryBase.clientRequestId,
      clientRequestHash: retryBase.clientRequestHash,
      periodType: retryBase.periodType,
      performanceDate: retryBase.performanceDate,
      dateFrom: retryBase.dateFrom,
      dateTo: retryBase.dateTo,
      businessTimezone: retryBase.businessTimezone,
      triggerType: retryBase.triggerType,
      triggeredByUserId: input.userId ?? retryBase.triggeredByUserId,
      engineVersion: retryBase.engineVersion,
      startedAt,
      metadataJson: retryBase.metadataJson,
    } : baseRunData;
    try {
      const claimed = await this.prisma.$transaction(async (tx) => {
        await acquirePerformanceDailyBoundary(tx, input.ctx, input.dateKeys.join(','));
        if (input.clientRequestId && !retryBase) {
          const conflict = await tx.performanceCalculationRun.findFirst({
            where: { companyId: input.ctx.companyId, branchId: input.ctx.branchId, clientRequestId: input.clientRequestId, triggerType: input.triggerType, requestKeyHash: { not: requestKeyHash } },
            select: { id: true, requestKeyHash: true },
          });
          if (conflict) throw new ConflictException({ messageKey: 'performance.conflictingRequestIdentity', message: 'clientRequestId already used with a different request payload' });
        }
        // Selective retries reuse the owned parent run's exact request identity; a fresh
        // request key must never be used to locate a prior lineage row.
        const existing = await tx.performanceCalculationRun.findUnique({ where: { requestKeyHash: effectiveRequestKeyHash } });
        if (existing) {
          if (['COMPLETED', 'RUNNING', 'PENDING'].includes(String(existing.status))) {
            return { kind: 'existing' as const, run: existing };
          }
          // FAILED/COMPLETED_WITH_ERRORS: allocate a bounded retry from persisted exact lineage.
          const retry = await this.allocateRetry(tx, input, existing, effectiveBaseRunData, effectiveRequestKeyHash);
          if (!retry) return { kind: 'existing' as const, run: existing };
          if (retry.kind === 'existing') return retry;
          if (retry.kind === 'exhausted') return retry;
          effectiveRequestKeyHash = retry.data.requestKeyHash;
          effectiveBaseRunData = retry.data;
        }
        const claimToken = randomUUID();
        const ownerInstanceId = `${hostname()}:${process.pid}`;
        const claimAt = await this.dbNow(tx);
        const run = await tx.performanceCalculationRun.create({ data: { ...effectiveBaseRunData, status: 'RUNNING', claimToken, ownerInstanceId, heartbeatAt: claimAt } });
        return { kind: 'created' as const, run };
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, maxWait: 10000, timeout: 60000 });

      if (claimed.kind === 'exhausted') {
        return {
          ...claimed.run,
          idempotent: false,
          retryExhausted: true,
          errors: [{ code: 'MAX_RETRY_ATTEMPTS_EXHAUSTED', message: `No further retry is permitted after ${MAX_RETRY_ATTEMPTS} attempts` }],
        };
      }
      if (claimed.kind === 'existing') {
        let stale: boolean | null = null;
        try { stale = await this.isRunStale(claimed.run); } catch (e: any) { stale = null; }
        return { ...claimed.run, idempotent: true, stale, staleLookupFailed: stale === null, errors: [] as any[] };
      }
      const run = claimed.run;
      await this.updateRetryAttemptStatus(run.id, 'RUNNING');

      let eligible = 0;
      let calculated = 0;
      let incomplete = 0;
      let notApplicable = 0;
      let failed = 0;
      let unchanged = 0;
      let sourceChanged = 0;
      const errors: any[] = [];

      for (const dateKey of input.dateKeys) {
        const window = parsePerformanceDate(dateKey, businessTimezone);
        let employeeIds = await this.prisma.$transaction(async (tx) => this.eligibleEmployees(tx, input, dateKey, businessTimezone), { maxWait: 10000, timeout: 60000 });
        const priorAttempts = new Map<string, number>();
        if (input.retryFailedOnly && input.retryOfRunId) {
          const failedOutcomes = await this.prisma.performanceDailyEmployeeOutcome.findMany({
            where: {
              runId: input.retryOfRunId,
              companyId: input.ctx.companyId,
              branchId: input.ctx.branchId,
              dateKey,
              retryable: true,
              status: 'ERROR',
            },
            select: { operationalPersonId: true, attempts: true },
          });
          const retryIds = new Set(failedOutcomes.map((o: any) => String(o.operationalPersonId)));
          for (const outcome of failedOutcomes) priorAttempts.set(String(outcome.operationalPersonId), Number(outcome.attempts ?? 1));
          employeeIds = employeeIds.filter((id) => retryIds.has(id));
        }
        const runAttemptNumber = (() => { try { return Math.max(0, Number(JSON.parse((run as any).metadataJson || '{}').retryAttempt ?? 0)); } catch { return 0; } })();
        for (const employeeId of employeeIds) {
          eligible += 1;
          let employeeAttempts = Math.max(priorAttempts.get(employeeId) ?? 0, runAttemptNumber) + 1;
          if (priorAttempts.size === 0 && runAttemptNumber === 0) employeeAttempts = 1;
          let employeeErrorCode: string | null = null;
          let employeeDone = false;
          try {
            const intraday = await this.prisma.$transaction(async (tx) => detectIntradayAssignmentChanges(tx, input.ctx, { start: window.localStart, end: window.localEnd }, employeeId), { maxWait: 10000, timeout: 30000 });
            if (intraday.ambiguous) {
              failed += 1;
              const code = 'INTRADAY_ASSIGNMENT_AMBIGUITY';
              errors.push({ employeeId, dateKey, code, message: `Intraday assignment/context change detected (${intraday.assignmentCount} assignments); deterministic attribution required. assignmentIds=${intraday.assignmentIds.join(',')}`.slice(0, 500) });
              await this.recordEmployeeOutcome(run.id, input, dateKey, employeeId, 'ERROR', code, null, employeeAttempts);
              continue;
            }
          } catch (e: any) {
            failed += 1;
            const code = 'ELIGIBILITY_RESOLUTION_FAILED';
            errors.push({ employeeId, dateKey, code, message: String(e?.message || e).slice(0, 500) });
            await this.recordEmployeeOutcome(run.id, input, dateKey, employeeId, 'ERROR', code, null, employeeAttempts);
            continue;
          }
          let prepared: PreparedDailyCalculation | null = null;
          for (let attempt = 1; attempt <= 3 && !employeeDone; attempt++) {
            try {
              if (input.performanceProfileId) {
                const personCtx = await this.contextService.resolve(employeeId, input.ctx, window.localEnd.toISOString());
                if (personCtx?.performanceProfile?.id !== input.performanceProfileId) { employeeDone = true; break; }
              }
              // Read-only evidence streaming happens before the write transaction opens. The transaction
              // only contains atomic header/KPI/evidence persistence and ownership fencing.
              const calculationInput: DailyCalculationInput = {
                ctx: input.ctx,
                dateKey,
                runId: run.id,
                operationalPersonId: employeeId,
                // Result snapshots inherit the owned parent's trigger for deterministic retry lineage.
                triggerType: String((run as any).triggerType || input.triggerType),
                userId: input.userId,
                recalculate: input.triggerType === 'RECALCULATION' || input.triggerType === 'BACKFILL',
                recalculationReason: input.reason,
                businessTimezone,
                claimToken: (run as any).claimToken,
                employeeAttempts,
                employeeErrorCode,
              };
              prepared = await this.calculator.prepareCalculation(calculationInput);
              const outcome: DailyCalculationOutcome = await this.prisma.$transaction(async (tx) => {
                return this.calculator.persistWithinTransaction(tx, calculationInput, prepared!);
              }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, maxWait: 10000, timeout: 600000 });

              if (outcome.outcome === 'UNCHANGED') unchanged += 1;
              else if (outcome.outcome === 'SOURCE_CHANGED_REQUIRES_RECALCULATION') sourceChanged += 1;
              else if (outcome.status === 'ERROR') failed += 1;
              else if (outcome.status === 'NOT_APPLICABLE') notApplicable += 1;
              else if (outcome.status === 'INCOMPLETE') incomplete += 1;
              else calculated += 1;
              employeeDone = true;
            } catch (e: any) {
              const code = String(e?.code || '');
              const msg = String(e?.message || e);
              if (prepared && typeof this.calculator.abortStaging === 'function') {
                await this.calculator.abortStaging(prepared.stagingKey).catch(() => undefined);
              }
              const transient = code === 'P2034' || code === 'P2002' || /deadlock|write conflict|serialization|could not serialize|2601|2627/i.test(msg);
              if (transient && attempt < 3) {
                await new Promise((r) => setTimeout(r, 50 * attempt));
                continue;
              }
              if (isFatal(e) && !transient) throw e;
              if (transient) {
                // Transient exhaustion: do NOT count as unchanged without equivalence proof.
                // Preserve existing current result; report failure honestly.
                failed += 1;
                const errorCode = code || 'TRANSIENT_CONCURRENCY_EXHAUSTED';
                errors.push({ employeeId, dateKey, code: errorCode, message: msg.slice(0, 500), transientExhausted: true });
                await this.recordEmployeeOutcome(run.id, input, dateKey, employeeId, 'ERROR', errorCode, null, employeeAttempts);
                employeeDone = true;
                continue;
              }
              failed += 1;
              const errorCode = code || 'CALCULATION_FAILED';
              errors.push({ employeeId, dateKey, code: errorCode, message: msg.slice(0, 500) });
              await this.recordEmployeeOutcome(run.id, input, dateKey, employeeId, 'ERROR', errorCode, null, employeeAttempts);
              employeeDone = true;
            }
          }
          try {
            const hb: Array<{ count: number }> = await this.prisma.$queryRaw`
              DECLARE @now datetime2 = SYSUTCDATETIME();
              UPDATE [dbo].[performance_calculation_runs]
              SET [heartbeatAt] = @now
              WHERE [id] = ${run.id}
                AND [claimToken] = ${(run as any).claimToken}
                AND [status] = 'RUNNING';
              SELECT @@ROWCOUNT AS [count];
            `;
            if (Number(hb[0]?.count ?? 0) === 0) {
              const err: any = new Error('RUN_OWNERSHIP_LOST');
              err.code = 'RUN_OWNERSHIP_LOST';
              throw err;
            }
          } catch (e: any) {
            if (String(e?.code || '') === 'RUN_OWNERSHIP_LOST') throw e;
            // Observable heartbeat failure must influence execution safety. Do not continue protected writes.
            errors.push({ employeeId, dateKey, code: 'HEARTBEAT_RENEWAL_FAILED', message: String(e?.message || e).slice(0, 500) });
            const hbErr: any = new Error('HEARTBEAT_RENEWAL_FAILED');
            hbErr.code = 'HEARTBEAT_RENEWAL_FAILED';
            throw hbErr;
          }
        }
      }

      const status = failed > 0 ? 'COMPLETED_WITH_ERRORS' : 'COMPLETED';
      const completed = await this.prisma.$transaction(async (tx) => {
        const finishedAt = await this.dbNow(tx);
        const guarded = await tx.performanceCalculationRun.updateMany({
          where: { id: run.id, claimToken: (run as any).claimToken ?? undefined, status: 'RUNNING' },
          data: {
            status,
            completedAt: finishedAt,
            heartbeatAt: finishedAt,
            eligibleEmployees: eligible,
            calculated,
            incomplete,
            notApplicable,
            failed,
            unchanged,
            sourceChanged,
            metadataJson: JSON.stringify({
              ...(() => { try { return JSON.parse((run as any).metadataJson || '{}'); } catch { return {}; } })(),
              finalizedAt: finishedAt.toISOString(),
              partialRecovery: {
                required: failed > 0 || incomplete > 0 || sourceChanged > 0,
                failed,
                incomplete,
                sourceChanged,
                retryRequired: failed > 0,
                failedEmployeeDateKeys: errors.filter((e: any) => e?.employeeId && e?.dateKey).map((e: any) => ({ employeeId: e.employeeId, dateKey: e.dateKey, code: e.code ?? null })).slice(0, 500),
              },
            }),
            errorSummary: errors.length ? JSON.stringify({ version: 1, retryAttempt: (() => { try { return Number(JSON.parse((run as any).metadataJson || '{}').retryAttempt ?? 0); } catch { return 0; } })(), errors, partialRecoveryRequired: failed > 0 }).slice(0, 4000) : null,
          },
        });
        if (guarded.count === 0) {
          const current = await tx.performanceCalculationRun.findUnique({ where: { id: run.id } });
          throw new ConflictException({ messageKey: 'performance.runOwnershipLost', message: 'Run ownership lost before finalization; stale worker prevented from overwriting result.' , currentStatus: (current as any)?.status });
        }
        await tx.performanceDailyRetryAttempt.updateMany({
          where: { runId: run.id },
          data: {
            status: failed > 0 ? 'RETRY_REQUIRED' : 'COMPLETED',
            completedAt: finishedAt,
          },
        });
        const updated = await tx.performanceCalculationRun.findUnique({ where: { id: run.id } });
        await this.audit.logWithClientBusiness(tx, {
          userId: input.userId,
          action: this.auditAction(input.triggerType),
          entity: 'PerformanceCalculationRun',
          entityId: run.id,
          companyId: input.ctx.companyId,
          branchId: input.ctx.branchId,
          reason: input.reason,
          metadata: {
            triggerType: input.triggerType,
            dateFrom: first.dateKey,
            dateTo: last.dateKey,
            businessTimezone,
            eligible,
            calculated,
            incomplete,
            notApplicable,
            failed,
            unchanged,
            sourceChanged,
            engineVersion: PERFORMANCE_DAILY_ENGINE_VERSION,
            requestedDailyResultId: input.requestedDailyResultId ?? null,
            requestedRevision: input.requestedRevision ?? null,
            requestedRevisionWasStale: input.requestedRevisionWasStale === true,
            resolvedToCurrentLogicalIdentity: input.requestedRevisionWasStale === true ? true : false,
            retryAttempt: (() => { try { return Number(JSON.parse((run as any).metadataJson || '{}').retryAttempt ?? 0); } catch { return 0; } })(),
            previousAttemptRunId: (() => { try { return JSON.parse((run as any).metadataJson || '{}').previousAttemptRunId ?? null; } catch { return null; } })(),
            partialRecoveryRequired: failed > 0 || incomplete > 0 || sourceChanged > 0,
          },
        });
        return updated;
      }, { maxWait: 10000, timeout: 60000 });
      return { ...completed, idempotent: false, errors };
    } catch (e: any) {
      if (e instanceof ConflictException) {
        if ((effectiveBaseRunData as any).id) await this.updateRetryAttemptStatus((effectiveBaseRunData as any).id, 'FAILED').catch(() => undefined);
        throw e;
      }
      const code = String(e?.code || '');
      const msg = String(e?.message || e);
      const uniqueConflict = code === 'P2002' || /2601|2627|duplicate|unique/i.test(msg);
      if (uniqueConflict) {
        const existing = await this.prisma.performanceCalculationRun.findUnique({ where: { requestKeyHash: effectiveRequestKeyHash } }).catch(() => null);
        if (existing) { let stale: boolean | null = null; try { stale = await this.isRunStale(existing); } catch { stale = null; } return { ...existing, idempotent: true, stale, staleLookupFailed: stale === null, errors: [] as any[] }; }
        if (input.clientRequestId) {
          const conflict = await this.prisma.performanceCalculationRun.findFirst({
            where: { companyId: input.ctx.companyId, branchId: input.ctx.branchId, clientRequestId: input.clientRequestId, requestKeyHash: { not: effectiveRequestKeyHash } },
            select: { id: true },
          }).catch(() => null);
          if (conflict) throw new ConflictException({ messageKey: 'performance.conflictingRequestIdentity', message: 'clientRequestId already used with a different request payload' });
        }
      }
      const message = msg.slice(0, 4000);
      const failed = await this.prisma.$transaction(async (tx) => {
        const existing = await tx.performanceCalculationRun.findUnique({ where: { requestKeyHash: effectiveRequestKeyHash } });
        const data = { status: 'FAILED', completedAt: await this.dbNow(tx), errorSummary: message };
        if (existing) return tx.performanceCalculationRun.update({ where: { id: existing.id }, data });
        return tx.performanceCalculationRun.create({ data: { ...effectiveBaseRunData, ...data } });
      }).catch(async () => {
        const existing = await this.prisma.performanceCalculationRun.findUnique({ where: { requestKeyHash: effectiveRequestKeyHash } });
        return existing ?? { ...effectiveBaseRunData, id: 'unknown', status: 'FAILED', errorSummary: message };
      });
      if ((failed as any)?.id) await this.updateRetryAttemptStatus((failed as any).id, 'FAILED').catch(() => undefined);
      await Promise.resolve(this.audit.logBusiness({
        userId: input.userId,
        action: 'PERFORMANCE_DAILY_RUN_FAILED',
        entity: 'PerformanceCalculationRun',
        entityId: (failed as any).id,
        companyId: input.ctx.companyId,
        branchId: input.ctx.branchId,
        reason: input.reason,
        metadata: { triggerType: input.triggerType, error: message, engineVersion: PERFORMANCE_DAILY_ENGINE_VERSION, businessTimezone },
      })).catch(() => undefined);
      return { ...failed, idempotent: false, errors: [{ message }] };
    }
  }
}
