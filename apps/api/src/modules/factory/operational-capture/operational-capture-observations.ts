import { Prisma } from '@prisma/client';
import { ActiveOperationalContext } from '../../../common/operational-context/operational-context.types';
import { activeFields, calculateCounter, decimal, distinct, encodeReading, instant, invalid, scope, textValue, Version } from './operational-capture.domain';
import { RecordContentDto } from './operational-capture.dto';

type Tx = Prisma.TransactionClient;
type Context = {
  machineId: string | null; lineId: string | null; productId: string | null;
  runId: string | null; departmentId: string | null; observedAt: Date;
};

function index<T extends { id: string }>(rows: T[]) { return new Map(rows.map(row => [row.id, row])); }
function ids<T>(rows: T[], key: keyof T): string[] {
  return [...new Set(rows.flatMap(row => typeof row[key] === 'string' && row[key] ? [row[key] as string] : []))];
}

export async function prepareObservations(tx: Tx, input: RecordContentDto, version: Version, context: Context, ctx: ActiveOperationalContext, submitting = false) {
  const own = scope(ctx, true);
  const issued = input.materials ?? [];
  const downtime = input.downtime ?? [];
  const counters = input.readings ?? [];
  const fields = activeFields(version, context);
  const fieldMap = new Map(fields.map(field => [field.code, field]));
  const counterMap = new Map(version.counters.map(counter => [counter.code, counter]));
  distinct(input.values.map(value => value.code));
  distinct(counters.map(counter => counter.code));
  const supplied = new Set(input.values.map(value => value.code));
  if (submitting) {
    const missing = fields.filter(field => field.required && !supplied.has(field.code)).map(field => field.code);
    if (missing.length) invalid('requiredFields', { fields: missing });
  }

  const queryIds = [
    ids(issued, 'productId'), ids(issued, 'unitId'), ids(issued, 'issueLineId'), ids(issued, 'generalIssueLineId'),
    ids(downtime, 'reasonId'), ids(downtime, 'logId'), ids(downtime, 'segmentId'), ids(downtime, 'maintenanceRequestId'),
    ids(counters, 'outputEventId'), ids(input.values, 'inspectionId'),
  ];
  const [products, units, materialLines, generalLines, reasons, logs, segments, requests, outputs, inspections] = await Promise.all([
    queryIds[0].length ? tx.product.findMany({ where: { id: { in: queryIds[0] }, status: 'ACTIVE', deletedAt: null },
      select: { id: true, code: true, name: true, unitId: true, unit: true, uoms: { where: { isActive: true }, include: { unit: true } } } }) : [],
    queryIds[1].length ? tx.unit.findMany({ where: { id: { in: queryIds[1] }, isActive: true } }) : [],
    queryIds[2].length ? tx.productionMaterialDocumentLine.findMany({ where: { id: { in: queryIds[2] }, ...own,
      document: {
        ...own, status: 'POSTED', documentType: 'ISSUE', productionRunId: context.runId ?? undefined,
        productionRun: { ...own, ...(context.departmentId ? { productionLine: { ...own, departmentId: context.departmentId } } : {}) },
      } },
      select: { id: true, productId: true, batchNumber: true, unit: true, machineId: true, productionLineId: true, departmentId: true } }) : [],
    queryIds[3].length ? tx.generalInventoryIssueLine.findMany({ where: { id: { in: queryIds[3] }, ...own,
      issue: { ...own, status: 'POSTED' } },
      select: { id: true, productId: true, batchNumber: true, unit: true, productUomId: true } }) : [],
    queryIds[4].length ? tx.operationalLossReason.findMany({ where: { id: { in: queryIds[4] }, ...own, deletedAt: null, status: 'ACTIVE' } }) : [],
    queryIds[5].length ? tx.downtimeLog.findMany({ where: { id: { in: queryIds[5] }, cancelledAt: null,
      AND: [
        { OR: [{ companyId: own.companyId }, { companyId: null }] },
        { OR: [{ branchId: own.branchId }, { branchId: null }] },
      ],
      machine: { ...own, ...(context.machineId ? { id: context.machineId } : {}), ...(context.lineId ? { productionLineId: context.lineId } : {}),
        ...(context.departmentId ? { departmentId: context.departmentId } : {}) },
    }, select: { id: true, machineId: true, productionRunId: true, requestId: true, startTime: true, endTime: true } }) : [],
    queryIds[6].length ? tx.downtimeSegment.findMany({ where: { id: { in: queryIds[6] }, ...own, status: { not: 'CANCELLED' } },
      select: { id: true, machineId: true, productionLineId: true, productionRunId: true, downtimeLogId: true, reasonId: true,
        maintenanceRequestId: true, startedAt: true, endedAt: true } }) : [],
    queryIds[7].length ? tx.maintenanceRequest.findMany({ where: { id: { in: queryIds[7] }, deletedAt: null, machine: {
      ...own, ...(context.machineId ? { id: context.machineId } : {}), ...(context.lineId ? { productionLineId: context.lineId } : {}),
      ...(context.departmentId ? { departmentId: context.departmentId } : {}) },
    }, select: { id: true, machineId: true } }) : [],
    queryIds[8].length && context.runId ? tx.productionOutputEvent.findMany({ where: { id: { in: queryIds[8] }, ...own,
      productionRunId: context.runId, measurementPoint: { ...own } },
      select: { id: true, unit: true, measurementPoint: { select: { machineId: true } } } }) : [],
    queryIds[9].length ? tx.productionInspection.findMany({ where: { id: { in: queryIds[9] }, ...own, deletedAt: null,
      ...(context.runId ? { productionRunId: context.runId } : {}),
      ...(context.machineId ? { machineId: context.machineId } : {}),
      ...(context.lineId ? { productionLineId: context.lineId } : {}),
      ...(context.productId ? { productId: context.productId } : {}),
      ...(context.departmentId ? { OR: [
        { machine: { ...own, departmentId: context.departmentId } }, { productionLine: { ...own, departmentId: context.departmentId } },
      ] } : {}),
    }, select: { id: true } }) : [],
  ]);
  const productById = index(products), unitById = index(units), materialById = index(materialLines), issueById = index(generalLines);
  const reasonById = index(reasons), logById = index(logs), segmentById = index(segments), requestById = index(requests);
  const outputById = index(outputs), inspectionById = index(inspections);
  const measurements = input.values.map(value => {
    try {
      const field = fieldMap.get(value.code) ?? invalid('unknownField', { field: value.code });
      if (value.inspectionId && !inspectionById.has(value.inspectionId)) invalid('reference', { field: value.code });
      const encoded = encodeReading(field, value, submitting);
      if (field.isQuality) {
        encoded.observedAt ??= context.observedAt;
        if (new Date(encoded.observedAt).getTime() > Date.now() + 60000) invalid('futureTime');
      }
      return encoded;
    } catch (error) {
      if (error && typeof error === 'object' && 'getResponse' in error && typeof error.getResponse === 'function') {
        const response = error.getResponse();
        if (response && typeof response === 'object' && typeof response.messageKey === 'string') {
          invalid(response.messageKey.replace('operationalCapture.', ''), { ...response, field: value.code });
        }
      }
      throw error;
    }
  });

  const materials = issued.map(row => {
    const product = productById.get(row.productId) ?? invalid('reference');
    const unit = unitById.get(row.unitId) ?? invalid('reference');
    const uom = product.uoms.find(candidate => candidate.unitId === unit.id);
    const base = product.uoms.find(candidate => candidate.isBase)?.unit;
    if (!uom && product.unitId !== unit.id && product.unit !== unit.code) invalid('materialUnit');
    const quantity = decimal(row.quantity);
    if (quantity.lte(0)) invalid('materialQuantity');
    if (row.issueLineId && row.generalIssueLineId) invalid('scope');
    const line = row.issueLineId ? materialById.get(row.issueLineId) : row.generalIssueLineId ? issueById.get(row.generalIssueLineId) : null;
    if ((row.issueLineId || row.generalIssueLineId) && (!line || line.productId !== row.productId ||
        (row.batch && line.batchNumber && row.batch !== line.batchNumber) ||
        (line.unit !== unit.code && (!('productUomId' in line) || line.productUomId !== uom?.id)))) invalid('reference');
    if (line && 'machineId' in line && (
      (line.machineId && line.machineId !== context.machineId) ||
      (line.productionLineId && line.productionLineId !== context.lineId) ||
      (line.departmentId && line.departmentId !== context.departmentId)
    )) invalid('reference');
    const baseQuantity = uom && base ? quantity.mul(uom.conversionToBase) : !uom || uom.isBase ? quantity : null;
    if (baseQuantity?.gte('1000000000000000000')) invalid('materialQuantity');
    return {
      productId: product.id, unitId: unit.id, itemCode: product.code, itemName: product.name, unitCode: unit.code,
      baseUnitCode: baseQuantity ? base?.code ?? unit.code : null, quantity, baseQuantity,
      quality: row.quality ?? null, lot: textValue(row.lot), batch: textValue(row.batch) ?? line?.batchNumber ?? null,
      issueLineId: row.issueLineId ?? null, generalIssueLineId: row.generalIssueLineId ?? null, notes: textValue(row.notes),
    };
  });

  const interruptions = downtime.map(row => {
    const reason = reasonById.get(row.reasonId) ?? invalid('reference');
    const startedAt = instant(row.startedAt);
    const endedAt = row.endedAt ? instant(row.endedAt) : null;
    if (endedAt && endedAt <= startedAt) invalid('timeOrder');
    if ((endedAt ?? startedAt).getTime() > Date.now() + 60000) invalid('futureTime');
    if (reason.effectiveFrom > startedAt || (reason.effectiveTo && reason.effectiveTo < startedAt)) invalid('reference');
    const segment = row.segmentId ? segmentById.get(row.segmentId) ?? invalid('reference') : null;
    if (segment && row.logId && row.logId !== segment.downtimeLogId) invalid('reference');
    const log = row.logId ? logById.get(row.logId) ?? invalid('reference') : null;
    const request = row.maintenanceRequestId ? requestById.get(row.maintenanceRequestId) ?? invalid('reference') : null;
    const machineId = row.machineId ?? context.machineId ?? segment?.machineId ?? log?.machineId ?? request?.machineId ?? null;
    if (machineId && machineId !== context.machineId) invalid('reference');
    if (
      (segment && ((segment.machineId && segment.machineId !== machineId) ||
        (segment.productionLineId && segment.productionLineId !== context.lineId) ||
        (segment.productionRunId && segment.productionRunId !== context.runId) ||
        (segment.reasonId && segment.reasonId !== row.reasonId))) ||
      (log && (log.machineId !== machineId || (log.productionRunId && log.productionRunId !== context.runId))) ||
      (request && (request.machineId !== machineId || (segment?.maintenanceRequestId && segment.maintenanceRequestId !== request.id) ||
        (log?.requestId && log.requestId !== request.id)))
    ) invalid('reference');
    const canonicalStart = segment?.startedAt ?? log?.startTime;
    const canonicalEnd = segment ? segment.endedAt : log?.endTime;
    if (canonicalStart && (startedAt < canonicalStart || (canonicalEnd && (!endedAt || endedAt > canonicalEnd)))) invalid('reference');
    const durationMinutes = endedAt ? new Prisma.Decimal(endedAt.getTime() - startedAt.getTime()).div(60000).toDecimalPlaces(4) : null;
    return {
      machineId, reasonId: reason.id, reasonCode: reason.code, reasonCategory: reason.lossCategory,
      reasonAr: reason.nameAr, reasonEn: reason.nameEn, startedAt, endedAt, durationMinutes,
      segmentId: segment?.id ?? null, logId: log?.id ?? null, maintenanceRequestId: request?.id ?? null, notes: textValue(row.notes),
    };
  });
  const byMachine = new Map<string | null, number>();
  for (const row of [...interruptions].sort((left, right) => +left.startedAt - +right.startedAt)) {
    if (+row.startedAt < (byMachine.get(row.machineId) ?? -Infinity)) invalid('downtimeOverlap');
    byMachine.set(row.machineId, row.endedAt ? +row.endedAt : Infinity);
  }

  const readings = counters.map(row => {
    const counter = counterMap.get(row.code) ?? invalid('unknownCounter');
    const openedAt = row.openedAt ? instant(row.openedAt) : null;
    const closedAt = row.closedAt ? instant(row.closedAt) : context.observedAt;
    if (openedAt && openedAt > closedAt) invalid('timeOrder');
    if (closedAt.getTime() > Date.now() + 60000) invalid('futureTime');
    const output = row.outputEventId ? outputById.get(row.outputEventId) ?? invalid('reference') : null;
    if (output && (counter.kind !== 'PRODUCTION' || (output.unit !== counter.unitCode && output.unit !== counter.unitLabel) ||
        (output.measurementPoint.machineId && output.measurementPoint.machineId !== context.machineId))) invalid('reference');
    const calculated = calculateCounter(counter, row);
    if (submitting && calculated.exception === 'DECREASE' && !textValue(row.exceptionReason)) invalid('exceptionRequired');
    return { ...calculated, counterId: counter.id, machineId: context.machineId, openedAt, closedAt,
      outputEventId: output?.id ?? null, exceptionReason: textValue(row.exceptionReason) };
  });
  const readingByCounter = new Map(readings.map(reading => [reading.counterId, reading]));
  for (const counter of version.counters) {
    const value = readingByCounter.get(counter.id)?.difference;
    if (!value || !counter.ceilingCode) continue;
    const ceiling = counterMap.get(counter.ceilingCode);
    const maximum = ceiling && readingByCounter.get(ceiling.id)?.difference;
    if (maximum && value.gt(maximum)) invalid('counterReconciliation', { field: counter.code });
  }

  return {
    batch: textValue(input.batch), notes: textValue(input.notes),
    values: { create: measurements }, materials: { createMany: { data: materials } },
    downtime: { createMany: { data: interruptions } }, readings: { createMany: { data: readings } },
  };
}
