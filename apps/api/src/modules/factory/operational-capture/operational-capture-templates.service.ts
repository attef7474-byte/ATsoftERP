import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditService } from '../../../common/audit/audit.service';
import { ActiveOperationalContext } from '../../../common/operational-context/operational-context.types';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { businessDate } from '../production-analytics/production-monitoring.util';
import { CreateTemplateDto, PageDto, UpdateVersionDto, VersionActionDto, VersionDto } from './operational-capture.dto';
import { conflict, dateOnly, decimal, distinct, forbidden, invalid, missing, scope, serial, textValue, typedValue, Version, versionInclude } from './operational-capture.domain';

type Tx = Prisma.TransactionClient;
export type Applicability = {
  categoryId: string;
  machineId?: string | null;
  machineCategoryId?: string | null;
  lineId?: string | null;
  departmentId?: string | null;
  productionDate: Date;
};

export function departmentScope(ctx: ActiveOperationalContext) {
  if (ctx.departmentId) return { departmentId: ctx.departmentId };
  if (ctx.administrationId) return { department: { administrationId: ctx.administrationId } };
  return {};
}

function writableVersion(ctx: ActiveOperationalContext) {
  return { template: scope(ctx, true), ...departmentScope(ctx) };
}

function readableVersion(ctx: ActiveOperationalContext): Prisma.OperationalCaptureVersionWhereInput {
  if (ctx.departmentId || ctx.administrationId) {
    return { template: scope(ctx), OR: [{ departmentId: null }, departmentScope(ctx)] };
  }
  return { template: scope(ctx) };
}

export function applicabilityKeys(input: Applicability): string[] {
  return [
    input.machineId && 'MACHINE:' + input.machineId,
    input.lineId && 'LINE:' + input.lineId,
    input.machineCategoryId && 'TYPE:' + input.machineCategoryId,
    input.departmentId && 'DEPARTMENT:' + input.departmentId,
    'GENERAL',
  ].filter((key): key is string => Boolean(key));
}

export function selectVersion<T extends { scopeKey: string }>(keys: string[], candidates: T[]): T {
  for (const key of keys) {
    const matches = candidates.filter(row => row.scopeKey === key);
    if (matches.length > 1) conflict('ambiguousTemplate');
    if (matches.length === 1) return matches[0];
  }
  return missing('missingTemplate');
}

@Injectable()
export class OperationalCaptureTemplates {
  constructor(private readonly db: PrismaService, private readonly audit: AuditService) {}

  async list(query: PageDto, ctx: ActiveOperationalContext) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const where: Prisma.OperationalCaptureVersionWhereInput = {
      AND: [readableVersion(ctx), query.search ? { OR: [
        { template: { code: { contains: query.search } } },
        { nameAr: { contains: query.search } }, { nameEn: { contains: query.search } },
      ] } : {}],
    };
    const [data, total] = await Promise.all([
      this.db.operationalCaptureVersion.findMany({
        where, skip: (page - 1) * limit, take: limit,
        orderBy: [{ displayOrder: 'asc' }, { template: { code: 'asc' } }, { version: 'desc' }],
        select: { id: true, version: true, nameAr: true, nameEn: true, status: true, scopeKey: true,
          effectiveFrom: true, effectiveTo: true, lockVersion: true,
          template: { select: { id: true, code: true } }, category: { select: { code: true, name: true } } },
      }),
      this.db.operationalCaptureVersion.count({ where }),
    ]);
    return { data, meta: { page, limit, total, totalPages: Math.ceil(total / limit) } };
  }

  async one(id: string, ctx: ActiveOperationalContext, db: Tx = this.db, write = false): Promise<Version> {
    return await db.operationalCaptureVersion.findFirst({
      where: { id, ...(write ? writableVersion(ctx) : readableVersion(ctx)) }, include: versionInclude,
    }) ?? missing();
  }

  async resolve(input: Applicability, ctx: ActiveOperationalContext, db: Tx = this.db) {
    const keys = applicabilityKeys(input);
    const candidates = await db.operationalCaptureVersion.findMany({
      where: {
        AND: [readableVersion(ctx), {
          categoryId: input.categoryId, scopeKey: { in: keys }, status: { in: ['ACTIVE', 'SUPERSEDED', 'INACTIVE'] },
          effectiveFrom: { lte: input.productionDate },
          OR: [{ effectiveTo: null }, { effectiveTo: { gt: input.productionDate } }],
        }],
      },
      include: versionInclude,
      take: 32,
    });
    if (candidates.length === 32) conflict('ambiguousTemplate');
    return selectVersion(keys, candidates);
  }

  async create(input: CreateTemplateDto, actor: string, ctx: ActiveOperationalContext) {
    return serial(this.db, async tx => {
      const ownership = scope(ctx, true);
      if (await tx.operationalCaptureTemplate.findFirst({ where: { ...ownership, code: input.code } })) conflict('duplicateCode');
      const template = await tx.operationalCaptureTemplate.create({ data: { ...ownership, code: input.code } });
      return this.createVersion(tx, template.id, 1, input, actor, ctx, 'CREATE');
    });
  }

  async next(id: string, input: VersionDto, actor: string, ctx: ActiveOperationalContext) {
    return serial(this.db, async tx => {
      const base = await this.one(id, ctx, tx, true);
      const last = await tx.operationalCaptureVersion.findFirst({
        where: { templateId: base.templateId, template: scope(ctx, true) }, orderBy: { version: 'desc' }, select: { version: true },
      });
      return this.createVersion(tx, base.templateId, (last?.version ?? 0) + 1, input, actor, ctx, 'CREATE_VERSION');
    });
  }

  async update(id: string, input: UpdateVersionDto, actor: string, ctx: ActiveOperationalContext) {
    return serial(this.db, async tx => {
      const previous = await this.one(id, ctx, tx, true);
      if (previous.status !== 'DRAFT' || previous.lockVersion !== input.lockVersion) conflict();
      const { data, sections, counters } = await this.prepare(tx, input, ctx);
      const updated = await tx.operationalCaptureVersion.updateMany({
        where: { id, ...writableVersion(ctx), status: 'DRAFT', lockVersion: input.lockVersion },
        data: { ...data, lockVersion: { increment: 1 } },
      });
      if (updated.count !== 1) conflict();
      await tx.operationalCaptureOption.deleteMany({ where: { field: { versionId: id, version: writableVersion(ctx) } } });
      await tx.operationalCaptureField.deleteMany({ where: { versionId: id, version: writableVersion(ctx) } });
      await tx.operationalCaptureSection.deleteMany({ where: { versionId: id, version: writableVersion(ctx) } });
      await tx.operationalCaptureCounter.deleteMany({ where: { versionId: id, version: writableVersion(ctx) } });
      await this.writeDefinitions(tx, id, sections, counters);
      const next = await this.one(id, ctx, tx, true);
      await this.log(tx, 'UPDATE_DRAFT', next, actor, ctx, previous);
      return next;
    });
  }

  async activate(id: string, input: VersionActionDto, actor: string, ctx: ActiveOperationalContext) {
    return serial(this.db, async tx => {
      const current = await this.one(id, ctx, tx, true);
      if (current.status !== 'DRAFT' || current.lockVersion !== input.lockVersion) conflict();
      if (!current.sections.some(section => section.enabled && section.fields.some(field => field.enabled)) && !current.counters.length) invalid('emptyTemplate');
      if (current.effectiveTo && current.effectiveTo <= dateOnly(businessDate(new Date()))) invalid('invalidWindow');
      // Revalidate scoped references in the same transaction, including archived equipment and units.
      await this.validateScope(tx, current, ctx);
      const unitIds = [...new Set([
        ...current.sections.flatMap(section => section.fields.flatMap(field => field.unitId ?? [])),
        ...current.counters.map(counter => counter.unitId),
      ])];
      if (unitIds.length && await tx.unit.count({ where: { id: { in: unitIds }, isActive: true } }) !== unitIds.length) invalid('reference');
      const overlapWhere = {
        template: scope(ctx, true), id: { not: id }, categoryId: current.categoryId, scopeKey: current.scopeKey,
        status: { in: ['ACTIVE', 'SUPERSEDED', 'INACTIVE'] },
        ...(current.effectiveTo ? { effectiveFrom: { lt: current.effectiveTo } } : {}),
        OR: [{ effectiveTo: null }, { effectiveTo: { gt: current.effectiveFrom } }],
      } satisfies Prisma.OperationalCaptureVersionWhereInput;
      const overlaps = await tx.operationalCaptureVersion.findMany({ where: overlapWhere, include: versionInclude, take: 2 });
      const predecessor = overlaps[0];
      if (overlaps.length || input.supersedesVersionId) {
        if (overlaps.length !== 1 || predecessor.id !== input.supersedesVersionId || predecessor.templateId !== current.templateId ||
            predecessor.status !== 'ACTIVE' || predecessor.effectiveFrom >= current.effectiveFrom ||
            current.effectiveFrom < dateOnly(businessDate(new Date()))) conflict('overlap');
        const next = await tx.operationalCaptureVersion.update({
          where: { id: predecessor.id, ...writableVersion(ctx), lockVersion: predecessor.lockVersion, status: 'ACTIVE' },
          data: { status: 'SUPERSEDED', effectiveTo: current.effectiveFrom, lockVersion: { increment: 1 } }, include: versionInclude,
        });
        await this.log(tx, 'SUPERSEDE', next, actor, ctx, predecessor, input.reason);
      }
      const next = await tx.operationalCaptureVersion.update({
        where: { id, ...writableVersion(ctx), lockVersion: input.lockVersion, status: 'DRAFT' },
        data: { status: 'ACTIVE', lockVersion: { increment: 1 } }, include: versionInclude,
      });
      await this.log(tx, 'ACTIVATE', next, actor, ctx, current, input.reason);
      return next;
    });
  }

  async retire(id: string, input: VersionActionDto, status: 'SUPERSEDED' | 'INACTIVE', actor: string, ctx: ActiveOperationalContext) {
    return serial(this.db, async tx => {
      const current = await this.one(id, ctx, tx, true);
      const reason = textValue(input.reason);
      if (!reason || !input.effectiveTo) invalid('exceptionRequired');
      const effectiveTo = dateOnly(input.effectiveTo);
      if (current.status !== 'ACTIVE' || current.lockVersion !== input.lockVersion) conflict();
      if (effectiveTo <= current.effectiveFrom || effectiveTo < dateOnly(businessDate(new Date())) ||
          (current.effectiveTo && effectiveTo > current.effectiveTo)) invalid('invalidWindow');
      const next = await tx.operationalCaptureVersion.update({
        where: { id, ...writableVersion(ctx), lockVersion: input.lockVersion, status: 'ACTIVE' },
        data: { status, effectiveTo, lockVersion: { increment: 1 } }, include: versionInclude,
      });
      await this.log(tx, status === 'INACTIVE' ? 'DEACTIVATE' : 'SUPERSEDE', next, actor, ctx, current, reason);
      return next;
    });
  }

  private async validateScope(tx: Tx, input: Pick<VersionDto, 'categoryId' | 'machineId' | 'lineId' | 'machineCategoryId' | 'departmentId'>, ctx: ActiveOperationalContext) {
    const owned = scope(ctx, true);
    const active = { status: 'ACTIVE', deletedAt: null } as const;
    const [category, machine, line, type] = await Promise.all([
      tx.operationType.findFirst({ where: { id: input.categoryId, ...active } }),
      input.machineId ? tx.machine.findFirst({ where: { id: input.machineId, ...owned, ...active } }) : null,
      input.lineId ? tx.productionLine.findFirst({ where: { id: input.lineId, ...owned, ...active } }) : null,
      input.machineCategoryId ? tx.machineCategory.findFirst({ where: { id: input.machineCategoryId, ...active } }) : null,
    ]);
    if (!category || (input.machineId && !machine) || (input.lineId && !line) || (input.machineCategoryId && !type)) invalid('reference');
    if ([machine, line, type].filter(Boolean).length > 1) invalid('scope');
    if (input.departmentId && (machine?.departmentId ?? line?.departmentId) && (machine?.departmentId ?? line?.departmentId) !== input.departmentId) invalid('scope');
    const departmentId = machine?.departmentId ?? line?.departmentId ?? input.departmentId ?? null;
    if (type && departmentId) invalid('scope');
    if (departmentId) {
      const department = await tx.department.findFirst({
        where: { id: departmentId, companyId: owned.companyId, OR: [{ branchId: owned.branchId }, { branchId: null }], ...active,
          ...(ctx.departmentId ? { AND: [{ id: ctx.departmentId }] } : {}),
          ...(ctx.administrationId ? { administrationId: ctx.administrationId } : {}) },
      });
      if (!department) invalid('reference');
    } else if (ctx.departmentId || ctx.administrationId) forbidden();
    return { categoryId: category.id, departmentId, machineId: machine?.id ?? null, lineId: line?.id ?? null,
      machineCategoryId: type?.id ?? null,
      scopeKey: applicabilityKeys({ ...input, productionDate: new Date(0), departmentId })[0] };
  }

  private async prepare(tx: Tx, input: VersionDto, ctx: ActiveOperationalContext) {
    const applicability = await this.validateScope(tx, input, ctx);
    const effectiveFrom = dateOnly(input.effectiveFrom);
    const effectiveTo = input.effectiveTo ? dateOnly(input.effectiveTo) : null;
    if (effectiveTo && effectiveTo <= effectiveFrom) invalid('invalidWindow');
    const named = (row: { nameAr: string; nameEn: string; displayOrder?: number }) => ({
      nameAr: textValue(row.nameAr) ?? invalid('name'), nameEn: textValue(row.nameEn) ?? invalid('name'), displayOrder: row.displayOrder ?? 0,
    });
    const flat = input.sections.flatMap(section => section.fields);
    if (flat.length > 120 || flat.reduce((sum, field) => sum + (field.options?.length ?? 0), 0) > 500) invalid('templateLimit');
    distinct(input.sections.map(section => section.code));
    distinct(flat.map(field => field.code));
    distinct((input.counters ?? []).map(counter => counter.code));
    const ids = [...new Set([...flat.map(field => field.unitId), ...(input.counters ?? []).map(counter => counter.unitId)]
      .filter((id): id is string => Boolean(id)))];
    const units = new Map((ids.length ? await tx.unit.findMany({ where: { id: { in: ids }, isActive: true } }) : []).map(unit => [unit.id, unit]));
    if (units.size !== ids.length) invalid('reference');
    const sections = input.sections.map(section => ({
      data: { ...named(section), code: section.code, enabled: section.enabled ?? true, condition: section.condition ?? null },
      fields: section.fields.map(field => {
        const numeric = field.kind === 'DECIMAL' || field.kind === 'INTEGER';
        const precision = field.kind === 'DECIMAL' ? field.precision ?? 0 : 0;
        if ((!numeric && [field.unitId, field.hardMin, field.hardMax, field.normalMin, field.normalMax].some(value => value != null)) ||
            (field.kind !== 'DECIMAL' && field.precision)) invalid('fieldConfig');
        const bound = (value: string | null | undefined) => value != null ? decimal(value, precision) : null;
        const hardMin = bound(field.hardMin), hardMax = bound(field.hardMax), normalMin = bound(field.normalMin), normalMax = bound(field.normalMax);
        if ((hardMin && hardMax && hardMin.gt(hardMax)) || (normalMin && normalMax && normalMin.gt(normalMax)) ||
            [normalMin, normalMax].some(value => value && (hardMin?.gt(value) || hardMax?.lt(value)))) invalid('fieldConfig');
        const options = (field.options ?? []).map(option => ({
          ...named(option), code: option.code, enabled: option.enabled ?? true,
        }));
        distinct(options.map(option => option.code));
        const select = field.kind === 'SELECT' || field.kind === 'MULTI_SELECT';
        if ((select && (field.enabled ?? true) && !options.some(option => option.enabled)) || (!select && options.length)) invalid('fieldConfig');
        const unit = field.unitId ? units.get(field.unitId) : null;
        const data = {
          ...named(field), code: field.code, kind: field.kind, description: textValue(field.description), helpAr: textValue(field.helpAr), helpEn: textValue(field.helpEn),
          enabled: field.enabled ?? true, required: field.required ?? false, condition: field.condition ?? null,
          isQuality: field.isQuality ?? false, exceptionRequired: field.exceptionRequired ?? false,
          unitId: unit?.id ?? null, unitCode: unit?.code ?? null, unitLabel: unit?.symbol ?? unit?.code ?? null,
          hardMin, hardMax, normalMin, normalMax, precision, textLength: field.textLength ?? 400,
          defaultJson: field.defaultValue == null ? null : JSON.stringify(field.defaultValue),
        };
        if (field.defaultValue != null) typedValue(data, field.defaultValue, options.map(option => ({ ...option, id: option.code })));
        return { data, options };
      }),
    }));
    const counters = (input.counters ?? []).map(counter => {
      const unit = units.get(counter.unitId) ?? invalid('reference');
      const rolloverAt = counter.rolloverAt == null ? null : decimal(counter.rolloverAt, counter.precision);
      if (rolloverAt?.lte(0) || (counter.mode === 'INTERVAL' && (rolloverAt || counter.allowReset))) invalid('counter');
      return { ...named(counter), code: counter.code, unitId: unit.id, unitCode: unit.code, unitLabel: unit.symbol ?? unit.code,
        kind: counter.kind, mode: counter.mode, precision: counter.precision ?? 0, allowReset: counter.allowReset ?? false,
        rolloverAt, ceilingCode: counter.ceilingCode ?? null };
    });
    for (const counter of counters) {
      if (!counter.ceilingCode) continue;
      const ceiling = counters.find(row => row.code === counter.ceilingCode);
      if (!ceiling || ceiling.code === counter.code || ceiling.ceilingCode || ceiling.kind !== counter.kind || ceiling.unitId !== counter.unitId) invalid('counterReconciliation');
    }
    return { data: { ...applicability, ...named(input), description: textValue(input.description), effectiveFrom, effectiveTo }, sections, counters };
  }

  private async writeDefinitions(tx: Tx, versionId: string, sections: Awaited<ReturnType<OperationalCaptureTemplates['prepare']>>['sections'],
    counters: Awaited<ReturnType<OperationalCaptureTemplates['prepare']>>['counters']) {
    for (const section of sections) {
      await tx.operationalCaptureSection.create({
        data: { ...section.data, versionId, fields: { create: section.fields.map(field => ({
          ...field.data, versionId, options: { createMany: { data: field.options } },
        })) } },
      });
    }
    if (counters.length) await tx.operationalCaptureCounter.createMany({ data: counters.map(counter => ({ ...counter, versionId })) });
  }

  private async createVersion(tx: Tx, templateId: string, version: number, input: VersionDto, actor: string, ctx: ActiveOperationalContext, action: string) {
    const { data, sections, counters } = await this.prepare(tx, input, ctx);
    const created = await tx.operationalCaptureVersion.create({ data: { ...data, templateId, version, createdById: actor } });
    await this.writeDefinitions(tx, created.id, sections, counters);
    const next = await this.one(created.id, ctx, tx, true);
    await this.log(tx, action, next, actor, ctx);
    return next;
  }

  private log(tx: Tx, action: string, next: Version, userId: string, ctx: ActiveOperationalContext, previous?: Version, reason?: string) {
    return this.audit.logWithClientBusiness(tx, { ...scope(ctx, true), userId, action, entity: 'OperationalCaptureVersion',
      entityId: next.id, previous, next, reason, metadata: { templateCode: next.template.code, version: next.version } });
  }
}
