import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { hostname } from 'os';
import { randomUUID } from 'crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { ActiveOperationalContext } from '../../../common/operational-context/operational-context.types';
import { PerformanceContextService } from '../context/performance-context.service';
import { EmployeeDailyPerformanceCalculator, DailyCalculationInput, DailyCalculationOutcome } from './employee-performance-daily-calculator.service';
import {
  PERFORMANCE_DAILY_ENGINE_VERSION,
  PERFORMANCE_DAILY_MAX_BATCH,
  PERFORMANCE_DAILY_MAX_BACKFILL_DAYS,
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
}

const MAX_RETRY_ATTEMPTS = 5;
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

  private auditAction(triggerType: string) {
    if (triggerType === 'SCHEDULED') return 'PERFORMANCE_DAILY_SCHEDULED_CALCULATE';
    if (triggerType === 'BACKFILL') return 'PERFORMANCE_DAILY_BACKFILL';
    if (triggerType === 'RECALCULATION') return 'PERFORMANCE_DAILY_RECALCULATE';
    return 'PERFORMANCE_DAILY_MANUAL_CALCULATE';
  }


  async recoverStaleRuns(olderThanMinutes = 120) {
    const cutoff = new Date(Date.now() - olderThanMinutes * 60 * 1000);
    const stale = await this.prisma.performanceCalculationRun.findMany({
      where: {
        status: 'RUNNING',
        OR: [
          { heartbeatAt: { lt: cutoff } },
          { heartbeatAt: null, startedAt: { lt: cutoff } },
        ],
      },
      select: { id: true, companyId: true, branchId: true, claimToken: true },
      take: 100,
    });
    let recovered = 0;
    for (const run of stale) {
      const res = await this.prisma.performanceCalculationRun.updateMany({
        where: { id: run.id, status: 'RUNNING', claimToken: run.claimToken ?? undefined, OR: [{ heartbeatAt: { lt: cutoff } }, { heartbeatAt: null, startedAt: { lt: cutoff } }] },
        data: { status: 'FAILED', completedAt: new Date(), recoveredAt: new Date(), recoveryReason: 'STALE_HEARTBEAT', errorSummary: 'Interrupted RUNNING run recovered by stale-heartbeat policy; retry required.' },
      }).catch(() => ({ count: 0 }));
      if ((res as any).count > 0) recovered += 1;
    }
    return { recovered, scanned: stale.length };
  }
  async run(input: DailyRunInput) {
    const businessTimezone = await this.resolveTimezone(input);
    this.validate(input, businessTimezone);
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
      startedAt: new Date(),
      metadataJson: JSON.stringify({ ...scope, businessTimezone }),
    };

    let effectiveRequestKeyHash = requestKeyHash;
    let effectiveBaseRunData = baseRunData;
    try {
      const claimed = await this.prisma.$transaction(async (tx) => {
        await acquirePerformanceDailyBoundary(tx, input.ctx, input.dateKeys.join(','));
        if (input.clientRequestId) {
          const conflict = await tx.performanceCalculationRun.findFirst({
            where: { companyId: input.ctx.companyId, branchId: input.ctx.branchId, clientRequestId: input.clientRequestId, triggerType: input.triggerType, requestKeyHash: { not: requestKeyHash } },
            select: { id: true, requestKeyHash: true },
          });
          if (conflict) throw new ConflictException({ messageKey: 'performance.conflictingRequestIdentity', message: 'clientRequestId already used with a different request payload' });
        }
        const existing = await tx.performanceCalculationRun.findUnique({ where: { requestKeyHash } });
        if (existing) {
          if (['COMPLETED', 'RUNNING', 'PENDING'].includes(String(existing.status))) {
            return { kind: 'existing' as const, run: existing };
          }
          // FAILED/COMPLETED_WITH_ERRORS: allow bounded retry with a new request key, preserving history.
          const parentClientRequestId = baseRunData.clientRequestId;
          const priorRetryCount = await tx.performanceCalculationRun.count({
            where: {
              companyId: input.ctx.companyId, branchId: input.ctx.branchId, triggerType: input.triggerType,
              clientRequestId: { startsWith: `${this.INTERNAL_RETRY_PREFIX}${parentClientRequestId}:attempt:` },
            },
          });
          if (priorRetryCount >= MAX_RETRY_ATTEMPTS) return { kind: 'existing' as const, run: existing };
          const previousAttemptRunId = existing.id;
          const previousAttemptNumber = (() => { try { return Number(JSON.parse(existing.metadataJson || '{}').retryAttempt ?? 0); } catch { return 0; } })();
          let allocatedRetry: any = null;
          for (let attempt = Math.max(1, priorRetryCount + 1, previousAttemptNumber + 1); attempt <= MAX_RETRY_ATTEMPTS; attempt++) {
            const retryClientRequestId = `${this.INTERNAL_RETRY_PREFIX}${parentClientRequestId}:attempt:${attempt}`;
            const retryRequestKeyHash = runRequestHash(input.ctx, input.dateKeys, input.triggerType, { ...scope, retryAttempt: attempt, parentClientRequestId, previousAttemptRunId });
            const existingRetry = await tx.performanceCalculationRun.findUnique({ where: { requestKeyHash: retryRequestKeyHash } });
            if (existingRetry) { allocatedRetry = { kind: 'existing' as const, run: existingRetry }; break; }
            effectiveRequestKeyHash = retryRequestKeyHash;
            effectiveBaseRunData = {
              ...baseRunData,
              requestKeyHash: retryRequestKeyHash,
              clientRequestId: retryClientRequestId,
              clientRequestHash: clientRequestHash(input.ctx, input.triggerType, retryClientRequestId),
              metadataJson: JSON.stringify({
                ...scope,
                businessTimezone,
                retryAttempt: attempt,
                maxRetryAttempts: MAX_RETRY_ATTEMPTS,
                previousAttemptRunId,
                previousAttemptNumber,
                parentClientRequestId,
                parentRequestKeyHash: requestKeyHash,
                retryReason: 'PRIOR_ATTEMPT_FAILED_OR_INCOMPLETE',
              }),
            };
            allocatedRetry = null;
            break;
          }
          if (allocatedRetry) return allocatedRetry;
        }
        const claimToken = randomUUID();
        const ownerInstanceId = `${hostname()}:${process.pid}`;
        const run = await tx.performanceCalculationRun.create({ data: { ...effectiveBaseRunData, status: 'RUNNING', claimToken, ownerInstanceId, heartbeatAt: new Date() } });
        return { kind: 'created' as const, run };
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, maxWait: 10000, timeout: 60000 });

      if (claimed.kind === 'existing') {
        let stale: boolean | null = null;
        try { stale = await this.isRunStale(claimed.run); } catch (e: any) { stale = null; }
        return { ...claimed.run, idempotent: true, stale, staleLookupFailed: stale === null, errors: [] as any[] };
      }
      const run = claimed.run;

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
        const employeeIds = await this.prisma.$transaction(async (tx) => this.eligibleEmployees(tx, input, dateKey, businessTimezone), { maxWait: 10000, timeout: 60000 });
        for (const employeeId of employeeIds) {
          eligible += 1;
          let employeeDone = false;
          try {
            const intraday = await this.prisma.$transaction(async (tx) => detectIntradayAssignmentChanges(tx, input.ctx, { start: window.localStart, end: window.localEnd }, employeeId), { maxWait: 10000, timeout: 30000 });
            if (intraday.ambiguous) {
              failed += 1;
              errors.push({ employeeId, dateKey, code: 'INTRADAY_ASSIGNMENT_AMBIGUITY', message: `Intraday assignment/context change detected (${intraday.assignmentCount} assignments); deterministic attribution required. assignmentIds=${intraday.assignmentIds.join(',')}`.slice(0, 500) });
              continue;
            }
          } catch (e: any) {
            failed += 1;
            errors.push({ employeeId, dateKey, code: 'ELIGIBILITY_RESOLUTION_FAILED', message: String(e?.message || e).slice(0, 500) });
            continue;
          }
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
                triggerType: input.triggerType,
                userId: input.userId,
                recalculate: input.triggerType === 'RECALCULATION' || input.triggerType === 'BACKFILL',
                recalculationReason: input.reason,
                businessTimezone,
                claimToken: (run as any).claimToken,
              };
              const prepared = await this.calculator.prepareCalculation(calculationInput);
              const outcome: DailyCalculationOutcome = await this.prisma.$transaction(async (tx) => {
                return this.calculator.persistWithinTransaction(tx, calculationInput, prepared);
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
                errors.push({ employeeId, dateKey, code: code || 'TRANSIENT_CONCURRENCY_EXHAUSTED', message: msg.slice(0, 500), transientExhausted: true });
                employeeDone = true;
                continue;
              }
              failed += 1;
              errors.push({ employeeId, dateKey, message: msg.slice(0, 500) });
              employeeDone = true;
            }
          }
          try {
            const hb = await this.prisma.performanceCalculationRun.updateMany({ where: { id: run.id, claimToken: (run as any).claimToken, status: 'RUNNING' }, data: { heartbeatAt: new Date() } });
            if ((hb as any).count === 0) {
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
        const guarded = await tx.performanceCalculationRun.updateMany({
          where: { id: run.id, claimToken: (run as any).claimToken ?? undefined, status: 'RUNNING' },
          data: {
            status,
            completedAt: new Date(),
            heartbeatAt: new Date(),
            eligibleEmployees: eligible,
            calculated,
            incomplete,
            notApplicable,
            failed,
            unchanged,
            sourceChanged,
            metadataJson: JSON.stringify({
              ...(() => { try { return JSON.parse((run as any).metadataJson || '{}'); } catch { return {}; } })(),
              finalizedAt: new Date().toISOString(),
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
      if (e instanceof ConflictException) throw e;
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
        const data = { status: 'FAILED', completedAt: new Date(), errorSummary: message };
        if (existing) return tx.performanceCalculationRun.update({ where: { id: existing.id }, data });
        return tx.performanceCalculationRun.create({ data: { ...effectiveBaseRunData, ...data } });
      }).catch(async () => {
        const existing = await this.prisma.performanceCalculationRun.findUnique({ where: { requestKeyHash: effectiveRequestKeyHash } });
        return existing ?? { ...effectiveBaseRunData, id: 'unknown', status: 'FAILED', errorSummary: message };
      });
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
