import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ActiveOperationalContext } from '../../../common/operational-context/operational-context.types';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { adjacentBusinessDate, businessDate } from '../production-analytics/production-monitoring.util';
import { RecordQueryDto } from './operational-capture.dto';
import { dateOnly, invalid } from './operational-capture.domain';
import { recordWhere } from './operational-capture-records.service';

const LIMIT = 25000;
type Row = { date: string; code: string; nameAr: string; nameEn: string; unit: string; count: number; abnormal: number;
  sum: Prisma.Decimal; minimum: Prisma.Decimal; maximum: Prisma.Decimal };
export type ReportKind = 'summary' | 'trends' | 'quality' | 'materials' | 'counters' | 'downtime';

@Injectable()
export class OperationalCaptureReports {
  constructor(private readonly db: PrismaService) {}

  async report(kind: ReportKind, query: RecordQueryDto, ctx: ActiveOperationalContext) {
    const to = query.productionDate ?? query.to ?? businessDate(new Date());
    const from = query.productionDate ?? query.from ?? adjacentBusinessDate(to, -29);
    const span = (+dateOnly(to) - +dateOnly(from)) / 86400000;
    if (span < 0 || span > 92) invalid('reportRange');
    const all = recordWhere({ ...query, from, to }, ctx);
    const official: Prisma.OperationalCaptureRevisionWhereInput = {
      AND: [all, query.status ? {} : { status: { in: ['APPROVED', 'LOCKED'] } }],
    };
    let data;
    switch (kind) {
      case 'summary': data = await this.counts(all, official); break;
      case 'trends': data = await this.trends(official); break;
      case 'quality': data = await this.quality(official); break;
      case 'materials': data = await this.materials(official); break;
      case 'counters': data = await this.counters(official); break;
      case 'downtime': data = await this.downtime(official); break;
    }
    return { from, to, status: query.status ?? 'OFFICIAL', data };
  }

  private bounded<T>(rows: T[]) {
    if (rows.length > LIMIT) invalid('reportLimit');
    return rows;
  }

  private async counts(all: Prisma.OperationalCaptureRevisionWhereInput, official: Prisma.OperationalCaptureRevisionWhereInput) {
    const [statuses, captured] = await Promise.all([
      this.db.operationalCaptureRevision.groupBy({ where: all, by: ['status'], _count: { _all: true } }),
      this.db.operationalCaptureRevision.findMany({
        where: official, take: LIMIT + 1,
        select: { productId: true, runId: true, versionId: true, values: { select: { fieldId: true } } },
      }),
    ]);
    this.bounded(captured);
    const versions = new Map<string, number>();
    const ids = [...new Set(captured.map(row => row.versionId))];
    let required = 0, present = 0;
    // Batch under SQL Server's parameter ceiling.
    for (let start = 0; start < ids.length; start += 500) {
      const rows = await this.db.operationalCaptureField.findMany({
        where: { versionId: { in: ids.slice(start, start + 500) }, version: { revisions: { some: official } },
          required: true, enabled: true, section: { enabled: true } },
        select: { id: true, versionId: true, condition: true, section: { select: { condition: true } } },
      });
      const byVersion = new Map<string, typeof rows>();
      for (const field of rows) {
        const list = byVersion.get(field.versionId) ?? [];
        list.push(field);
        byVersion.set(field.versionId, list);
      }
      for (const counter of captured) {
        const candidates = byVersion.get(counter.versionId);
        if (!candidates) continue;
        const selected = new Set(counter.values.map(value => value.fieldId));
        const conditions = new Set([counter.productId ? 'PRODUCT' : 'NO_PRODUCT', counter.runId ? 'RUN' : 'NO_RUN', null]);
        for (const field of candidates) {
          if (!conditions.has(field.condition) || !conditions.has(field.section.condition)) continue;
          required++;
          if (selected.has(field.id)) present++;
        }
        versions.set(counter.versionId, (versions.get(counter.versionId) ?? 0) + 1);
      }
    }
    return {
      statuses: statuses.map(row => ({ status: row.status, count: row._count._all })),
      total: statuses.reduce((sum, row) => sum + row._count._all, 0),
      pendingReview: statuses.find(row => row.status === 'SUBMITTED')?._count._all ?? 0,
      coverage: { required, present, records: captured.length },
    };
  }

  private async trends(revision: Prisma.OperationalCaptureRevisionWhereInput) {
    const rows = this.bounded(await this.db.operationalCaptureValue.findMany({
      where: { revision, OR: [{ numberValue: { not: null } }, { integerValue: { not: null } }] }, take: LIMIT + 1,
      select: {
        numberValue: true, integerValue: true, abnormal: true,
        revision: { select: { productionDate: true, machineId: true, contextSnapshot: true } },
        field: { select: { id: true, code: true, nameAr: true, nameEn: true, unitCode: true, versionId: true } },
      },
    }));
    const aggregates = new Map<string, Row & { versionId: string; machine: string }>();
    for (const row of rows) {
      const value = row.numberValue ?? new Prisma.Decimal(row.integerValue!.toString());
      const date = row.revision.productionDate.toISOString().slice(0, 10);
      const machine = JSON.parse(row.revision.contextSnapshot).machine?.code ?? '';
      const key = JSON.stringify([row.field.id, date, row.revision.machineId]);
      const existing = aggregates.get(key);
      if (existing) {
        existing.count++;
        existing.abnormal += Number(row.abnormal);
        existing.sum = existing.sum.plus(value);
        if (existing.minimum.gt(value)) existing.minimum = value;
        if (existing.maximum.lt(value)) existing.maximum = value;
      } else {
        aggregates.set(key, { date, code: row.field.code, nameAr: row.field.nameAr, nameEn: row.field.nameEn,
          unit: row.field.unitCode ?? '', versionId: row.field.versionId, machine, count: 1, abnormal: Number(row.abnormal),
          sum: value, minimum: value, maximum: value });
      }
    }
    return [...aggregates.values()].sort((left, right) => left.date.localeCompare(right.date) || left.code.localeCompare(right.code))
      .map(({ sum, ...row }) => ({ ...row, average: sum.div(row.count).toDecimalPlaces(8).toString() }));
  }

  private async quality(revision: Prisma.OperationalCaptureRevisionWhereInput) {
    const rows = this.bounded(await this.db.operationalCaptureValue.groupBy({
      by: ['fieldId', 'result', 'abnormal'], where: { revision, field: { isQuality: true } },
      orderBy: [{ fieldId: 'asc' }, { result: 'asc' }, { abnormal: 'asc' }], take: LIMIT + 1, _count: { _all: true },
    }));
    const labels = new Map<string, { code: string; nameAr: string; nameEn: string }>();
    const ids = [...new Set(rows.map(row => row.fieldId))];
    for (let start = 0; start < ids.length; start += 500) {
      const fields = await this.db.operationalCaptureField.findMany({
        where: { id: { in: ids.slice(start, start + 500) }, values: { some: { revision } } },
        select: { id: true, code: true, nameAr: true, nameEn: true },
      });
      for (const field of fields) labels.set(field.id, field);
    }
    return rows.map(row => ({ ...labels.get(row.fieldId), result: row.result, abnormal: row.abnormal, count: row._count._all }));
  }

  private async materials(revision: Prisma.OperationalCaptureRevisionWhereInput) {
    const rows = this.bounded(await this.db.operationalCaptureMaterial.groupBy({
      where: { revision }, by: ['productId', 'itemCode', 'itemName', 'unitCode', 'baseUnitCode'],
      orderBy: [{ itemCode: 'asc' }, { productId: 'asc' }, { itemName: 'asc' }, { unitCode: 'asc' }, { baseUnitCode: 'asc' }], take: LIMIT + 1,
      _sum: { quantity: true, baseQuantity: true }, _count: { _all: true },
    }));
    return rows.map(row => ({ itemCode: row.itemCode, itemName: row.itemName, unit: row.unitCode, baseUnit: row.baseUnitCode,
      quantity: row._sum.quantity, baseQuantity: row._sum.baseQuantity, count: row._count._all }));
  }

  private async counters(revision: Prisma.OperationalCaptureRevisionWhereInput) {
    const rows = this.bounded(await this.db.operationalCaptureReading.findMany({
      where: { revision }, take: LIMIT + 1,
      select: { difference: true, exception: true, outputEventId: true, counter: { select: { code: true, nameAr: true, nameEn: true, unitCode: true, kind: true } },
        revision: { select: { productionDate: true, contextSnapshot: true } } },
    }));
    return rows.map(row => ({ ...row.counter, difference: row.difference, exception: row.exception,
      date: row.revision.productionDate, machine: JSON.parse(row.revision.contextSnapshot).machine?.code ?? null, linked: Boolean(row.outputEventId) }));
  }

  private async downtime(revision: Prisma.OperationalCaptureRevisionWhereInput) {
    const rows = this.bounded(await this.db.operationalCaptureDowntime.findMany({
      where: { revision }, take: LIMIT + 1,
      select: { reasonCode: true, reasonAr: true, reasonEn: true, reasonCategory: true, startedAt: true,
        endedAt: true, durationMinutes: true, segmentId: true, logId: true, revision: { select: { contextSnapshot: true } } },
    }));
    return rows.map(({ segmentId, logId, revision: source, ...row }) => ({
      ...row, machine: JSON.parse(source.contextSnapshot).machine?.code ?? null, linked: Boolean(segmentId || logId),
    }));
  }
}
