import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { ActiveOperationalContext } from '../../../common/operational-context/operational-context.types';
import { PerformanceScoringService } from '../scoring/performance-scoring.service';
import {
  PERFORMANCE_DAILY_CALCULATION_VERSION,
  PERFORMANCE_DAILY_ENGINE_VERSION,
} from './performance-daily.constants';
import { dailyIdentityHash, parsePerformanceDate, resolveBusinessTimezone, sourceFingerprint, stableStringify } from './performance-daily.util';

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
  stagedEvidence: Map<string, any[]>;
}

const dec = (v: any) => (v === null || v === undefined || v === '' ? null : new Prisma.Decimal(v));
const json = (v: any, limit = 4000) => {
  if (v === null || v === undefined) return null;
  try { return stableStringify(v).slice(0, limit); } catch { return JSON.stringify(String(v)).slice(0, limit); }
};
const text = (v: any, limit = 4000) => (v === null || v === undefined ? null : String(v).slice(0, limit));

type DailyEvidenceSinkMeta = { kpiCode?: string; kpiId?: string };
type DailyEvidenceSink = {
  push(batch: any[], meta?: DailyEvidenceSinkMeta): Promise<void> | void;
  abort?(meta?: DailyEvidenceSinkMeta): Promise<void> | void;
};

@Injectable()
export class EmployeeDailyPerformanceCalculator {
  constructor(private prisma: PrismaService, private scoring: PerformanceScoringService) {}

  /** Single canonical Phase 2 raw + Phase 3 scoring path. No second formula and no source mutation. */
  private async simulateOne(input: DailyCalculationInput, evidenceSink?: DailyEvidenceSink) {
    const businessTimezone = input.businessTimezone || await resolveBusinessTimezone(this.prisma, input.ctx);
    const window = parsePerformanceDate(input.dateKey, businessTimezone);
    const simulation = await this.scoring.simulate(
      {
        operationalPersonId: input.operationalPersonId,
        performanceDate: window.dateKey,
        dateFrom: window.localStart.toISOString(),
        dateTo: window.localEnd.toISOString(),
        evidenceLimit: 100000,
        collectAllEvidence: true,
        businessTimezone,
        evidenceSink,
      },
      input.ctx,
      input.userId ?? undefined,
    );
    return { window, simulation, businessTimezone };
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

  /** Read-only canonical simulation. Kept outside write transactions so long evidence streams do not hold locks. */
  async prepareCalculation(input: DailyCalculationInput): Promise<PreparedDailyCalculation> {
    const stagedEvidence = new Map<string, any[]>();
    const evidenceSink: DailyEvidenceSink = {
      push: async (batch, meta) => {
        const key = String(meta?.kpiCode || meta?.kpiId || 'UNKNOWN');
        const target = stagedEvidence.get(key) ?? [];
        for (const item of batch) target.push(item);
        stagedEvidence.set(key, target);
      },
      abort: async (meta) => {
        const key = String(meta?.kpiCode || meta?.kpiId || 'UNKNOWN');
        stagedEvidence.delete(key);
      },
    };
    const { simulation, window, businessTimezone } = await this.simulateOne({ ...input }, evidenceSink);
    return { businessTimezone, window, simulation, mapped: this.mapSimulation(simulation, window), stagedEvidence };
  }

  /** Header + KPI snapshots + evidence are persisted atomically. Old revisions are never deleted or mutated. */
  async persistWithinTransaction(tx: Prisma.TransactionClient, input: DailyCalculationInput, prepared: PreparedDailyCalculation): Promise<DailyCalculationOutcome> {
    const { businessTimezone, window, mapped, stagedEvidence } = prepared;
    const identityHash = dailyIdentityHash(input.ctx, input.operationalPersonId, window.dateKey);
    const existing = await tx.employeePerformanceDailyResult.findFirst({
      where: { identityHash, companyId: input.ctx.companyId, branchId: input.ctx.branchId, isCurrent: true },
      select: { id: true, revision: true, sourceFingerprint: true, status: true },
    });
    const retryAfterError = existing?.status === 'ERROR';
    const fingerprint = mapped.fingerprint;
    if (existing && existing.sourceFingerprint === fingerprint) {
      return { outcome: 'UNCHANGED', resultId: existing.id, revision: existing.revision, status: 'UNCHANGED', sourceFingerprint: fingerprint };
    }
    if (existing && !input.recalculate && !retryAfterError) {
      return { outcome: 'SOURCE_CHANGED_REQUIRES_RECALCULATION', resultId: existing.id, revision: existing.revision, status: 'SOURCE_CHANGED', sourceFingerprint: fingerprint };
    }
    // Transactional ownership/fencing: stale workers must never persist after ownership transfer/loss.
    if (input.claimToken) {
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
    if (existing) {
      await tx.employeePerformanceDailyResult.update({
        where: { id: existing.id },
        data: { isCurrent: false, status: 'SUPERSEDED', updatedAt: new Date() },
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
        calculatedAt: new Date(),
        calculatedByType: input.triggerType,
        calculatedByUserId: input.userId ?? null,
        businessTimezone,
        sourceWindowStart: mapped.sourceWindowStart,
        sourceWindowEnd: mapped.sourceWindowEnd,
        sourceFingerprint: fingerprint,
        recalculationReason: input.recalculationReason ?? null,
        supersedesId: existing?.id ?? null,
      },
      select: { id: true, revision: true, status: true, sourceFingerprint: true },
    });
    // KPI snapshots and evidence are written in the same transaction as the header.
    // Evidence references carry both FKs explicitly; no old child row is ever deleted.
    // Evidence is persisted in bounded chunks to avoid giant nested-create payloads.
    const EVIDENCE_PERSIST_BATCH = 500;
    for (let index = 0; index < kpiCreate.length; index += 1) {
      const kpiRow = await tx.employeePerformanceDailyKpiResult.create({
        data: {
          ...kpiCreate[index],
          dailyResultId: created.id,
        },
        select: { id: true },
      });
      const kpiCode = String(mapped.kpis[index]?.kpi?.code || 'UNKNOWN');
      const staged = stagedEvidence.get(kpiCode);
      const evidenceSource = staged ? { evidence: staged } : mapped.kpis[index];
      const evidenceRows = this.evidenceRows(evidenceSource, created.id, input.ctx.companyId)
        .map((r: any) => ({ ...r, dailyKpiResultId: kpiRow.id }));
      if (staged) stagedEvidence.delete(kpiCode);
      for (let i = 0; i < evidenceRows.length; i += EVIDENCE_PERSIST_BATCH) {
        const chunk = evidenceRows.slice(i, i + EVIDENCE_PERSIST_BATCH);
        if (chunk.length > 0) await tx.employeePerformanceEvidenceReference.createMany({ data: chunk });
      }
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