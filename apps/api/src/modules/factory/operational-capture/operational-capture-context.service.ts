import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { currentAssignmentWindow } from '../../../common/operational-context/current-assignment-window';
import { ActiveOperationalContext } from '../../../common/operational-context/operational-context.types';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { ANALYTICS_TIMEZONE } from '../production-analytics/production-analytics.constants';
import { adjacentBusinessDate, businessDate, resolveMonitoringShift } from '../production-analytics/production-monitoring.util';
import { dateOnly, forbidden, instant, invalid, scope } from './operational-capture.domain';
import { ResolveContextDto } from './operational-capture.dto';

const active = { deletedAt: null, status: 'ACTIVE' } as const;
export const namedRef = { id: true, code: true, name: true } as const;
type Tx = Prisma.TransactionClient;

function branchDepartment(ctx: ActiveOperationalContext): Prisma.DepartmentWhereInput {
  return { companyId: ctx.companyId, OR: [{ branchId: ctx.branchId }, { branchId: null }], ...active,
    ...(ctx.departmentId ? { id: ctx.departmentId } : {}),
    ...(ctx.administrationId ? { administrationId: ctx.administrationId } : {}) };
}
function assignmentScope(ctx: ActiveOperationalContext, observedAt: Date): Prisma.OperationalPersonAssignmentWhereInput {
  return {
    companyId: ctx.companyId, ...active,
    AND: [{ OR: [{ branchId: ctx.branchId }, { branchId: null }] }, currentAssignmentWindow(observedAt)],
    department: branchDepartment(ctx),
  };
}

@Injectable()
export class OperationalCaptureContext {
  constructor(private readonly db: PrismaService) {}

  async resolve(input: ResolveContextDto, actor: string, ctx: ActiveOperationalContext, tx: Tx = this.db, mayAttribute = false) {
    const own = scope(ctx);
    const observedAt = input.observedAt ? instant(input.observedAt) : new Date();
    if (observedAt.getTime() > Date.now() + 60000) invalid('futureTime');
    const [category, run, recorder] = await Promise.all([
      tx.operationType.findFirst({ where: { id: input.categoryId, ...active }, select: namedRef }),
      input.runId ? tx.productionRun.findFirst({
        where: { id: input.runId, ...own, deletedAt: null },
        include: { productionProductDefinition: { select: { productId: true } } },
      }) : null,
      tx.user.findFirst({ where: { id: actor, ...active }, select: { id: true, name: true } }),
    ]);
    if (!recorder) forbidden();
    if (!category || (input.runId && !run)) invalid('reference');
    if (run && (!run.startedAt || run.startedAt > observedAt || (run.endedAt && run.endedAt < observedAt))) invalid('runTime');
    if (run && (
      (input.machineId && run.machineId && input.machineId !== run.machineId) ||
      (input.lineId && input.lineId !== run.productionLineId) ||
      (input.productId && input.productId !== run.productionProductDefinition.productId) ||
      (input.shiftId && run.shiftId && input.shiftId !== run.shiftId)
    )) invalid('scope');

    const machineId = input.machineId ?? run?.machineId ?? null;
    const machine = machineId ? await tx.machine.findFirst({ where: { id: machineId, ...own, ...active },
      select: { ...namedRef, departmentId: true, productionLineId: true, categoryId: true },
    }) : null;
    if (machineId && !machine) invalid('reference');
    const lineId = input.lineId ?? run?.productionLineId ?? machine?.productionLineId ?? null;
    if (machine && lineId && machine.productionLineId !== lineId) invalid('scope');
    const line = lineId ? await tx.productionLine.findFirst({ where: { id: lineId, ...own, ...active, department: branchDepartment(ctx) },
      select: { ...namedRef, departmentId: true } }) : null;
    if (lineId && !line) invalid('reference');
    const departmentId = machine?.departmentId ?? line?.departmentId ?? input.departmentId ?? ctx.departmentId;
    if (departmentId && ((input.departmentId && input.departmentId !== departmentId) || (line && line.departmentId !== departmentId))) invalid('scope');
    const department = departmentId ? await tx.department.findFirst({
      where: { AND: [branchDepartment(ctx), { id: departmentId }] }, select: namedRef,
    }) : null;
    if (departmentId && !department) invalid('reference');
    if ((ctx.departmentId || ctx.administrationId) && !department) forbidden();
    const productId = input.productId ?? run?.productionProductDefinition.productId ?? null;
    const product = productId ? await tx.product.findFirst({ where: { id: productId, ...active,
      productionDefinitions: { some: { ...own, ...active } },
    }, select: { ...namedRef, itemType: true } }) : null;
    if (productId && !product) invalid('reference');
    const selectedShift = input.shiftId ?? run?.shiftId ?? undefined;
    const localToday = businessDate(observedAt);
    const days = [dateOnly(adjacentBusinessDate(localToday, -1)), dateOnly(localToday)];
    const [shifts, calendars] = await Promise.all([
      tx.productionShift.findMany({ where: { ...own, ...active, ...(selectedShift ? { id: selectedShift } : {}) },
        select: { ...namedRef, startTime: true, endTime: true }, take: 101 }),
      tx.productionShiftCalendar.findMany({
        where: { ...own, ...active, effectiveFrom: { lte: days[1] },
          OR: [{ effectiveTo: null }, { effectiveTo: { gte: days[0] } }] },
        include: {
          entries: { where: { date: { in: days } }, include: { shift: true } },
          template: { include: { days: { include: { shift: true } } } },
        }, take: 101,
      }),
    ]);
    if (shifts.length > 100 || calendars.length > 100) invalid('lookupLimit');
    const shiftResolution = resolveMonitoringShift(calendars, shifts, observedAt);
    if (shiftResolution.ambiguous) invalid('ambiguousShift');
    const shift = shiftResolution.currentShift;
    if (selectedShift && !shift) invalid('shiftTime');
    const shiftDate = shift ? dateOnly(businessDate(shift.from)) : null;
    const productionDate = shiftDate ?? dateOnly(localToday);
    const placement: Prisma.OperationalPersonAssignmentWhereInput = {
      AND: [assignmentScope(ctx, observedAt), departmentId ? { departmentId } : {}],
    };
    const personWhere: Prisma.OperationalPersonWhereInput = {
      isActive: true,
      OR: [
        { assignments: { some: placement } },
        ...(shift && !departmentId ? [{ productionShiftAssignments: { some: { ...own, ...active, shiftId: shift.shiftId, ...currentAssignmentWindow(observedAt) } } }] : []),
      ],
    };
    const requestedOperator = input.operatorId ?? run?.operationalPersonId;
    const matched = await tx.operationalPerson.findMany({
      where: { AND: [personWhere, requestedOperator ? { id: requestedOperator } : { userId: actor }] },
      select: { ...namedRef, userId: true }, take: 2,
    });
    if (matched.length > 1) invalid('ambiguousOperator');
    if (requestedOperator && !matched.length) invalid('reference');
    const operator = matched[0] ?? null;
    if (operator && input.operatorId && operator.userId !== actor && !mayAttribute) forbidden();
    const packaging = run?.productionPackagingId ? await tx.productionPackaging.findFirst({
      where: { id: run.productionPackagingId, productionProduct: { ...own, id: run.productionProductDefinitionId } },
      select: { packagingType: true, netWeight: true, unit: { select: { code: true } } },
    }) : null;

    return {
      categoryId: category.id, machineId: machine?.id ?? null, machineCategoryId: machine?.categoryId ?? null,
      lineId: line?.id ?? null, departmentId: department?.id ?? null, productId: product?.id ?? null,
      runId: run?.id ?? null, shiftId: shift?.shiftId ?? null, operatorId: operator?.id ?? null,
      productionDate, shiftDate, observedAt,
      snapshot: {
        company: { code: ctx.companyCode, name: ctx.companyName }, branch: { code: ctx.branchCode, name: ctx.branchName },
        category, machine, line, department, product, packaging,
        run: run ? { code: run.runNumber, name: run.runNumber } : null,
        shift: shift ? { id: shift.shiftId, code: shift.shiftCode, name: shift.shiftName, from: shift.from, to: shift.to } : null,
        operator: operator ? { id: operator.id, code: operator.code, name: operator.name } : null,
        recorder: { id: recorder.id, name: recorder.name }, timezone: ANALYTICS_TIMEZONE,
      },
    };
  }

  async assertReviewer(tx: Tx, actor: string, ctx: ActiveOperationalContext, record: {
    recordedById: string; submittedById: string | null; departmentId: string | null; operatorId: string | null;
  }) {
    if (actor === record.recordedById || actor === record.submittedById) forbidden();
    if (ctx.source === 'SUPER_ADMIN') return;
    const now = new Date();
    const reviewer = { ...assignmentScope(ctx, now), person: { userId: actor, isActive: true } };
    const [leader, supervisor] = await Promise.all([
      record.departmentId ? tx.operationalPersonAssignment.findFirst({
        where: { ...reviewer, departmentId: record.departmentId, leadershipLevel: { not: 'NONE' } }, select: { id: true },
      }) : null,
      record.operatorId ? tx.supervisorAssignment.findFirst({
        where: { companyId: ctx.companyId, ...active, isActive: true, ...currentAssignmentWindow(now),
          assignment: { ...assignmentScope(ctx, now), personnelId: record.operatorId, departmentId: record.departmentId ?? undefined },
          supervisorAssignment: reviewer,
        }, select: { id: true },
      }) : null,
    ]);
    if (!leader && !supervisor) forbidden();
  }

  async references(kind: ReferenceKind, query: string, page: number, ctx: ActiveOperationalContext, byId?: string) {
    const own = scope(ctx);
    const skip = (page - 1) * 25;
    const take = 26;
    const options = { skip, take, orderBy: { code: 'asc' as const } };
    const lookup = byId ? { id: byId } : { OR: [{ code: { contains: query } }, { name: { contains: query } }] };
    const where = { ...own, ...active, ...lookup };
    switch (kind) {
      case 'categories': return this.db.operationType.findMany({ ...options, where: { ...active, ...lookup }, select: namedRef });
      case 'equipmentTypes': return this.db.machineCategory.findMany({ ...options, where: { ...active, ...lookup }, select: namedRef });
      case 'departments': return this.db.department.findMany({ ...options, where: { AND: [branchDepartment(ctx), lookup] }, select: namedRef });
      case 'machines': return this.db.machine.findMany({ ...options, where: {
        ...where, ...(ctx.departmentId || ctx.administrationId ? { department: branchDepartment(ctx) } : {}),
      }, select: namedRef });
      case 'lines': return this.db.productionLine.findMany({ ...options, where: { ...where, department: branchDepartment(ctx) }, select: namedRef });
      case 'shifts': return this.db.productionShift.findMany({ ...options, where, select: namedRef });
      case 'runs': return (await this.db.productionRun.findMany({
        skip, take, orderBy: { runNumber: 'desc' }, where: { ...own, deletedAt: null, ...(byId ? { id: byId } : { runNumber: { contains: query } }),
          productionLine: { department: branchDepartment(ctx) } },
        select: { id: true, runNumber: true },
      })).map(row => ({ id: row.id, code: row.runNumber, name: row.runNumber }));
      case 'products': return this.db.product.findMany({ ...options, where: { ...active, ...lookup,
        productionDefinitions: { some: { ...own, ...active } } }, select: namedRef });
      case 'items': return this.db.product.findMany({ ...options, where: { ...active, ...lookup }, select: namedRef });
      case 'people': return this.db.operationalPerson.findMany({ ...options, where: { ...lookup, isActive: true,
        assignments: { some: assignmentScope(ctx, new Date()) } }, select: namedRef });
      case 'recorders': return (await this.db.user.findMany({ skip, take, orderBy: [{ name: 'asc' }, { id: 'asc' }],
        where: { ...active, ...(byId ? { id: byId } : { name: { contains: query } }), captureRevisionRecorder: { some: { ...own,
          ...(ctx.departmentId || ctx.administrationId ? { department: branchDepartment(ctx) } : {}) } } },
        select: { id: true, name: true },
      })).map(row => ({ ...row, code: row.name }));
      case 'units': return (await this.db.unit.findMany({
        ...options, where: { isActive: true, ...(byId ? { id: byId } : { OR: [{ code: { contains: query } }, { nameAr: { contains: query } }, { nameEn: { contains: query } }] }) },
        select: { id: true, code: true, nameEn: true, nameAr: true, symbol: true },
      })).map(row => ({ ...row, name: row.nameEn }));
      case 'inspections': return (await this.db.productionInspection.findMany({
        skip, take, orderBy: { inspectionNumber: 'desc' }, where: { ...own, deletedAt: null,
          ...(byId ? { id: byId } : { inspectionNumber: { contains: query } }),
          ...(ctx.departmentId || ctx.administrationId ? { OR: [
            { machine: { ...own, department: branchDepartment(ctx) } }, { productionLine: { ...own, department: branchDepartment(ctx) } },
          ] } : {}) },
        select: { id: true, inspectionNumber: true },
      })).map(row => ({ id: row.id, code: row.inspectionNumber, name: row.inspectionNumber }));
      case 'issueLines': return (await this.db.productionMaterialDocumentLine.findMany({
        skip, take, orderBy: [{ document: { documentNumber: 'desc' } }, { lineNumber: 'asc' }],
        where: { ...own, ...(byId ? { id: byId } : {}), document: {
          ...own, status: 'POSTED', documentType: 'ISSUE', ...(byId ? {} : { documentNumber: { contains: query } }),
          productionRun: { ...own, productionLine: { department: branchDepartment(ctx) } },
        } }, select: { id: true, lineNumber: true, productNameSnapshot: true, document: { select: { documentNumber: true } } },
      })).map(row => ({ id: row.id, code: row.document.documentNumber + '/' + row.lineNumber, name: row.productNameSnapshot }));
      case 'generalIssueLines': return (await this.db.generalInventoryIssueLine.findMany({
        skip, take, orderBy: [{ issue: { issueNumber: 'desc' } }, { lineNumber: 'asc' }],
        where: { ...own, ...(byId ? { id: byId } : {}), issue: { ...own, status: 'POSTED', ...(byId ? {} : { issueNumber: { contains: query } }) } },
        select: { id: true, lineNumber: true, productNameSnapshot: true, issue: { select: { issueNumber: true } } },
      })).map(row => ({ id: row.id, code: row.issue.issueNumber + '/' + row.lineNumber, name: row.productNameSnapshot }));
      case 'downtimeLogs': return (await this.db.downtimeLog.findMany({
        skip, take, orderBy: [{ startTime: 'desc' }, { id: 'asc' }],
        where: { cancelledAt: null, machine: { ...own, department: branchDepartment(ctx) },
          ...(byId ? { id: byId } : { OR: [{ reason: { contains: query } }, { machine: { code: { contains: query } } }] }),
          AND: [{ OR: [{ companyId: own.companyId }, { companyId: null }] }, { OR: [{ branchId: own.branchId }, { branchId: null }] }] },
        select: { id: true, startTime: true, reason: true, machine: { select: { code: true } } },
      })).map(row => ({ id: row.id, code: row.machine.code + ' ' + row.startTime.toISOString(), name: row.reason }));
      case 'downtimeSegments': return (await this.db.downtimeSegment.findMany({
        skip, take, orderBy: [{ startedAt: 'desc' }, { id: 'asc' }],
        where: { ...own, status: { not: 'CANCELLED' }, ...(byId ? { id: byId } : { OR: [
          { machine: { code: { contains: query } } }, { reason: { code: { contains: query } } },
        ] }),
          AND: [{ OR: [{ machine: { ...own, department: branchDepartment(ctx) } }, { productionLine: { ...own, department: branchDepartment(ctx) } }] }] },
        select: { id: true, startedAt: true, machine: { select: { code: true } }, reason: { select: { nameAr: true, nameEn: true } } },
      })).map(row => ({ id: row.id, code: (row.machine?.code ?? '') + ' ' + row.startedAt.toISOString(),
        name: row.reason?.nameEn ?? '', nameEn: row.reason?.nameEn, nameAr: row.reason?.nameAr }));
      case 'maintenanceRequests': return (await this.db.maintenanceRequest.findMany({
        skip, take, orderBy: { requestNumber: 'desc' }, where: { deletedAt: null, machine: { ...own, department: branchDepartment(ctx) },
          ...(byId ? { id: byId } : { requestNumber: { contains: query } }) },
        select: { id: true, requestNumber: true, title: true },
      })).map(row => ({ id: row.id, code: row.requestNumber, name: row.title }));
      case 'outputEvents': return (await this.db.productionOutputEvent.findMany({
        skip, take, orderBy: [{ occurredAt: 'desc' }, { id: 'asc' }],
        where: { ...own, productionRun: { ...own, productionLine: { department: branchDepartment(ctx) },
          ...(byId ? {} : { runNumber: { contains: query } }) }, ...(byId ? { id: byId } : {}) },
        select: { id: true, occurredAt: true, quantity: true, unit: true, productionRun: { select: { runNumber: true } } },
      })).map(row => ({ id: row.id, code: row.productionRun.runNumber + ' ' + row.occurredAt.toISOString(), name: row.quantity.toString() + ' ' + row.unit }));
      case 'reasons': return (await this.db.operationalLossReason.findMany({
        ...options, where: { ...own, ...active, ...(byId ? { id: byId } : { OR: [{ code: { contains: query } }, { nameAr: { contains: query } }, { nameEn: { contains: query } }] }) },
        select: { id: true, code: true, nameAr: true, nameEn: true },
      })).map(row => ({ ...row, name: row.nameEn }));
    }
  }
}

export const REFERENCE_KINDS = ['categories', 'equipmentTypes', 'departments', 'machines', 'lines', 'shifts', 'runs', 'products', 'items', 'people', 'recorders', 'units', 'reasons', 'inspections', 'issueLines', 'generalIssueLines', 'downtimeLogs', 'downtimeSegments', 'maintenanceRequests', 'outputEvents'] as const;
export type ReferenceKind = typeof REFERENCE_KINDS[number];
