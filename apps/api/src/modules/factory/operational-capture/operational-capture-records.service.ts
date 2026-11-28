import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditService } from '../../../common/audit/audit.service';
import { ActiveOperationalContext } from '../../../common/operational-context/operational-context.types';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { NumberingService } from '../../numbering/numbering.service';
import { OperationalCaptureContext } from './operational-capture-context.service';
import { activeFields, conflict, dateOnly, forbidden, hashRequest, invalid, missing, scope, serial, textValue, typedValue, versionInclude } from './operational-capture.domain';
import { CopyRecordDto, CreateRecordDto, RecordActionDto, RecordContentDto, RecordQueryDto, ResolveContextDto, UpdateRecordDto } from './operational-capture.dto';
import { prepareObservations } from './operational-capture-observations';
import { departmentScope, OperationalCaptureTemplates } from './operational-capture-templates.service';

const NUMBER_SEQUENCE = 'PRODUCTION_OPERATIONAL_CAPTURE';
const AUDIT_ENTITY = 'OperationalCaptureRecord';
type Tx = Prisma.TransactionClient;
type Actor = { id: string; mayAttribute?: boolean };
type RecordStatus = NonNullable<RecordQueryDto['status']>;
const transitions = {
  submit: { from: ['DRAFT', 'RETURNED'], to: 'SUBMITTED', supervisor: false, reason: false },
  review: { from: ['SUBMITTED'], to: 'SUBMITTED', supervisor: true, reason: false },
  approve: { from: ['SUBMITTED'], to: 'APPROVED', supervisor: true, reason: false },
  return: { from: ['SUBMITTED'], to: 'RETURNED', supervisor: true, reason: true },
  reject: { from: ['SUBMITTED'], to: 'REJECTED', supervisor: true, reason: true },
  lock: { from: ['APPROVED'], to: 'LOCKED', supervisor: true, reason: false },
} satisfies Record<string, { from: RecordStatus[]; to: RecordStatus; supervisor: boolean; reason: boolean }>;
export type RecordAction = keyof typeof transitions;

const root = { select: { id: true, recordNumber: true, currentRevision: true } } as const;
const summaryInclude = {
  record: root,
  version: { select: { id: true, version: true, nameAr: true, nameEn: true, template: { select: { id: true, code: true } } } },
} satisfies Prisma.OperationalCaptureRevisionInclude;

export const detailInclude = {
  record: root, version: { include: versionInclude },
  values: { include: { field: { select: { code: true, kind: true, isQuality: true, unitCode: true } },
    selections: { include: { option: { select: { code: true, nameAr: true, nameEn: true } } } },
    inspection: { select: { inspectionNumber: true } } } },
  materials: { orderBy: { id: 'asc' }, include: {
    issueLine: { select: { lineNumber: true, document: { select: { documentNumber: true } } } },
    generalIssueLine: { select: { lineNumber: true, issue: { select: { issueNumber: true } } } },
  } },
  downtime: { orderBy: { startedAt: 'asc' }, include: { request: { select: { requestNumber: true } } } },
  readings: { include: { counter: { select: { code: true, nameAr: true, nameEn: true, unitCode: true, kind: true } },
    output: { select: { occurredAt: true, requestId: true } } } },
} satisfies Prisma.OperationalCaptureRevisionInclude;

type Detail = Prisma.OperationalCaptureRevisionGetPayload<{ include: typeof detailInclude }>;
type Summary = Prisma.OperationalCaptureRevisionGetPayload<{ include: typeof summaryInclude }>;

function summary<T extends Summary>(row: T) {
  const { contextSnapshot, ...data } = row;
  const context = JSON.parse(contextSnapshot);
  return { ...data, context, reviewerName: context.reviewerName ?? null };
}
export function detail(row: Detail) {
  const data = summary(row);
  return {
    ...data,
    values: row.values.map(value => {
      const options = value.selections.map(selection => selection.option);
      const reading = value.numberValue?.toString() ?? value.integerValue?.toString() ?? value.booleanValue ??
        value.textValue ?? value.dateValue?.toISOString().slice(0, 10) ?? value.timeValue ??
        value.timestampValue?.toISOString() ?? (value.field.kind === 'SELECT' ? options[0]?.code : options.map(option => option.code));
      const { integerValue: _integer, numberValue: _number, booleanValue: _boolean, textValue: _text, dateValue: _date,
        timeValue: _time, timestampValue: _timestamp, selections: _selections, ...rest } = value;
      return { ...rest, options, code: value.field.code, value: reading };
    }),
  };
}

export function contentFromDetail(row: ReturnType<typeof detail>): RecordContentDto {
  return {
    batch: row.batch, notes: row.notes,
    values: row.values.map(value => ({
      code: value.code, value: value.value, exceptionReason: value.exceptionReason ?? undefined,
      observedAt: value.observedAt?.toISOString(), result: value.result ?? undefined, inspectionId: value.inspectionId ?? undefined,
    })),
    materials: row.materials.map(value => ({
      productId: value.productId, unitId: value.unitId, quantity: value.quantity.toString(),
      quality: value.quality ?? undefined, lot: value.lot ?? undefined, batch: value.batch ?? undefined,
      issueLineId: value.issueLineId ?? undefined, generalIssueLineId: value.generalIssueLineId ?? undefined, notes: value.notes ?? undefined,
    })),
    downtime: row.downtime.map(value => ({
      startedAt: value.startedAt.toISOString(), endedAt: value.endedAt?.toISOString(), machineId: value.machineId ?? undefined,
      reasonId: value.reasonId, logId: value.logId ?? undefined, segmentId: value.segmentId ?? undefined,
      maintenanceRequestId: value.maintenanceRequestId ?? undefined, notes: value.notes ?? undefined,
    })),
    readings: row.readings.map(value => ({
      code: value.counter.code, opening: value.opening?.toString(), closing: value.closing.toString(),
      openedAt: value.openedAt?.toISOString(), closedAt: value.closedAt?.toISOString(),
      exception: value.exception === 'DECREASE' ? undefined : value.exception ?? undefined,
      exceptionReason: value.exceptionReason ?? undefined, outputEventId: value.outputEventId ?? undefined,
    })),
  };
}

export function recordWhere(query: RecordQueryDto, ctx: ActiveOperationalContext): Prisma.OperationalCaptureRevisionWhereInput {
  const { companyId, branchId } = scope(ctx);
  if (query.branchId && query.branchId !== branchId) forbidden();
  if (query.departmentId && ctx.departmentId && query.departmentId !== ctx.departmentId) forbidden();
  const from = query.from ? dateOnly(query.from) : undefined;
  const to = query.to ? dateOnly(query.to) : undefined;
  if (from && to && from > to) invalid('invalidWindow');
  const day = query.productionDate ? dateOnly(query.productionDate) : undefined;
  return {
    companyId, branchId, ...departmentScope(ctx), isCurrent: true,
    ...(query.departmentId ? { departmentId: query.departmentId } : {}),
    ...(day || from || to ? { productionDate: { equals: day, gte: from, lte: to } } : {}),
    ...(query.search ? { record: { companyId, branchId, recordNumber: { contains: query.search } } } : {}),
    ...(query.categoryId || query.templateId ? { version: { categoryId: query.categoryId, templateId: query.templateId, template: { companyId, branchId } } } : {}),
    status: query.status, machineId: query.machineId, lineId: query.lineId, productId: query.productId,
    shiftId: query.shiftId, operatorId: query.operatorId, recordedById: query.recorderId, versionId: query.versionId,
  };
}

@Injectable()
export class OperationalCaptureRecords {
  constructor(private readonly db: PrismaService, private readonly audit: AuditService, private readonly numbering: NumberingService,
    private readonly context: OperationalCaptureContext, private readonly templates: OperationalCaptureTemplates) {}

  async resolve(input: ResolveContextDto, actor: Actor, ctx: ActiveOperationalContext) {
    const context = await this.context.resolve(input, actor.id, ctx, this.db, actor.mayAttribute);
    const version = await this.templates.resolve(context, ctx);
    return { context, version };
  }

  async list(query: RecordQueryDto, ctx: ActiveOperationalContext) {
    const where = recordWhere(query, ctx);
    const page = query.page ?? 1;
    const limit = query.limit ?? 25;
    const [rows, total] = await Promise.all([
      this.db.operationalCaptureRevision.findMany({ where, include: summaryInclude, take: limit, skip: (page - 1) * limit,
        orderBy: [{ productionDate: 'desc' }, { observedAt: 'desc' }, { id: 'desc' }] }),
      this.db.operationalCaptureRevision.count({ where }),
    ]);
    return { data: rows.map(summary), meta: { page, limit, total, totalPages: Math.ceil(total / limit) } };
  }

  private async current(recordId: string, ctx: ActiveOperationalContext, db: Tx = this.db, write = false): Promise<Detail> {
    return await db.operationalCaptureRevision.findFirst({
      where: { recordId, ...scope(ctx, write), ...departmentScope(ctx), isCurrent: true }, include: detailInclude,
    }) ?? missing();
  }

  async one(recordId: string, ctx: ActiveOperationalContext) {
    return detail(await this.current(recordId, ctx));
  }

  async version(recordId: string, revision: number, ctx: ActiveOperationalContext) {
    const row = await this.db.operationalCaptureRevision.findFirst({
      where: { recordId, revision, ...scope(ctx), ...departmentScope(ctx) }, include: detailInclude,
    });
    return detail(row ?? missing());
  }

  async history(recordId: string, ctx: ActiveOperationalContext, query: RecordQueryDto) {
    await this.current(recordId, ctx);
    const { companyId, branchId } = scope(ctx);
    const page = query.page ?? 1;
    const limit = query.limit ?? 25;
    const [revisions, audit] = await Promise.all([
      this.db.operationalCaptureRevision.findMany({
        where: { recordId, companyId, branchId, ...departmentScope(ctx) },
        include: summaryInclude, orderBy: { revision: 'desc' }, skip: (page - 1) * limit, take: limit,
      }),
      this.db.auditLog.findMany({
        where: { entity: AUDIT_ENTITY, entityId: recordId, AND: [
          { details: { contains: JSON.stringify({ companyId, branchId }) } },
        ] },
        select: { id: true, action: true, createdAt: true, details: true, user: { select: { name: true } } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * limit, take: limit,
      }),
    ]);
    return {
      revisions: revisions.map(summary),
      audit: audit.map(event => {
        const { details, ...data } = event;
        const parsed = JSON.parse(details ?? '{}');
        return { ...data, reason: parsed.reason ?? null, revision: parsed.metadata?.revision };
      }),
    };
  }

  async create(input: CreateRecordDto, actor: Actor, ctx: ActiveOperationalContext) {
    return serial(this.db, tx => this.createIn(tx, input, actor, ctx));
  }

  async prepareCreate(tx: Tx, input: CreateRecordDto, actor: Actor, ctx: ActiveOperationalContext, requireComplete = false) {
    scope(ctx, true);
    const context = await this.context.resolve(input.context, actor.id, ctx, tx, actor.mayAttribute);
    const version = await this.templates.resolve(context, ctx, tx);
    if (input.versionId !== version.id) conflict('templateChanged');
    const content = await prepareObservations(tx, input, version, context, ctx, requireComplete);
    return { context, version, content };
  }

  async createIn(tx: Tx, input: CreateRecordDto, actor: Actor, ctx: ActiveOperationalContext,
    identity?: { hash: string; sourceId: string }, requireComplete = false) {
    const own = scope(ctx, true);
    const requestHash = identity?.hash ?? hashRequest(input);
    const existing = await tx.operationalCaptureRecord.findFirst({ where: { ...own, requestId: input.requestId } });
    if (existing) {
      const prior = await this.current(existing.id, ctx, tx, true);
      const first = await tx.operationalCaptureRevision.findFirst({
        where: { ...own, ...departmentScope(ctx), recordId: existing.id, revision: 1 }, select: { recordedById: true },
      });
      if (first?.recordedById !== actor.id) forbidden();
      if (existing.requestHash !== requestHash) conflict('requestReuse');
      return detail(prior);
    }
    const { context, version, content } = await this.prepareCreate(tx, input, actor, ctx, requireComplete);
    const recordNumber = await this.numbering.generateNumberAtomicWithClient(NUMBER_SEQUENCE, tx);
    const record = await tx.operationalCaptureRecord.create({ data: { ...own, recordNumber, requestId: input.requestId, requestHash } });
    const created = await tx.operationalCaptureRevision.create({
      data: {
        ...own, recordId: record.id, versionId: version.id, revision: 1, productionDate: context.productionDate,
        shiftDate: context.shiftDate, observedAt: context.observedAt, departmentId: context.departmentId,
        machineId: context.machineId, lineId: context.lineId, runId: context.runId, productId: context.productId,
        shiftId: context.shiftId, operatorId: context.operatorId, recordedById: actor.id,
        contextSnapshot: JSON.stringify(context.snapshot), ...content,
      }, include: detailInclude,
    });
    await this.log(tx, identity ? 'COPY_AS_NEW' : 'CREATE', created, actor.id, ctx, undefined, undefined, identity?.sourceId);
    return detail(created);
  }

  async update(recordId: string, input: UpdateRecordDto, actor: Actor, ctx: ActiveOperationalContext) {
    return serial(this.db, async tx => {
      const row = await this.current(recordId, ctx, tx, true);
      this.assertDraft(row, actor.id);
      if (row.lockVersion !== input.lockVersion) conflict();
      await this.assertWritableContext(tx, row, ctx);
      const content = await prepareObservations(tx, input, row.version, row, ctx);
      const where = { id: row.id, ...scope(ctx, true), ...departmentScope(ctx), isCurrent: true, lockVersion: input.lockVersion };
      if ((await tx.operationalCaptureRevision.updateMany({ where, data: { lockVersion: { increment: 1 } } })).count !== 1) conflict();
      const filter = { revisionId: row.id, revision: { ...scope(ctx, true), ...departmentScope(ctx), isCurrent: true } };
      await tx.operationalCaptureSelection.deleteMany({ where: { value: filter } });
      await tx.operationalCaptureValue.deleteMany({ where: filter });
      await tx.operationalCaptureMaterial.deleteMany({ where: filter });
      await tx.operationalCaptureDowntime.deleteMany({ where: filter });
      await tx.operationalCaptureReading.deleteMany({ where: filter });
      const next = await tx.operationalCaptureRevision.update({
        where: { ...where, lockVersion: input.lockVersion + 1 }, data: content, include: detailInclude,
      });
      await this.log(tx, 'UPDATE_DRAFT', next, actor.id, ctx, row);
      return detail(next);
    });
  }

  async transition(recordId: string, action: RecordAction, input: RecordActionDto, actor: Actor, ctx: ActiveOperationalContext) {
    return serial(this.db, async tx => {
      const row = await this.current(recordId, ctx, tx, true);
      const rule = transitions[action];
      if (!(rule.from as readonly string[]).includes(row.status) || row.lockVersion !== input.lockVersion) conflict('transition');
      await this.assertWritableContext(tx, row, ctx);
      const reason = textValue(input.reason);
      if (rule.reason && !reason) invalid('exceptionRequired');
      if (rule.supervisor) await this.context.assertReviewer(tx, actor.id, ctx, row);
      else {
        this.assertDraft(row, actor.id);
        await prepareObservations(tx, contentFromDetail(detail(row)), row.version, row, ctx, true);
      }
      const context = JSON.parse(row.contextSnapshot);
      if (action === 'submit') delete context.reviewerName;
      else if (action !== 'lock') {
        const reviewer = await tx.user.findFirst({
          where: { id: actor.id, status: 'ACTIVE', deletedAt: null }, select: { name: true },
        });
        if (!reviewer) forbidden();
        context.reviewerName = reviewer.name;
      }
      const now = new Date();
      const data = {
        status: rule.to, contextSnapshot: JSON.stringify(context), lockVersion: { increment: 1 },
        ...(action === 'submit' ? { submittedAt: now, submittedById: actor.id, reviewedAt: null, reviewedById: null, reviewNotes: null } :
          action === 'lock' ? { lockedAt: now, lockedById: actor.id } : { reviewedAt: now, reviewedById: actor.id, reviewNotes: reason }),
      };
      const next = await tx.operationalCaptureRevision.update({
        where: { id: row.id, ...scope(ctx, true), ...departmentScope(ctx), isCurrent: true, status: row.status, lockVersion: input.lockVersion },
        data, include: detailInclude,
      });
      await this.log(tx, action.toUpperCase(), next, actor.id, ctx, row, reason);
      return detail(next);
    });
  }

  async correct(recordId: string, input: RecordActionDto, actor: Actor, ctx: ActiveOperationalContext) {
    return serial(this.db, async tx => {
      const row = await this.current(recordId, ctx, tx, true);
      const reason = textValue(input.reason) ?? invalid('exceptionRequired');
      if (!['APPROVED', 'LOCKED'].includes(row.status) || row.lockVersion !== input.lockVersion) conflict('transition');
      await this.assertWritableContext(tx, row, ctx);
      const recorder = await tx.user.findFirst({ where: { id: actor.id, status: 'ACTIVE', deletedAt: null }, select: { id: true, name: true } });
      if (!recorder) forbidden();
      const content = await prepareObservations(tx, contentFromDetail(detail(row)), row.version, row, ctx);
      const own = scope(ctx, true);
      const lock = await tx.operationalCaptureRevision.updateMany({
        where: { id: row.id, ...own, ...departmentScope(ctx), isCurrent: true, lockVersion: input.lockVersion },
        data: { isCurrent: false },
      });
      if (lock.count !== 1) conflict();
      const revision = row.revision + 1;
      const advanced = await tx.operationalCaptureRecord.updateMany({ where: { id: recordId, ...own, currentRevision: row.revision },
        data: { currentRevision: revision } });
      if (advanced.count !== 1) conflict();
      const next = await tx.operationalCaptureRevision.create({
        data: {
          ...own, recordId, revision, versionId: row.versionId, observedAt: row.observedAt,
          productionDate: row.productionDate, shiftDate: row.shiftDate, departmentId: row.departmentId,
          machineId: row.machineId, lineId: row.lineId, runId: row.runId, productId: row.productId,
          shiftId: row.shiftId, operatorId: row.operatorId, recordedById: actor.id,
          contextSnapshot: JSON.stringify({ ...JSON.parse(row.contextSnapshot), reviewerName: undefined, recorder }),
          correctionReason: reason, ...content,
        }, include: detailInclude,
      });
      await this.log(tx, 'CORRECT', next, actor.id, ctx, row, reason);
      return detail(next);
    });
  }

  async copy(recordId: string, input: CopyRecordDto, actor: Actor, ctx: ActiveOperationalContext) {
    return serial(this.db, async tx => {
      const row = await this.current(recordId, ctx, tx);
      const own = scope(ctx, true);
      const hash = hashRequest({ recordId, ...input });
      const prior = await tx.operationalCaptureRecord.findFirst({ where: { ...own, requestId: input.requestId } });
      if (prior) return this.createIn(tx, { ...input, values: [] }, actor, ctx, { hash, sourceId: recordId });
      const context = await this.context.resolve(input.context, actor.id, ctx, tx, actor.mayAttribute);
      const version = await this.templates.resolve(context, ctx, tx);
      if (input.versionId !== version.id) conflict('templateChanged');
      const fields = new Map(activeFields(version, context).map(field => [field.code, field]));
      const omitted: string[] = [];
      const values = contentFromDetail(detail(row)).values.flatMap(value => {
        const target = fields.get(value.code);
        const source = activeFields(row.version, row).find(field => field.code === value.code);
        if (!target || !source || source.kind !== target.kind || source.unitCode !== target.unitCode || source.isQuality || target.isQuality) {
          omitted.push(value.code);
          return [];
        }
        try {
          typedValue(target, value.value, target.options);
          return [{ code: value.code, value: value.value }];
        } catch (error) {
          if (!(error instanceof Error) || error.name !== 'BadRequestException') throw error;
          omitted.push(value.code);
          return [];
        }
      });
      if ((omitted.length || row.materials.length || row.downtime.length || row.readings.length) && !input.acknowledgeOmissions) {
        conflict('copyReview', { fields: omitted });
      }
      return this.createIn(tx, { context: input.context, versionId: input.versionId, requestId: input.requestId, values },
        actor, ctx, { hash, sourceId: recordId });
    });
  }

  private assertDraft(row: Detail, actor: string) {
    if (!['DRAFT', 'RETURNED'].includes(row.status)) conflict('transition');
    if (row.recordedById !== actor) forbidden();
  }

  private async assertWritableContext(tx: Tx, row: Detail, ctx: ActiveOperationalContext) {
    const own = scope(ctx, true);
    const [branch, department, machine, line] = await Promise.all([
      tx.branch.findFirst({ where: { id: own.branchId, companyId: own.companyId, status: 'ACTIVE', deletedAt: null,
        company: { id: own.companyId, status: 'ACTIVE', deletedAt: null } }, select: { id: true } }),
      row.departmentId ? tx.department.findFirst({ where: { id: row.departmentId, companyId: own.companyId,
        OR: [{ branchId: own.branchId }, { branchId: null }], status: 'ACTIVE', deletedAt: null }, select: { id: true } }) : null,
      row.machineId ? tx.machine.findFirst({ where: { id: row.machineId, ...own, status: 'ACTIVE', deletedAt: null }, select: { id: true } }) : null,
      row.lineId ? tx.productionLine.findFirst({ where: { id: row.lineId, ...own, status: 'ACTIVE', deletedAt: null }, select: { id: true } }) : null,
    ]);
    if (!branch || (row.departmentId && !department) || (row.machineId && !machine) || (row.lineId && !line)) invalid('reference');
  }

  private async log(tx: Tx, action: string, next: Detail, actor: string, ctx: ActiveOperationalContext, previous?: Detail, reason?: string | null, sourceId?: string) {
    const employee = await tx.operationalPerson.findFirst({ where: { userId: actor, assignments: { some: { companyId: ctx.companyId, status: 'ACTIVE', deletedAt: null } } }, select: { id: true } });
    await this.audit.logWithClientBusiness(tx, {
      ...scope(ctx, true), userId: actor, employeeId: employee?.id, action, entity: AUDIT_ENTITY, entityId: next.recordId,
      previous: previous ? detail(previous) : undefined, next: detail(next), reason: reason ?? undefined,
      metadata: { recordNumber: next.record.recordNumber, revision: next.revision, operatorId: next.operatorId, sourceId },
    });
  }
}
