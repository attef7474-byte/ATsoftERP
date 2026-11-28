import { HttpException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import * as ExcelJS from 'exceljs';
import { createHash, randomUUID } from 'node:crypto';
import { ExcelUpload } from '../../../common/excel/excel-parser';
import { EXCEL_LIMITS } from '../../../common/excel/excel.types';
import { assertSafeXlsxZip } from '../../../common/excel/excel-zip';
import { ActiveOperationalContext } from '../../../common/operational-context/operational-context.types';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { AuditService } from '../../../common/audit/audit.service';
import { OperationalCaptureContext, ReferenceKind } from './operational-capture-context.service';
import { CreateRecordDto, RecordQueryDto, ResolveContextDto } from './operational-capture.dto';
import { conflict, hashRequest, invalid, scope, serial } from './operational-capture.domain';
import { detail, detailInclude, OperationalCaptureRecords, recordWhere } from './operational-capture-records.service';
import { OperationalCaptureTemplates } from './operational-capture-templates.service';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

const MAX_RECORDS = 100;
const MAX_COLUMNS = 254;
const MAX_EXPORT = 1000;
const SESSION_MS = 15 * 60 * 1000;
const REGISTRATION = ['Key', 'TemplateCode', 'Version', 'CategoryCode', 'MachineCode', 'LineCode', 'DepartmentCode', 'ProductCode',
  'RunNumber', 'ShiftCode', 'OperatorCode', 'ObservedAt', 'Batch', 'Notes'];
const CHILD = {
  Materials: ['Key', 'ItemCode', 'UnitCode', 'Quantity', 'Quality', 'Lot', 'Batch', 'Notes'],
  Downtime: ['Key', 'StartedAt', 'EndedAt', 'ReasonCode', 'Notes'],
  Counters: ['Key', 'CounterCode', 'Opening', 'Closing', 'OpenedAt', 'ClosedAt', 'Exception', 'ExceptionReason'],
  Quality: ['Key', 'FieldCode', 'Value', 'Result', 'ObservedAt', 'ExceptionReason'],
} as const;

function dynamicColumns(fields: Array<{ code: string; exceptionRequired: boolean }>) {
  return fields.flatMap(field => ['F_' + field.code, ...(field.exceptionRequired ? ['X_' + field.code] : [])]);
}

type SheetRow = { row: number; cells: Record<string, string | number | boolean> };
type Issue = { sheet: string; row: number; field: string; reason: string; expected?: string; value?: string };
type Session = { signature: string; fingerprint: string; expiresAt: number; rows: CreateRecordDto[]; result?: { records: string[] } };
type Actor = { id: string; mayAttribute?: boolean };

function sheet(book: ExcelJS.Workbook, name: string, columns: readonly string[]) {
  const result = book.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
  result.addRow([...columns]);
  result.getRow(1).font = { bold: true };
  columns.forEach((column, index) => { result.getColumn(index + 1).width = Math.max(16, Math.min(36, column.length + 4)); });
  return result;
}
async function buffer(book: ExcelJS.Workbook) { return Buffer.from(await book.xlsx.writeBuffer()); }

function parseRows(ws: ExcelJS.Worksheet, columns: readonly string[], errors: Issue[]): SheetRow[] {
  if (ws.rowCount > EXCEL_LIMITS.importRows + 1 || ws.columnCount > MAX_COLUMNS) invalid('excelLimit');
  const headers = Array.from({ length: ws.columnCount }, (_, index) => ws.getRow(1).getCell(index + 1).value);
  if (headers.length !== columns.length || headers.some((header, index) => header !== columns[index])) {
    errors.push({ sheet: ws.name, row: 1, field: '*', reason: 'operationalCapture.excelHeader', expected: columns.join(', ') });
    return [];
  }
  const rows: SheetRow[] = [];
  ws.eachRow((row, index) => {
    if (index === 1 || !row.hasValues) return;
    const values: SheetRow['cells'] = {};
    for (let at = 1; at <= headers.length; at++) {
      const field = columns[at - 1];
      const value = row.getCell(at).value;
      if (value == null || value === '') continue;
      if (value instanceof Date && Number.isFinite(value.getTime())) values[field] = value.toISOString();
      else if (typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) values[field] = value;
      else errors.push({ sheet: ws.name, row: index, field, reason: 'operationalCapture.excelCell', expected: field });
    }
    rows.push({ row: index, cells: values });
  });
  return rows;
}

function workbookValue(kind: string, value: unknown) {
  if (kind === 'MULTI_SELECT' && typeof value === 'string') return value.split('|').map(part => part.trim());
  if (kind === 'BOOLEAN' && typeof value === 'string' && /^(true|false)$/i.test(value)) return value.toLowerCase() === 'true';
  if (kind === 'DATE' && typeof value === 'string' && value.endsWith('T00:00:00.000Z')) return value.slice(0, 10);
  return value;
}

@Injectable()
export class OperationalCaptureExcel {
  private readonly sessions = new Map<string, Session>();

  constructor(private readonly db: PrismaService, private readonly templates: OperationalCaptureTemplates,
    private readonly records: OperationalCaptureRecords, private readonly references: OperationalCaptureContext,
    private readonly audit: AuditService) {}

  async template(versionId: string, locale: string, ctx: ActiveOperationalContext) {
    const version = await this.templates.one(versionId, ctx);
    const fields = version.sections.filter(section => section.enabled).flatMap(section => section.fields.filter(field => field.enabled && !field.isQuality));
    if (dynamicColumns(fields).length + REGISTRATION.length > MAX_COLUMNS) invalid('excelLimit');
    const book = new ExcelJS.Workbook();
    const main = sheet(book, 'Records', [...REGISTRATION, ...dynamicColumns(fields)]);
    const named = (row: { nameAr: string; nameEn: string }) => locale === 'ar' ? row.nameAr : row.nameEn;
    main.getCell('B1').note = version.template.code;
    main.getCell('C1').note = String(version.version);
    main.getCell('D1').note = version.category.code;
    main.getCell('L1').note = 'ISO 8601 (UTC / explicit offset)';
    for (const [name, headers] of Object.entries(CHILD)) sheet(book, name, headers);
    const guide = sheet(book, 'Fields', ['FieldCode', 'Label', 'Type', 'Unit', 'Required', 'Minimum', 'Maximum', 'NormalMinimum', 'NormalMaximum', 'Options', 'Quality', 'ExceptionReasonRequired']);
    for (const section of version.sections.filter(section => section.enabled)) {
      for (const field of section.fields.filter(field => field.enabled)) {
        guide.addRow([field.code, named(field), field.kind, field.unitCode, field.required, field.hardMin?.toString(),
          field.hardMax?.toString(), field.normalMin?.toString(), field.normalMax?.toString(),
          field.options.filter(option => option.enabled).map(option => option.code + ' — ' + named(option)).join(' | '), field.isQuality, field.exceptionRequired]);
      }
    }
    const counters = sheet(book, 'CounterDefinitions', ['CounterCode', 'Label', 'Kind', 'Mode', 'Unit', 'Precision', 'AllowReset', 'RolloverAt', 'Ceiling']);
    for (const counter of version.counters) counters.addRow([counter.code, named(counter), counter.kind, counter.mode, counter.unitCode,
      counter.precision, counter.allowReset, counter.rolloverAt?.toString(), counter.ceilingCode]);
    return buffer(book);
  }

  async export(query: RecordQueryDto, ctx: ActiveOperationalContext, recordId?: string) {
    const where = recordWhere(query, ctx);
    const rows = await this.db.operationalCaptureRevision.findMany({
      where: { ...where, ...(recordId ? { recordId } : {}) }, include: detailInclude, take: MAX_EXPORT + 1,
      orderBy: [{ productionDate: 'desc' }, { observedAt: 'desc' }, { id: 'desc' }],
    });
    if (rows.length > MAX_EXPORT) invalid('excelLimit');
    if (recordId && !rows.length) await this.records.one(recordId, ctx);
    const book = new ExcelJS.Workbook();
    const main = sheet(book, 'Records', ['RecordNumber', 'Revision', 'Status', 'ProductionDate', 'ObservedAt', 'TemplateCode', 'Version',
      'Company', 'Branch', 'Department', 'Category', 'Machine', 'Line', 'Product', 'RunNumber', 'Shift', 'Operator', 'Recorder', 'Batch', 'Notes']);
    const values = sheet(book, 'Values', ['RecordNumber', 'Revision', 'FieldCode', 'Type', 'Value', 'Unit', 'Abnormal', 'ExceptionReason']);
    const material = sheet(book, 'Materials', ['RecordNumber', 'Revision', 'ItemCode', 'ItemName', 'Quantity', 'Unit', 'BaseQuantity', 'BaseUnit', 'Quality', 'Lot', 'Batch', 'IssueNumber', 'Notes']);
    const downtime = sheet(book, 'Downtime', ['RecordNumber', 'Revision', 'StartedAt', 'EndedAt', 'DurationMinutes', 'ReasonCode', 'CanonicalLink', 'MaintenanceRequest', 'Notes']);
    const counters = sheet(book, 'Counters', ['RecordNumber', 'Revision', 'CounterCode', 'Opening', 'Closing', 'Difference', 'Unit', 'Exception', 'ExceptionReason', 'Linked']);
    const quality = sheet(book, 'Quality', ['RecordNumber', 'Revision', 'FieldCode', 'Value', 'Unit', 'ObservedAt', 'Result', 'ExceptionReason', 'InspectionNumber']);
    for (const source of rows) {
      const row = detail(source);
      const key = [row.record.recordNumber, row.revision];
      const context = row.context;
      main.addRow([...key, row.status, row.productionDate.toISOString().slice(0, 10), row.observedAt.toISOString(), row.version.template.code,
        row.version.version, context.company.code, context.branch.code, context.department?.code, context.category.code, context.machine?.code,
        context.line?.code, context.product?.code, context.run?.code, context.shift?.code, context.operator?.code, context.recorder.name, row.batch, row.notes]);
      // ExcelJS writes primitive strings as string cells. No formula or hyperlink objects are emitted.
      for (const value of row.values) {
        const scalar = Array.isArray(value.value) ? value.value.join('|') : value.value;
        values.addRow([...key, value.code, value.field.kind, scalar, value.field.unitCode, value.abnormal, value.exceptionReason]);
        if (value.field.isQuality) quality.addRow([...key, value.code, scalar, value.field.unitCode, value.observedAt?.toISOString(),
          value.result, value.exceptionReason, value.inspection?.inspectionNumber]);
      }
      for (const value of row.materials) material.addRow([...key, value.itemCode, value.itemName, value.quantity.toString(),
        value.unitCode, value.baseQuantity?.toString(), value.baseUnitCode, value.quality, value.lot, value.batch,
        value.issueLine?.document?.documentNumber ?? value.generalIssueLine?.issue?.issueNumber, value.notes]);
      for (const value of row.downtime) downtime.addRow([...key, value.startedAt.toISOString(), value.endedAt?.toISOString(),
        value.durationMinutes?.toString(), value.reasonCode, Boolean(value.logId || value.segmentId), value.request?.requestNumber, value.notes]);
      for (const value of row.readings) counters.addRow([...key, value.counter.code, value.opening?.toString(), value.closing.toString(),
        value.difference?.toString(), value.counter.unitCode, value.exception, value.exceptionReason, Boolean(value.outputEventId)]);
    }
    return buffer(book);
  }

  async preview(file: ExcelUpload, versionId: string, actor: Actor, ctx: ActiveOperationalContext) {
    scope(ctx, true);
    if (!file || !/\.xlsx$/i.test(file.originalname) || file.size !== file.buffer.length || file.size > EXCEL_LIMITS.fileBytes ||
        !['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/octet-stream', 'application/zip'].includes(file.mimetype)) invalid('excelFile');
    assertSafeXlsxZip(file.buffer, MAX_COLUMNS);
    const version = await this.templates.one(versionId, ctx);
    const fields = version.sections.filter(section => section.enabled).flatMap(section => section.fields.filter(field => field.enabled));
    const fieldMap = new Map(fields.map(field => [field.code, field]));
    const dynamic = fields.filter(field => !field.isQuality);
    const book = new ExcelJS.Workbook();
    try { await book.xlsx.load(file.buffer as unknown as Parameters<ExcelJS.Workbook['xlsx']['load']>[0]); } catch { invalid('excelFile'); }
    const allowed = new Set(['Records', 'Fields', 'CounterDefinitions', ...Object.keys(CHILD)]);
    if (book.worksheets.some(ws => !allowed.has(ws.name))) invalid('excelHeader');
    const errors: Issue[] = [];
    const records = book.getWorksheet('Records') ?? invalid('excelHeader');
    const main = parseRows(records, [...REGISTRATION, ...dynamicColumns(dynamic)], errors);
    if (main.length > MAX_RECORDS) invalid('excelLimit');
    const keys = new Map<string, { row: SheetRow; children: Record<string, SheetRow[]> }>();
    for (const row of main) {
      const key = String(row.cells.Key ?? '').trim().toUpperCase();
      if (!/^[A-Z0-9_.:-]{1,80}$/.test(key) || keys.has(key)) errors.push({ sheet: 'Records', row: row.row, field: 'Key',
        reason: 'operationalCapture.excelKey', value: key.slice(0, 80) });
      else keys.set(key, { row, children: {} });
    }
    for (const [name, headers] of Object.entries(CHILD)) {
      const ws = book.getWorksheet(name) ?? invalid('excelHeader');
      for (const child of parseRows(ws, headers, errors)) {
        const key = String(child.cells.Key ?? '').trim().toUpperCase();
        const parent = keys.get(key);
        if (!parent) errors.push({ sheet: name, row: child.row, field: 'Key', reason: 'operationalCapture.excelKey', value: key.slice(0, 80) });
        else (parent.children[name] ??= []).push(child);
      }
    }
    if (!main.length && !errors.length) invalid('excelEmpty');
    const prepared: CreateRecordDto[] = [];
    const references = new Map<string, string | null>();
    for (const [key, { row, children }] of keys) {
      let sheetName = 'Records', rowNumber = row.row, column = '*';
      const lookup = async (kind: ReferenceKind, cells: SheetRow['cells'], field: string) => {
        column = field;
        const code = String(cells[field] ?? '').trim();
        if (!code) return undefined;
        const lookupKey = JSON.stringify([kind, code]);
        if (!references.has(lookupKey)) {
          const candidates = (await this.references.references(kind, code, 1, ctx)).filter(item => item.code.toUpperCase() === code.toUpperCase());
          references.set(lookupKey, candidates.length === 1 ? candidates[0].id : null);
        }
        return references.get(lookupKey) ?? invalid('excelReference', { value: code.slice(0, 80) });
      };
      const asText = (cells: SheetRow['cells'], name: string) => cells[name] === undefined ? undefined : String(cells[name]);
      try {
        const cells = row.cells;
        if (cells.TemplateCode !== version.template.code || Number(cells.Version) !== version.version || cells.CategoryCode !== version.category.code) invalid('templateChanged');
        const context: ResolveContextDto = {
          categoryId: version.categoryId, machineId: await lookup('machines', cells, 'MachineCode'),
          lineId: await lookup('lines', cells, 'LineCode'), departmentId: await lookup('departments', cells, 'DepartmentCode'),
          productId: await lookup('products', cells, 'ProductCode'), runId: await lookup('runs', cells, 'RunNumber'),
          shiftId: await lookup('shifts', cells, 'ShiftCode'), operatorId: await lookup('people', cells, 'OperatorCode'), observedAt: asText(cells, 'ObservedAt'),
        };
        column = 'ObservedAt';
        if (!context.observedAt) invalid('timestamp');
        const input: CreateRecordDto = {
          context, versionId, requestId: 'XLSX:' + hashRequest([version.template.code, key]),
          batch: asText(cells, 'Batch'), notes: asText(cells, 'Notes'),
          values: dynamic.flatMap(field => cells['F_' + field.code] === undefined ? [] :
            [{ code: field.code, value: workbookValue(field.kind, cells['F_' + field.code]), exceptionReason: asText(cells, 'X_' + field.code) }]),
          materials: [], downtime: [], readings: [],
        };
        for (const child of children.Materials ?? []) {
          sheetName = 'Materials'; rowNumber = child.row; const data = child.cells;
          input.materials!.push({
            productId: await lookup('items', data, 'ItemCode') ?? invalid('excelReference'),
            unitId: await lookup('units', data, 'UnitCode') ?? invalid('excelReference'), quantity: String(data.Quantity ?? ''),
            quality: asText(data, 'Quality'), lot: asText(data, 'Lot'), batch: asText(data, 'Batch'), notes: asText(data, 'Notes'),
          });
        }
        for (const child of children.Downtime ?? []) {
          sheetName = 'Downtime'; rowNumber = child.row; const data = child.cells;
          input.downtime!.push({ startedAt: String(data.StartedAt ?? ''), endedAt: asText(data, 'EndedAt'),
            reasonId: await lookup('reasons', data, 'ReasonCode') ?? invalid('excelReference'), notes: asText(data, 'Notes') });
        }
        for (const child of children.Counters ?? []) {
          sheetName = 'Counters'; rowNumber = child.row; const data = child.cells;
          input.readings!.push({ code: String(data.CounterCode ?? ''), opening: asText(data, 'Opening'), closing: String(data.Closing ?? ''),
            openedAt: asText(data, 'OpenedAt'), closedAt: asText(data, 'ClosedAt'), exception: asText(data, 'Exception'), exceptionReason: asText(data, 'ExceptionReason') });
        }
        for (const child of children.Quality ?? []) {
          sheetName = 'Quality'; rowNumber = child.row; const data = child.cells;
          const code = String(data.FieldCode ?? '');
          const field = fieldMap.get(code);
          if (!field?.isQuality) invalid('qualityField', { field: code });
          input.values.push({ code, value: workbookValue(field.kind, data.Value), result: asText(data, 'Result'),
            observedAt: asText(data, 'ObservedAt'), exceptionReason: asText(data, 'ExceptionReason') });
        }
        const dto = plainToInstance(CreateRecordDto, input);
        const dtoErrors = await validate(dto, { whitelist: true, forbidNonWhitelisted: true, forbidUnknownValues: true });
        sheetName = 'Records'; rowNumber = row.row; column = '*';
        if (dtoErrors.length) invalid('excelCell', { field: dtoErrors[0].property });
        await this.records.prepareCreate(this.db, dto, actor, ctx, true);
        const existing = await this.db.operationalCaptureRecord.findFirst({ where: { ...scope(ctx), requestId: dto.requestId },
          select: { requestHash: true, revisions: { where: { revision: 1, ...scope(ctx) }, select: { recordedById: true } } } });
        if (existing && (existing.requestHash !== hashRequest(dto) || existing.revisions[0]?.recordedById !== actor.id)) conflict('requestReuse');
        prepared.push(dto);
      } catch (error) {
        if (!(error instanceof HttpException) || error.getStatus() >= 500) throw error;
        const response = error.getResponse() as { messageKey?: string; field?: string; fields?: string[]; value?: string };
        errors.push({ sheet: sheetName, row: rowNumber, field: response.field ?? response.fields?.join(', ') ?? column, reason: response.messageKey ?? 'operationalCapture.invalid',
          value: response.value, expected: column });
      }
    }
    if (errors.length) return { errors, count: prepared.length, token: null };
    const now = Date.now();
    for (const [token, entry] of this.sessions) if (entry.expiresAt <= now) this.sessions.delete(token);
    if (this.sessions.size >= 32) conflict('excelBusy');
    const token = randomUUID();
    this.sessions.set(token, { signature: this.signature(actor, ctx), fingerprint: createHash('sha256').update(file.buffer).digest('hex'),
      expiresAt: now + SESSION_MS, rows: prepared });
    return { token, count: prepared.length, errors: [], keys: [...keys.keys()] };
  }

  async confirm(token: string, actor: Actor, ctx: ActiveOperationalContext) {
    const session = this.session(token, actor, ctx);
    if (session.result) return session.result;
    const result = await serial(this.db, async tx => {
      const records: string[] = [];
      for (const row of session.rows) records.push((await this.records.createIn(tx, row, actor, ctx, undefined, true)).record.recordNumber);
      const auditId = hashRequest([session.signature, session.fingerprint]);
      if (!await tx.auditLog.findFirst({ where: { entity: 'OperationalCaptureImport', entityId: auditId, userId: actor.id } })) {
        await this.audit.logWithClientBusiness(tx, { ...scope(ctx, true), userId: actor.id, action: 'IMPORT_CONFIRM',
          entity: 'OperationalCaptureImport', entityId: auditId, metadata: { records, count: records.length } });
      }
      return { records };
    });
    session.result = result;
    return result;
  }

  result(token: string, actor: Actor, ctx: ActiveOperationalContext) {
    return this.session(token, actor, ctx).result ?? conflict('excelPending');
  }

  private session(token: string, actor: Actor, ctx: ActiveOperationalContext) {
    const entry = this.sessions.get(token);
    if (!entry || entry.expiresAt <= Date.now() || entry.signature !== this.signature(actor, ctx)) conflict('excelExpired');
    return entry;
  }

  private signature(actor: Actor, ctx: ActiveOperationalContext) {
    const { companyId, branchId } = scope(ctx, true);
    return hashRequest([companyId, branchId, ctx.administrationId, ctx.departmentId, actor.id]);
  }
}
