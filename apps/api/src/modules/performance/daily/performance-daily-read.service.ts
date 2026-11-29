import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { ActiveOperationalContext } from '../../../common/operational-context/operational-context.types';
import { parsePerformanceDate, resolveBusinessTimezone } from './performance-daily.util';
import { historicalAssignmentEligibilityWhere } from './performance-eligibility.util';

@Injectable()
export class PerformanceDailyReadService {
  constructor(private prisma: PrismaService) {}

  private scope(ctx: ActiveOperationalContext) {
    return { companyId: ctx.companyId, branchId: ctx.branchId };
  }

  private page(query: any) {
    const page = Math.max(1, Number(query?.page ?? 1));
    const limit = Math.min(200, Math.max(1, Number(query?.limit ?? 50)));
    return { page, limit, skip: (page - 1) * limit };
  }

  private async owned(ctx: ActiveOperationalContext, id: string) {
    const row = await this.prisma.employeePerformanceDailyResult.findFirst({
      where: { id, ...this.scope(ctx) },
      select: { id: true, identityHash: true },
    });
    if (!row) throw new NotFoundException({ messageKey: 'performance.dailyResultNotFound', message: 'Daily performance result not found in active context' });
    return row;
  }

  async list(query: any, ctx: ActiveOperationalContext) {
    const { page, limit, skip } = this.page(query);
    const where: Prisma.EmployeePerformanceDailyResultWhereInput = { ...this.scope(ctx), isCurrent: true };
    if (query?.performanceDate) where.performanceDate = parsePerformanceDate(query.performanceDate).performanceDate;
    if (query?.employeeId) where.operationalPersonId = query.employeeId;
    if (query?.performanceProfileId) where.performanceProfileId = query.performanceProfileId;
    if (query?.status) where.status = query.status;
    if (query?.departmentId) {
      where.operationalPerson = { assignments: { some: { ...this.scope(ctx), departmentId: query.departmentId } } };
    }
    const [data, total] = await Promise.all([
      this.prisma.employeePerformanceDailyResult.findMany({
        where,
        select: {
          id: true, companyId: true, branchId: true, operationalPersonId: true, performanceDate: true,
          status: true, statusReason: true, configurationCoverageStatus: true, revision: true,
          performanceProfileId: true, performanceProfileCodeSnapshot: true, performanceProfileNameSnapshot: true,
          assignmentSnapshot: true, supervisorNameSnapshot: true, supervisorCodeSnapshot: true,
          weightedScore: true, completenessPercent: true, requiredKpiCount: true, calculatedKpiCount: true,
          missingKpiCount: true, informationalKpiCount: true, totalEvidenceCount: true, exclusionCount: true,
          calculatedAt: true, calculatedByType: true, engineVersion: true, calculationVersion: true,
          sourceFingerprint: true, recalculationReason: true,
          operationalPerson: { select: { id: true, code: true, name: true } },
        },
        orderBy: [{ performanceDate: 'desc' }, { calculatedAt: 'desc' }],
        skip,
        take: limit,
      }),
      this.prisma.employeePerformanceDailyResult.count({ where }),
    ]);
    return { data, meta: { page, limit, total, totalPages: Math.ceil(total / limit) } };
  }

  async detail(id: string, ctx: ActiveOperationalContext) {
    const row = await this.prisma.employeePerformanceDailyResult.findFirst({
      where: { id, ...this.scope(ctx) },
      include: { operationalPerson: { select: { id: true, code: true, name: true, category: true } } },
    });
    if (!row) throw new NotFoundException({ messageKey: 'performance.dailyResultNotFound', message: 'Daily performance result not found in active context' });
    return row;
  }

  async kpis(id: string, ctx: ActiveOperationalContext) {
    await this.owned(ctx, id);
    return this.prisma.employeePerformanceDailyKpiResult.findMany({
      where: { dailyResultId: id, companyId: ctx.companyId },
      orderBy: [{ kpiCodeSnapshot: 'asc' }],
    });
  }

  async evidence(id: string, ctx: ActiveOperationalContext) {
    await this.owned(ctx, id);
    return this.prisma.employeePerformanceEvidenceReference.findMany({
      where: { dailyResultId: id, companyId: ctx.companyId },
      include: { kpiResult: { select: { kpiDefinitionId: true, kpiCodeSnapshot: true, kpiNameSnapshot: true } } },
      orderBy: [{ createdAt: 'asc' }, { sourceType: 'asc' }],
    });
  }

  async revisions(id: string, ctx: ActiveOperationalContext) {
    const owned = await this.owned(ctx, id);
    return this.prisma.employeePerformanceDailyResult.findMany({
      where: { identityHash: owned.identityHash, ...this.scope(ctx) },
      select: {
        id: true, revision: true, isCurrent: true, status: true, statusReason: true,
        weightedScore: true, completenessPercent: true, calculatedAt: true, calculationRunId: true,
        recalculationReason: true, supersedesId: true, sourceFingerprint: true,
      },
      orderBy: { revision: 'desc' },
    });
  }

  async runs(query: any, ctx: ActiveOperationalContext) {
    const { page, limit, skip } = this.page(query);
    const tz = await resolveBusinessTimezone(this.prisma, ctx);
    const where: Prisma.PerformanceCalculationRunWhereInput = { ...this.scope(ctx) };
    if (query?.performanceDate) where.performanceDate = parsePerformanceDate(query.performanceDate, tz).performanceDate;
    if (query?.status) where.status = query.status;
    if (query?.triggerType) where.triggerType = query.triggerType;
    const [data, total] = await Promise.all([
      this.prisma.performanceCalculationRun.findMany({ where, orderBy: [{ createdAt: 'desc' }], skip, take: limit }),
      this.prisma.performanceCalculationRun.count({ where }),
    ]);
    return { data, meta: { page, limit, total, totalPages: Math.ceil(total / limit) } };
  }

  async runDetail(id: string, ctx: ActiveOperationalContext) {
    const row = await this.prisma.performanceCalculationRun.findFirst({ where: { id, ...this.scope(ctx) } });
    if (!row) throw new NotFoundException({ messageKey: 'performance.calculationRunNotFound', message: 'Calculation run not found in active context' });
    return row;
  }

  async coverage(query: any, ctx: ActiveOperationalContext) {
    const tz = await resolveBusinessTimezone(this.prisma, ctx);
    const window = parsePerformanceDate(query?.performanceDate || new Date().toISOString().slice(0, 10), tz);
    const date = window.performanceDate;
    // Shared historical eligibility authority with batch: effective-dated assignment overlapping business-day window.
    // Does not rely solely on current person ACTIVE/status for historical dates.
    const assignmentWhere: any = historicalAssignmentEligibilityWhere(ctx, { start: window.localStart, end: window.localEnd }, {
      operationalPersonId: query?.employeeId,
      departmentId: query?.departmentId,
    });
    const [eligibleRows, currentRows, superseded] = await Promise.all([
      this.prisma.operationalPersonAssignment.groupBy({ by: ['personnelId'], where: assignmentWhere }),
      this.prisma.employeePerformanceDailyResult.findMany({
        where: { ...this.scope(ctx), performanceDate: date, isCurrent: true },
        select: { operationalPersonId: true, status: true },
      }),
      this.prisma.employeePerformanceDailyResult.count({ where: { ...this.scope(ctx), performanceDate: date, isCurrent: false, status: 'SUPERSEDED' } }),
    ]);

    const eligibleIds = new Set(eligibleRows.map((r: any) => String(r.personnelId)));
    const eligible = eligibleIds.size;

    const byPerson = new Map<string, string[]>();
    for (const row of currentRows) {
      const pid = String(row.operationalPersonId);
      const arr = byPerson.get(pid) || [];
      arr.push(String(row.status));
      byPerson.set(pid, arr);
    }
    let duplicateCurrentEmployeeCount = 0;
    for (const statuses of byPerson.values()) if (statuses.length > 1) duplicateCurrentEmployeeCount += 1;

    // Count distinct employees by status from current rows only (no run-attempt mixing).
    const statusSets: Record<string, Set<string>> = { CALCULATED: new Set(), INCOMPLETE: new Set(), NOT_APPLICABLE: new Set(), ERROR: new Set() };
    for (const [pid, statuses] of byPerson.entries()) {
      // If somehow duplicated, count each status occurrence as anomaly but do not inflate distinct employee accounting.
      const uniqueStatuses = new Set(statuses);
      for (const st of uniqueStatuses) {
        if (!statusSets[st]) statusSets[st] = new Set();
        statusSets[st].add(pid);
      }
    }
    const calculated = statusSets.CALCULATED.size;
    const incomplete = statusSets.INCOMPLETE.size;
    const notApplicable = statusSets.NOT_APPLICABLE.size;
    const failed = statusSets.ERROR.size;
    const accountedIds = new Set<string>([...statusSets.CALCULATED, ...statusSets.INCOMPLETE, ...statusSets.NOT_APPLICABLE, ...statusSets.ERROR]);
    const accounted = accountedIds.size;
    const notCalculated = eligible > accounted ? eligible - accounted : 0;
    const impossibleOverAccounted = accounted > eligible;
    const anomalies: string[] = [];
    if (duplicateCurrentEmployeeCount > 0) anomalies.push('DUPLICATE_CURRENT_EMPLOYEE_RESULTS');
    if (impossibleOverAccounted) anomalies.push('ACCOUNTED_EXCEEDS_ELIGIBLE');
    if (currentRows.length !== byPerson.size) anomalies.push('CURRENT_ROW_COUNT_MISMATCH');
    return {
      performanceDate: date.toISOString().slice(0, 10),
      businessTimezone: tz,
      eligible,
      calculated,
      incomplete,
      notApplicable,
      failed,
      notCalculated,
      superseded,
      accounted,
      duplicateCurrentEmployeeCount,
      currentResultRowCount: currentRows.length,
      distinctCurrentEmployeeCount: byPerson.size,
      reconciliationOk: anomalies.length === 0,
      anomalies,
    };
  }
}