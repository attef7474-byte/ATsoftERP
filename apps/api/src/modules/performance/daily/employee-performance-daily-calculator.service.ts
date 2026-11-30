import { Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { ActiveOperationalContext } from '../../../common/operational-context/operational-context.types';
import { PerformanceScoringService } from '../scoring/performance-scoring.service';
import {
  PERFORMANCE_DAILY_CALCULATION_VERSION,
  PERFORMANCE_DAILY_ENGINE_VERSION,
  PERFORMANCE_DAILY_EVIDENCE_PAGE_SIZE,
  PERFORMANCE_DAILY_EVIDENCE_PERSIST_BATCH,
  PERFORMANCE_DAILY_EVIDENCE_STAGE_READ_LIMIT,
  PERFORMANCE_DAILY_EVIDENCE_STAGING_BATCH_SIZE,
} from './performance-daily.constants';
import { dailyIdentityHash, evidencePayloadHash, parsePerformanceDate, resolveBusinessTimezone, sourceFingerprint, stableStringify } from './performance-daily.util';

export interface DailyCalculationInput {
  ctx: ActiveOperationalContext;
  dateKey: string;
  runId: string;
  operationalPersonId: string;
  triggerType: string;
  userId?: string | null;
  recalculate?: boolean;
  recalculationReason?: string | null;
  businessTimezone?: string;
  claimToken?: string | null;
  /** P4-FINAL-03: preserved per-employee attempt number for durable selective retry. */
  employeeAttempts?: number;
  employeeErrorCode?: string | null;
}

export interface DailyCalculationOutcome {
  outcome: 'CALCULATED' | 'UNCHANGED' | 'SOURCE_CHANGED_REQUIRES_RECALCULATION' | 'ERROR';
  resultId: string;
  revision: number;
  status: string;
  sourceFingerprint: string;
  error?: string | null;
}

export interface PreparedDailyCalculation {
  businessTimezone: string;
  window: ReturnType<typeof parsePerformanceDate>;
  simulation: any;
  mapped: any;
  /** Stable key selecting only this employee/day/run's durable staging batches. */
  stagingKey: string;
  /** Expected full-evidence count per KPI code, from the canonical evidence hasher. */
  expectedEvidenceCount: Map<string, number>;
  /** KPIs whose source stream refused truncation; their staged rows are aborted, never published. */
  truncatedKpiCodes: Set<string>;
  /** SQL Server transaction snapshot authority used by all source reads. */
  snapshotAt: Date;
}

const dec = (v: any) => (v === null || v === undefined || v === '' ? null : new Prisma.Decimal(v));
const json = (v: any, limit = 4000) => {
  if (v === null || v === undefined) return null;
  try { return stableStringify(v).slice(0, limit); } catch { return JSON.stringify(String(v)).slice(0, limit); }
};
const text = (v: any, limit = 4000) => (v === null || v === undefined ? null : String(v).slice(0, limit));

type DailyEvidenceSinkMeta = { kpiCode?: string; kpiId?: string; batchHash?: string; rowCount?: number };
type DailyEvidenceSink = {
  push(batch: any[], meta?: DailyEvidenceSinkMeta): Promise<void> | void;
  abort?(meta?: DailyEvidenceSinkMeta): Promise<void> | void;
};

@Injectable()
export class EmployeeDailyPerformanceCalculator {
  constructor(private prisma: PrismaService, private scoring: PerformanceScoringService) {}

  /** DB-authoritative lifecycle time; never the host clock. */
  private async dbNow(db: Prisma.TransactionClient | any = this.prisma): Promise<Date> {
    const rows: any[] = await db.$queryRawUnsafe('SELECT SYSUTCDATETIME() AS value');
    const value = rows?.[0]?.value;
    const parsed = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(parsed.getTime())) throw new Error('SERVER_TIME_UNAVAILABLE');
    return parsed;
  }

  /** DB-authoritative snapshot time; never the host clock. */
  private async snapshotAt(db: Prisma.TransactionClient | any): Promise<Date> {
    const rows: any[] = await db.$queryRawUnsafe('SELECT SYSUTCDATETIME() AS snapshotAt');
    const value = rows?.[0]?.snapshotAt;
    const parsed = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(parsed.getTime())) throw new Error('SNAPSHOT_TIME_UNAVAILABLE');
    return parsed;
  }

  /** Single canonical Phase 2 raw + Phase 3 scoring path. No second formula and no source mutation. */
  private async simulateOne(
    input: DailyCalculationInput,
    evidenceSink?: DailyEvidenceSink,
    db: Prisma.TransactionClient | any = this.prisma,
    snapshotAt?: Date,
  ) {
    const businessTimezone = input.businessTimezone || await resolveBusinessTimezone(db, input.ctx);
    const window = parsePerformanceDate(input.dateKey, businessTimezone);
    const at = snapshotAt ?? await this.snapshotAt(db);
    const simulation = await this.scoring.simulate(
      {
        operationalPersonId: input.operationalPersonId,
        performanceDate: window.dateKey,
        dateFrom: window.localStart.toISOString(),
        dateTo: window.localEnd.toISOString(),
        evidenceLimit: PERFORMANCE_DAILY_EVIDENCE_PAGE_SIZE * 200,
        collectAllEvidence: true,
        businessTimezone,
        evidenceSink,
        snapshotAt: at.toISOString(),
      },
      input.ctx,
      input.userId ?? undefined,
      db,
    );
    return { window, simulation, businessTimezone, snapshotAt: at };
  }

  /** Read-only fingerprint probe. Executes canonical simulation but never writes. */
  async previewFingerprint(ctx: ActiveOperationalContext, operationalPersonId: string, performanceDate: Date | string, businessTimezone?: string) {
    const dateKey = typeof performanceDate === 'string' ? performanceDate.slice(0, 10) : performanceDate.toISOString().slice(0, 10);
    const { window, simulation } = await this.simulateOne({
      ctx, dateKey, runId: 'preview', operationalPersonId, triggerType: 'MANUAL', businessTimezone,
    });
    const mapped = this.mapSimulation(simulation, window);
    return {
      fingerprint: mapped.fingerprint,
      status: mapped.status,
      completenessPercent: mapped.completenessPercent.toString(),
      window,
    };
  }

  private mapSimulation(simulation: any, window: ReturnType<typeof parsePerformanceDate>, thrownError?: string) {
    const kpis: any[] = Array.isArray(simulation?.kpis) ? simulation.kpis : [];
    const sourceErrors: any[] = Array.isArray(simulation?.sourceErrors) ? simulation.sourceErrors : [];
    const readinessStatus = simulation?.readiness?.status ?? (simulation?.reason === 'NO_PROFILE' ? 'NO_PROFILE' : simulation?.status ?? 'UNKNOWN');
    const truncationIssues = new Set(['evidenceHardMaxExceeded', 'evidenceTruncated', 'EVIDENCE_HARD_MAX_EXCEEDED']);
    const hasTruncatedEvidence = kpis.some((k: any) => {
      const issues = Array.isArray(k?.dataQuality?.issues) ? k.dataQuality.issues : [];
      return issues.some((i: any) => truncationIssues.has(String(i)));
    });
    const complete = !hasTruncatedEvidence
      && simulation?.status === 'PREVIEW'
      && readinessStatus === 'READY_FOR_SCORING'
      && simulation?.provisionalTotal !== null
      && simulation?.provisionalTotal !== undefined;
    const technicalError = thrownError || (sourceErrors.length > 0 ? sourceErrors.map((e) => `${e.code || e.kpiId}: ${e.message}`).join('; ') : undefined);
    const status = technicalError ? 'ERROR' : complete ? 'CALCULATED' : 'INCOMPLETE';
    const statusReason = technicalError
      ? 'SOURCE_ADAPTER_FAILURE'
      : hasTruncatedEvidence
        ? 'EVIDENCE_INCOMPLETE_OR_TRUNCATED'
        : simulation?.reason || (complete ? null : simulation?.status || 'INCOMPLETE_CONFIGURATION');
    const requiredKpiCount = kpis.filter((k) => k?.isRequired).length;
    const calculatedKpiCount = kpis.filter((k) => k?.score !== null && k?.score !== undefined).length;
    const missingKpiCount = kpis.filter((k) => !k?.isInformational && (k?.rawStatus !== 'CALCULABLE' || k?.score === null || k?.score === undefined)).length;
    const informationalKpiCount = kpis.filter((k) => k?.isInformational).length;
    const totalEvidenceCount = kpis.reduce((sum, k) => sum + Number(k?.evidenceCount || (k?.evidence || []).length || 0), 0);
    const exclusionCount = kpis.reduce((sum, k) => sum + Number(k?.excluded?.count || 0), 0);
    return {
      status,
      statusReason: text(statusReason, 100),
      errorDetail: text(technicalError, 4000),
      configurationCoverageStatus: text(readinessStatus, 50),
      performanceProfileId: simulation?.performanceProfile?.id ?? null,
      performanceProfileCodeSnapshot: text(simulation?.performanceProfile?.code, 100),
      performanceProfileNameSnapshot: text(simulation?.performanceProfile?.name, 200),
      assignmentSnapshot: text(simulation?.employee?.organization?.department?.name || simulation?.employee?.organization?.jobTitle?.name || null, 300),
      supervisorNameSnapshot: text(simulation?.employee?.supervisor?.name, 200),
      supervisorCodeSnapshot: text(simulation?.employee?.supervisor?.code, 100),
      weightedScore: status === 'CALCULATED' ? dec(simulation.provisionalTotal) : null,
      completenessPercent: dec(simulation?.completenessPercent ?? 0) ?? new Prisma.Decimal(0),
      requiredKpiCount,
      calculatedKpiCount,
      missingKpiCount,
      informationalKpiCount,
      totalEvidenceCount,
      exclusionCount,
      sourceWindowStart: window.localStart,
      sourceWindowEnd: window.localEnd,
      fingerprint: sourceFingerprint(kpis, sourceErrors, status, technicalError ?? null),
      kpis,
    };
  }

  private evidenceRows(kpi: any, dailyResultId: string, companyId: string) {
    return (Array.isArray(kpi?.evidence) ? kpi.evidence : []).map((e: any) => {
      const contribution = e?.contribution;
      const contributionType = contribution && typeof contribution === 'object' && contribution.type
        ? String(contribution.type)
        : 'RAW_CONTRIBUTION';
      let occurredAt: Date | null = null;
      if (e?.occurredAt) {
        const parsed = new Date(e.occurredAt);
        if (!Number.isNaN(parsed.getTime())) occurredAt = parsed;
      }
      return {
        dailyResultId,
        companyId,
        sourceType: text(e?.sourceType, 100) || 'UNKNOWN',
        sourceId: text(e?.sourceId, 1000) || '',
        sourceNumber: text(e?.sourceNumber, 200),
        occurredAt,
        contributionType,
        contributionValueJson: json(contribution, 2000),
        contextJson: json(e?.context, 2000),
      };
    });
  }

  /**
   * Read-only canonical simulation inside one SQL Server SERIALIZABLE transaction. Evidence is
   * streamed in bounded batches into durable staging; no full evidence array is accumulated
   * in application memory and no concurrent source mutation can change the evidence view
   * observed by this calculation. Prisma 7.x rejects a SNAPSHOT interactive-transaction level,
   * so SERIALIZABLE is the supported DB-authoritative consistent-view primitive.
   */
  async prepareCalculation(input: DailyCalculationInput): Promise<PreparedDailyCalculation> {
    const stagingKey = `${input.runId}:${dailyIdentityHash(input.ctx, input.operationalPersonId, input.dateKey)}:${randomUUID().slice(0, 12)}`;
    let batchIndex = 0;
    // All staging writes must occur on the same SERIALIZABLE transaction as the source reads,
    // otherwise a rollback would leave premature rows outside the consistent source view.
    let activeDb: any = this.prisma;
    const writeBatch = async (batch: any[], meta?: DailyEvidenceSinkMeta, status = 'STAGED') => {
      if (!batch.length) return;
      const kpiCode = String(meta?.kpiCode || meta?.kpiId || 'UNKNOWN').slice(0, 100);
      const payloadJson = stableStringify(batch);
      const batchHash = evidencePayloadHash(batch);
      // The stream producer hashes every batch before handing it over. Independent
      // recomputation here prevents a mutated/misattributed batch from being staged.
      if (meta?.batchHash && meta.batchHash !== batchHash) {
        const err: any = new Error(`EVIDENCE_BATCH_HASH_MISMATCH:${kpiCode}:${batchIndex}`);
        err.code = 'EVIDENCE_BATCH_HASH_MISMATCH';
        throw err;
      }
      if (meta?.rowCount != null && Number(meta.rowCount) !== batch.length) {
        const err: any = new Error(`EVIDENCE_BATCH_COUNT_MISMATCH:${kpiCode}:${batch.length}:${meta.rowCount}`);
        err.code = 'EVIDENCE_BATCH_COUNT_MISMATCH';
        throw err;
      }
      const now = await this.dbNow(activeDb);
      await activeDb.performanceEvidenceStagingBatch.createMany({
        data: [{
          stagingKey,
          runId: input.runId,
          companyId: input.ctx.companyId,
          branchId: input.ctx.branchId,
          kpiCode,
          kpiId: String(meta?.kpiId || kpiCode),
          batchIndex: batchIndex++,
          rowCount: batch.length,
          payloadJson,
          payloadHash: batchHash,
          status,
          createdAt: now,
          updatedAt: now,
        }],
      });
    };
    const evidenceSink: DailyEvidenceSink = {
      push: async (batch, meta) => writeBatch(batch, meta),
      abort: async (meta) => {
        const where: any = { stagingKey, status: 'STAGED' };
        if (meta?.kpiCode) where.kpiCode = String(meta.kpiCode).slice(0, 100);
        await activeDb.performanceEvidenceStagingBatch.updateMany({
          where,
          data: { status: 'ABORTED', updatedAt: await this.dbNow(activeDb) },
        });
      },
    };
    try {
      const { simulation, window, businessTimezone, snapshotAt } = await this.prisma.$transaction(
        async (tx) => {
          activeDb = tx;
          return this.simulateOne({ ...input }, evidenceSink, tx);
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, maxWait: 10000, timeout: 600000 },
      );
      const expectedEvidenceCount = new Map<string, number>();
      const truncatedKpiCodes = new Set<string>();
      for (const kpi of Array.isArray(simulation?.kpis) ? simulation.kpis : []) {
        const code = String(kpi?.kpi?.code || 'UNKNOWN');
        const fingerprint = kpi?.evidenceFingerprint;
        const truncated = kpi?.evidenceTruncated === true
          || (Array.isArray(kpi?.dataQuality?.issues)
            && kpi.dataQuality.issues.some((issue: any) => ['evidenceHardMaxExceeded', 'evidenceTruncated', 'EVIDENCE_HARD_MAX_EXCEEDED'].includes(String(issue))));
        if (truncated) {
          truncatedKpiCodes.add(code);
          expectedEvidenceCount.set(code, 0);
          continue;
        }
        expectedEvidenceCount.set(code, Math.max(0, Number(fingerprint?.count ?? kpi?.evidenceCount ?? 0)));
      }
      return {
        businessTimezone,
        window,
        simulation,
        mapped: this.mapSimulation(simulation, window),
        stagingKey,
        expectedEvidenceCount,
        truncatedKpiCodes,
        snapshotAt,
      };
    } catch (error) {
      await this.prisma.performanceEvidenceStagingBatch.updateMany({
        where: { stagingKey, status: 'STAGED' },
        data: { status: 'ABORTED', updatedAt: await this.dbNow() },
      }).catch(() => undefined);
      throw error;
    } finally {
      activeDb = this.prisma;
    }
  }

  /** Reclaims staging rows from interrupted calculations using DB-authoritative time. */
  async cleanupAbandonedStaging(olderThanMinutes = 120): Promise<number> {
    // Terminal ABANDONED is explicit: those rows are never eligible for publication.
    const affected = await this.prisma.$executeRaw`
      UPDATE [dbo].[performance_evidence_staging_batches]
      SET [status] = 'ABANDONED', [updatedAt] = SYSUTCDATETIME()
      WHERE [status] = 'STAGED'
        AND [createdAt] < DATEADD(MINUTE, -${olderThanMinutes}, SYSUTCDATETIME())
    `;
    return Number(affected ?? 0);
  }

  /** Marks all staged rows for a key as aborted. Used when no result is published or a write transaction fails. */
  async abortStaging(stagingKey: string): Promise<void> {
    await this.prisma.performanceEvidenceStagingBatch.updateMany({
      where: { stagingKey, status: 'STAGED' },
      data: { status: 'ABORTED', updatedAt: await this.dbNow() },
    });
  }

  private async abortStagingWithinTransaction(tx: Prisma.TransactionClient, stagingKey: string): Promise<void> {
    await tx.performanceEvidenceStagingBatch.updateMany({
      where: { stagingKey, status: 'STAGED' },
      data: { status: 'ABORTED', updatedAt: await this.dbNow(tx) },
    });
  }

  private async upsertEmployeeOutcomeWithinTransaction(
    tx: Prisma.TransactionClient,
    input: DailyCalculationInput,
    dateKey: string,
    status: string,
    errorCode: string | null,
    resultId: string | null,
  ): Promise<void> {
    await tx.performanceDailyEmployeeOutcome.upsert({
      where: {
        runId_operationalPersonId_dateKey: {
          runId: input.runId,
          operationalPersonId: input.operationalPersonId,
          dateKey,
        },
      },
      create: {
        runId: input.runId,
        companyId: input.ctx.companyId,
        branchId: input.ctx.branchId,
        operationalPersonId: input.operationalPersonId,
        dateKey,
        status,
        errorCode,
        resultId,
        retryable: status === 'ERROR',
        attempts: Math.max(1, Number(input.employeeAttempts ?? 1)),
      },
      update: {
        status,
        errorCode,
        resultId,
        retryable: status === 'ERROR',
        attempts: Math.max(1, Number(input.employeeAttempts ?? 1)),
      },
    });
  }

  /** Fences every durable write in the persistence transaction against stale run ownership. */
  private async assertRunOwnershipWithinTransaction(tx: Prisma.TransactionClient, input: DailyCalculationInput): Promise<void> {
    if (!input.claimToken) return;
    const owner = await tx.performanceCalculationRun.findFirst({
      where: { id: input.runId, companyId: input.ctx.companyId, branchId: input.ctx.branchId, status: 'RUNNING', claimToken: input.claimToken },
      select: { id: true },
    });
    if (!owner) {
      const err: any = new Error('RUN_OWNERSHIP_LOST');
      err.code = 'RUN_OWNERSHIP_LOST';
      throw err;
    }
  }

  /** Header + KPI snapshots + evidence are persisted atomically. Old revisions are never deleted or mutated. */
  async persistWithinTransaction(tx: Prisma.TransactionClient, input: DailyCalculationInput, prepared: PreparedDailyCalculation): Promise<DailyCalculationOutcome> {
    const { businessTimezone, window, mapped, stagingKey, expectedEvidenceCount, truncatedKpiCodes } = prepared;
    await this.assertRunOwnershipWithinTransaction(tx, input);
    const identityHash = dailyIdentityHash(input.ctx, input.operationalPersonId, window.dateKey);
    const lifecycleAt = await this.dbNow(tx);

    // Any staged evidence for a truncated/refused KPI is terminal: abort it inside this
    // transaction so it can never be published by a later consumer or cleanup race.
    if (truncatedKpiCodes.size > 0) {
      await tx.performanceEvidenceStagingBatch.updateMany({
        where: { stagingKey, status: 'STAGED', kpiCode: { in: [...truncatedKpiCodes] } },
        data: { status: 'ABORTED', updatedAt: lifecycleAt },
      });
    }

    // Count reconciliation happens before any durable daily result becomes visible.
    const stagedCounts: any[] = (tx as any).performanceEvidenceStagingBatch.groupBy
      ? await (tx as any).performanceEvidenceStagingBatch.groupBy({
          by: ['kpiCode'],
          where: { stagingKey, status: 'STAGED' },
          _sum: { rowCount: true },
        })
      : [];
    const stagedByCode = new Map<string, number>(stagedCounts.map((row: any) => [String(row.kpiCode), Number(row._sum?.rowCount ?? 0)]));
    for (const [code, expected] of expectedEvidenceCount.entries()) {
      const staged = stagedByCode.get(code) ?? 0;
      if (staged !== expected) {
        const err: any = new Error(`EVIDENCE_COUNT_MISMATCH:${code}:${staged}:${expected}`);
        err.code = 'EVIDENCE_COUNT_MISMATCH';
        throw err;
      }
    }
    const unexpectedCodes = [...stagedByCode.keys()].filter((code) => !expectedEvidenceCount.has(code));
    if (unexpectedCodes.length > 0) {
      const err: any = new Error(`EVIDENCE_STAGING_ORPHAN:${unexpectedCodes.join(',')}`);
      err.code = 'EVIDENCE_STAGING_ORPHAN';
      throw err;
    }

    const existing = await tx.employeePerformanceDailyResult.findFirst({
      where: { identityHash, companyId: input.ctx.companyId, branchId: input.ctx.branchId, isCurrent: true },
      select: { id: true, revision: true, sourceFingerprint: true, status: true },
    });
    const retryAfterError = existing?.status === 'ERROR';
    const fingerprint = mapped.fingerprint;
    // P4-FINAL-04 / FAILED_RECALCULATION_PRESERVES_CURRENT: a technical ERROR is an
    // execution failure, not a new daily fact. It must never supersede a valid current
    // result, even when the failure fingerprint differs or recalculation was explicit.
    if (mapped.status === 'ERROR' && existing && existing.status !== 'ERROR') {
      await this.abortStagingWithinTransaction(tx, stagingKey);
      await this.upsertEmployeeOutcomeWithinTransaction(
        tx,
        input,
        window.dateKey,
        'ERROR',
        text(mapped.statusReason || mapped.errorDetail || 'SOURCE_ADAPTER_FAILURE', 100),
        existing.id,
      );
      return {
        outcome: 'ERROR',
        resultId: existing.id,
        revision: existing.revision,
        status: 'ERROR',
        sourceFingerprint: fingerprint,
        error: mapped.errorDetail,
      };
    }
    if (existing && existing.sourceFingerprint === fingerprint) {
      await this.abortStagingWithinTransaction(tx, stagingKey);
      await this.upsertEmployeeOutcomeWithinTransaction(tx, input, window.dateKey, 'UNCHANGED', null, existing.id);
      return { outcome: 'UNCHANGED', resultId: existing.id, revision: existing.revision, status: 'UNCHANGED', sourceFingerprint: fingerprint };
    }
    if (existing && !input.recalculate && !retryAfterError) {
      await this.abortStagingWithinTransaction(tx, stagingKey);
      await this.upsertEmployeeOutcomeWithinTransaction(tx, input, window.dateKey, 'SOURCE_CHANGED', null, existing.id);
      return { outcome: 'SOURCE_CHANGED_REQUIRES_RECALCULATION', resultId: existing.id, revision: existing.revision, status: 'SOURCE_CHANGED', sourceFingerprint: fingerprint };
    }
    if (existing) {
      await tx.employeePerformanceDailyResult.update({
        where: { id: existing.id },
        data: { isCurrent: false, status: 'SUPERSEDED', updatedAt: lifecycleAt },
      });
    }
    const revision = existing ? existing.revision + 1 : 1;
    const kpiCreate = mapped.kpis.map((kpi: any) => {
      const reasons: Record<string, number> = { ...(kpi?.excluded?.reasons || {}) };
      for (const issue of Array.isArray(kpi?.dataQuality?.issues) ? kpi.dataQuality.issues : []) {
        const key = String(issue);
        if (key) reasons[key] = (reasons[key] || 0) + 1;
      }
      return {
        companyId: input.ctx.companyId,
        kpiDefinitionId: kpi?.kpi?.id || '',
        kpiCodeSnapshot: text(kpi?.kpi?.code, 100) || 'UNKNOWN',
        kpiNameSnapshot: text(kpi?.kpi?.name, 200) || 'UNKNOWN',
        kpiNameArSnapshot: text(kpi?.kpi?.nameAr, 200),
        kpiNameEnSnapshot: text(kpi?.kpi?.nameEn, 200),
        domainSnapshot: text(kpi?.kpi?.domain, 50),
        measurementUnitSnapshot: text(kpi?.kpi?.measurementUnit, 30),
        directionSnapshot: text(kpi?.kpi?.direction, 30),
        rawStatus: text(kpi?.rawStatus, 50) || 'INSUFFICIENT_DATA',
        rawValue: dec(kpi?.rawValue),
        numerator: dec(kpi?.numerator),
        denominator: dec(kpi?.denominator),
        targetSnapshotJson: json(kpi?.target),
        targetResolutionJson: json(kpi?.targetEvidence),
        scoringRuleSnapshotJson: json(kpi?.scoringRule),
        scoringModeSnapshot: text(kpi?.scoringRule?.scoringMode, 40),
        ruleRevisionSnapshot: kpi?.versions?.scoringRuleVersion == null ? null : Number(kpi.versions.scoringRuleVersion),
        weightPercent: dec(kpi?.weightPercent) ?? new Prisma.Decimal(0),
        isRequired: kpi?.isRequired === true,
        isInformational: kpi?.isInformational === true,
        score: dec(kpi?.score),
        scoreStatus: text(kpi?.scoreStatus, 50) || 'INSUFFICIENT_DATA',
        weightedContribution: dec(kpi?.weightedContribution),
        evidenceCount: Number(kpi?.evidenceCount || (kpi?.evidence || []).length || 0),
        exclusionCount: Number(kpi?.excluded?.count || 0),
        exclusionReasonsJson: json(reasons),
        explanation: text(kpi?.explanation, 4000),
        rawExplanation: text(kpi?.rawExplanation, 4000),
        rawCalculationVersion: text(kpi?.rawCalculationVersion ?? kpi?.versions?.kpiCalculationVersion, 50),
        versionsJson: json(kpi?.versions, 2000),
      };
    });
    const created = await tx.employeePerformanceDailyResult.create({
      data: {
        companyId: input.ctx.companyId,
        branchId: input.ctx.branchId,
        operationalPersonId: input.operationalPersonId,
        performanceDate: window.performanceDate,
        evaluationContextKey: 'DAILY',
        identityHash,
        revision,
        isCurrent: true,
        status: mapped.status,
        statusReason: mapped.statusReason,
        configurationCoverageStatus: mapped.configurationCoverageStatus,
        performanceProfileId: mapped.performanceProfileId,
        performanceProfileCodeSnapshot: mapped.performanceProfileCodeSnapshot,
        performanceProfileNameSnapshot: mapped.performanceProfileNameSnapshot,
        assignmentSnapshot: mapped.assignmentSnapshot,
        supervisorNameSnapshot: mapped.supervisorNameSnapshot,
        supervisorCodeSnapshot: mapped.supervisorCodeSnapshot,
        calculationRunId: input.runId,
        engineVersion: PERFORMANCE_DAILY_ENGINE_VERSION,
        calculationVersion: PERFORMANCE_DAILY_CALCULATION_VERSION,
        weightedScore: mapped.weightedScore,
        completenessPercent: mapped.completenessPercent,
        requiredKpiCount: mapped.requiredKpiCount,
        calculatedKpiCount: mapped.calculatedKpiCount,
        missingKpiCount: mapped.missingKpiCount,
        informationalKpiCount: mapped.informationalKpiCount,
        totalEvidenceCount: mapped.totalEvidenceCount,
        exclusionCount: mapped.exclusionCount,
        calculatedAt: lifecycleAt,
        calculatedByType: input.triggerType,
        calculatedByUserId: input.userId ?? null,
        businessTimezone,
        sourceWindowStart: mapped.sourceWindowStart,
        sourceWindowEnd: mapped.sourceWindowEnd,
        sourceFingerprint: fingerprint,
        snapshotAt: prepared.snapshotAt,
        recalculationReason: input.recalculationReason ?? null,
        supersedesId: existing?.id ?? null,
      },
      select: { id: true, revision: true, status: true, sourceFingerprint: true },
    });
    await this.upsertEmployeeOutcomeWithinTransaction(
      tx,
      input,
      window.dateKey,
      created.status,
      created.status === 'ERROR' ? text(mapped.statusReason || mapped.errorDetail, 100) : null,
      created.id,
    );
    // KPI snapshots and evidence are written in the same transaction as the header.
    // One bounded staging batch is read at a time; no full evidence array or second
    // full-size mapped array is created. Consumption status is guarded in this transaction.
    let persistedEvidenceCount = 0;
    for (let index = 0; index < kpiCreate.length; index += 1) {
      const kpiRow = await tx.employeePerformanceDailyKpiResult.create({
        data: {
          ...kpiCreate[index],
          dailyResultId: created.id,
        },
        select: { id: true },
      });
      const kpiCode = String(mapped.kpis[index]?.kpi?.code || 'UNKNOWN');
      if (truncatedKpiCodes.has(kpiCode)) continue;
      for (;;) {
        const batches: any[] = await tx.performanceEvidenceStagingBatch.findMany({
          where: { stagingKey, kpiCode, status: 'STAGED' },
          orderBy: [{ batchIndex: 'asc' }],
          take: PERFORMANCE_DAILY_EVIDENCE_STAGE_READ_LIMIT,
          select: { id: true, batchIndex: true, rowCount: true, payloadJson: true, payloadHash: true },
        });
        if (batches.length === 0) break;
        for (const batch of batches) {
          const payload = JSON.parse(batch.payloadJson);
          if (!Array.isArray(payload) || payload.length !== Number(batch.rowCount)) {
            const err: any = new Error(`EVIDENCE_STAGING_PAYLOAD_INVALID:${kpiCode}:${batch.batchIndex}`);
            err.code = 'EVIDENCE_STAGING_PAYLOAD_INVALID';
            throw err;
          }
          if (String(batch.payloadHash || '') !== evidencePayloadHash(payload)) {
            const err: any = new Error(`EVIDENCE_STAGING_HASH_MISMATCH:${kpiCode}:${batch.batchIndex}`);
            err.code = 'EVIDENCE_STAGING_HASH_MISMATCH';
            throw err;
          }
          const rows = this.evidenceRows({ evidence: payload }, created.id, input.ctx.companyId)
            .map((r: any) => ({ ...r, dailyKpiResultId: kpiRow.id }));
          for (let i = 0; i < rows.length; i += PERFORMANCE_DAILY_EVIDENCE_PERSIST_BATCH) {
            const chunk = rows.slice(i, i + PERFORMANCE_DAILY_EVIDENCE_PERSIST_BATCH);
            if (chunk.length > 0) await tx.employeePerformanceEvidenceReference.createMany({ data: chunk });
            persistedEvidenceCount += chunk.length;
          }
        }
        const consumed = await tx.performanceEvidenceStagingBatch.updateMany({
          where: { id: { in: batches.map((b) => b.id) }, status: 'STAGED' },
          data: { status: 'COMMITTED', consumedAt: lifecycleAt, updatedAt: lifecycleAt },
        });
        if ((consumed as any).count !== batches.length) {
          const err: any = new Error('EVIDENCE_STAGING_CONCURRENT_CONSUMPTION');
          err.code = 'EVIDENCE_STAGING_CONCURRENT_CONSUMPTION';
          throw err;
        }
      }
    }
    if (persistedEvidenceCount !== mapped.totalEvidenceCount) {
      const err: any = new Error(`EVIDENCE_PERSIST_COUNT_MISMATCH:${persistedEvidenceCount}:${mapped.totalEvidenceCount}`);
      err.code = 'EVIDENCE_PERSIST_COUNT_MISMATCH';
      throw err;
    }
    return {
      outcome: mapped.status === 'ERROR' ? 'ERROR' : 'CALCULATED',
      resultId: created.id,
      revision: created.revision,
      status: created.status,
      sourceFingerprint: created.sourceFingerprint,
      error: mapped.errorDetail,
    };
  }

  /** Compatibility wrapper. Large daily runs use prepare + persist so only bounded writes hold a transaction. */
  async calculateWithinTransaction(tx: Prisma.TransactionClient, input: DailyCalculationInput): Promise<DailyCalculationOutcome> {
    const prepared = await this.prepareCalculation(input);
    return this.persistWithinTransaction(tx, input, prepared);
  }
}