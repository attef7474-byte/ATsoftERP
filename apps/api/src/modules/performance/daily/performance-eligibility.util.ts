import { Prisma } from '@prisma/client';
import { ActiveOperationalContext } from '../../../common/operational-context/operational-context.types';

export interface EligibilityFilters {
  operationalPersonId?: string | null;
  departmentId?: string | null;
  performanceProfileId?: string | null;
}

export interface EligibilityWindow {
  start: Date; // inclusive
  end: Date;   // exclusive
}

/**
 * Shared historical eligibility authority used by calculation and coverage.
 * Eligibility is based on effective-dated operational assignment records overlapping the business day window.
 * It does not rely solely on the person's current ACTIVE/status flags for historical dates.
 * Intraday assignment changes are detected; callers must handle ambiguity explicitly (no silent end-of-day attribution).
 */
export function historicalAssignmentEligibilityWhere(
  ctx: ActiveOperationalContext,
  effectiveAtOrWindow: Date | EligibilityWindow,
  filters: EligibilityFilters = {},
): Prisma.OperationalPersonAssignmentWhereInput {
  const window: EligibilityWindow = effectiveAtOrWindow instanceof Date
    ? { start: effectiveAtOrWindow, end: new Date(effectiveAtOrWindow.getTime() + 1) }
    : effectiveAtOrWindow;
  const where: Prisma.OperationalPersonAssignmentWhereInput = {
    companyId: ctx.companyId,
    branchId: ctx.branchId,
    deletedAt: null,
    // Historical eligibility: do not require current assignment.status='ACTIVE'.
    // Effective period overlap with business-day window is authoritative.
    effectiveFrom: { lt: window.end },
    OR: [{ effectiveTo: null }, { effectiveTo: { gt: window.start } }],
    person: {
      // Do not filter by current person.isActive for historical eligibility.
      // OperationalPerson has no deletedAt in current schema; assignment.deletedAt is authoritative soft-delete guard.
    },
  };
  if (filters.operationalPersonId) (where as any).personnelId = filters.operationalPersonId;
  if (filters.departmentId) (where as any).departmentId = filters.departmentId;
  return where;
}

async function profileEligiblePersonIds(
  tx: Prisma.TransactionClient | any,
  ctx: ActiveOperationalContext,
  window: EligibilityWindow,
  assignments: Array<{ personnelId: string; jobTitleId?: string | null; departmentId?: string | null }>,
  profileId: string,
): Promise<Set<string>> {
  const mappings = await tx.performanceProfileMapping.findMany({
    where: {
      companyId: ctx.companyId,
      performanceProfileId: profileId,
      deletedAt: null,
      isActive: true,
      status: "ACTIVE",
      effectiveFrom: { lt: window.end },
      OR: [{ effectiveTo: null }, { effectiveTo: { gt: window.start } }],
    },
    select: { id: true, targetType: true, jobTitleId: true, targetCode: true },
  });
  if (!mappings.length) return new Set<string>();
  const personIds = [...new Set(assignments.map((a) => String(a.personnelId)))];
  const [people, maintenance] = await Promise.all([
    tx.operationalPerson.findMany({ where: { id: { in: personIds } }, select: { id: true, category: true } }),
    tx.maintenancePersonnel.findMany({ where: { operationalPersonId: { in: personIds } }, select: { operationalPersonId: true, role: true, isActive: true } }),
  ]);
  const categoryById = new Map(people.map((x: any) => [String(x.id), x.category ?? null]));
  const roleById = new Map(maintenance.filter((x: any) => x.isActive).map((x: any) => [String(x.operationalPersonId), String(x.role || "").toUpperCase()]));
  const eligible = new Set<string>();
  for (const a of assignments) {
    const id = String(a.personnelId);
    const matches = mappings.some((m: any) => {
      if (m.targetType === "JOB_TITLE") return Boolean(a.jobTitleId && m.jobTitleId === a.jobTitleId);
      if (m.targetType === "MAINTENANCE_ROLE") return roleById.get(id) === String(m.targetCode || "").toUpperCase();
      if (m.targetType === "OPERATIONAL_CATEGORY") return String(categoryById.get(id) || "").toUpperCase() === String(m.targetCode || "").toUpperCase();
      return false;
    });
    if (matches) eligible.add(id);
  }
  return eligible;
}

export async function detectIntradayAssignmentChanges(
  tx: Prisma.TransactionClient | any,
  ctx: ActiveOperationalContext,
  window: EligibilityWindow,
  personnelId: string,
): Promise<{ ambiguous: boolean; assignmentCount: number; assignmentIds: string[] }> {
  const rows = await tx.operationalPersonAssignment.findMany({
    where: {
      companyId: ctx.companyId,
      branchId: ctx.branchId,
      deletedAt: null,
      personnelId,
      effectiveFrom: { lt: window.end },
      OR: [{ effectiveTo: null }, { effectiveTo: { gt: window.start } }],
    },
    select: { id: true, effectiveFrom: true, effectiveTo: true, departmentId: true, jobTitleId: true, status: true },
    orderBy: [{ effectiveFrom: 'asc' }],
  });
  // Ambiguous when multiple assignment records overlap the same business day with different context.
  const distinctContexts = new Set(rows.map((r: any) => `${r.departmentId || ''}|${r.jobTitleId || ''}|${r.status || ''}`));
  const ambiguous = rows.length > 1 && distinctContexts.size > 1;
  return { ambiguous, assignmentCount: rows.length, assignmentIds: rows.map((r: any) => String(r.id)) };
}

export async function resolveEligibleEmployeeIds(
  tx: Prisma.TransactionClient | any,
  ctx: ActiveOperationalContext,
  effectiveAtOrWindow: Date | EligibilityWindow,
  filters: EligibilityFilters = {},
  limit?: number,
): Promise<string[]> {
  const where = historicalAssignmentEligibilityWhere(ctx, effectiveAtOrWindow, filters);
  const eligibilityWindow: EligibilityWindow = effectiveAtOrWindow instanceof Date
    ? { start: effectiveAtOrWindow, end: new Date(effectiveAtOrWindow.getTime() + 1) }
    : effectiveAtOrWindow;
  const rows: Array<{ personnelId: string; jobTitleId?: string | null; departmentId?: string | null }> = await tx.operationalPersonAssignment.findMany({
    where,
    select: { personnelId: true, jobTitleId: true, departmentId: true },
    distinct: ['personnelId', 'jobTitleId', 'departmentId'],
    orderBy: { personnelId: 'asc' },
    ...(limit ? { take: limit } : {}),
  });
  let eligibleIds = [...new Set(rows.map((r) => String(r.personnelId)))];
  if (filters.performanceProfileId) {
    const eligibleSet = await profileEligiblePersonIds(tx, ctx, eligibilityWindow, rows, filters.performanceProfileId);
    eligibleIds = eligibleIds.filter((id) => eligibleSet.has(id));
  }
  return limit ? eligibleIds.slice(0, limit) : eligibleIds;
}
