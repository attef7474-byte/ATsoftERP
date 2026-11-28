import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { parseDateOnlyStart } from '../../../common/helpers/date-range.util';
import { ActiveOperationalContext } from '../../../common/operational-context/operational-context.types';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { CounterReadingDto, ReadingDto } from './operational-capture.dto';

export function invalid(key = 'invalid', details?: Record<string, unknown>): never {
  throw new BadRequestException({ messageKey: 'operationalCapture.' + key, ...details });
}
export function conflict(key = 'stale', details?: Record<string, unknown>): never {
  throw new ConflictException({ messageKey: 'operationalCapture.' + key, ...details });
}
export function missing(key = 'notFound'): never {
  throw new NotFoundException({ messageKey: 'operationalCapture.' + key });
}
export function forbidden(): never {
  throw new ForbiddenException({ messageKey: 'auth.insufficientPermissions' });
}
export function scope(ctx: ActiveOperationalContext, write = false) {
  if (!ctx?.companyId || !ctx.branchId || (write && ctx.isArchived)) forbidden();
  return { companyId: ctx.companyId, branchId: ctx.branchId };
}

export async function serial<T>(db: PrismaService, operation: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await db.$transaction(operation, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 30000, maxWait: 5000 });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError) {
        if (attempt < 2 && ['P2034', 'P2002'].includes(error.code)) continue;
        if (['P2002', 'P2034', 'P2025'].includes(error.code)) conflict();
      }
      throw error;
    }
  }
}

export function dateOnly(text: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) invalid('date');
  const value = parseDateOnlyStart(text);
  if (!Number.isFinite(value.getTime())) invalid('date');
  return value;
}
export function instant(text: string) {
  if (!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(text)) invalid('timestamp');
  dateOnly(text.slice(0, 10));
  const value = new Date(text);
  if (!Number.isFinite(value.getTime())) invalid('timestamp');
  return value;
}
export function textValue(text: string | null | undefined) {
  return text?.trim() || null;
}
export function distinct(codes: string[], key = 'duplicateCode') {
  if (codes.length !== new Set(codes).size) invalid(key);
}
export function hashRequest(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value, (_key, item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return item;
    return Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]]));
  })).digest('hex');
}
export function decimal(input: unknown, precision = 8) {
  if (typeof input !== 'string' && typeof input !== 'number') invalid('valueType');
  if (typeof input === 'number' && !Number.isSafeInteger(input) && !Number.isFinite(input)) invalid('valueType');
  const value = String(input);
  if (!/^-?\d{1,16}(?:\.\d{1,8})?$/.test(value) || (value.split('.')[1]?.length ?? 0) > precision) invalid('precision');
  if (typeof input === 'number' && Number.isInteger(input) && !Number.isSafeInteger(input)) invalid('precision');
  return new Prisma.Decimal(value);
}

export const versionInclude = {
  template: { select: { id: true, code: true, companyId: true, branchId: true } },
  category: { select: { id: true, code: true, name: true } },
  sections: { orderBy: [{ displayOrder: 'asc' }, { code: 'asc' }], include: {
    fields: { orderBy: [{ displayOrder: 'asc' }, { code: 'asc' }], include: {
      options: { orderBy: [{ displayOrder: 'asc' }, { code: 'asc' }] },
    } },
  } },
  counters: { orderBy: [{ displayOrder: 'asc' }, { code: 'asc' }] },
} satisfies Prisma.OperationalCaptureVersionInclude;

export type Version = Prisma.OperationalCaptureVersionGetPayload<{ include: typeof versionInclude }>;
type Field = Version['sections'][number]['fields'][number];

export function applicable(condition: string | null, context: { productId?: string | null; runId?: string | null }) {
  switch (condition) {
    case 'PRODUCT': return Boolean(context.productId);
    case 'NO_PRODUCT': return !context.productId;
    case 'RUN': return Boolean(context.runId);
    case 'NO_RUN': return !context.runId;
    default: return true;
  }
}
export function activeFields(version: Version, context: { productId?: string | null; runId?: string | null }) {
  return version.sections.filter(section => section.enabled && applicable(section.condition, context))
    .flatMap(section => section.fields.filter(field => field.enabled && applicable(field.condition, context)));
}

type Bounds = Pick<Field, 'kind' | 'precision' | 'textLength' | 'hardMin' | 'hardMax' | 'normalMin' | 'normalMax'>;
type ValueColumns = Pick<Prisma.OperationalCaptureValueUncheckedCreateWithoutRevisionInput,
  'numberValue' | 'integerValue' | 'booleanValue' | 'textValue' | 'dateValue' | 'timeValue' | 'timestampValue' | 'abnormal'>;

export function typedValue(field: Bounds, input: unknown, options: Array<{ id: string; code: string; enabled: boolean }>) {
  const columns: ValueColumns = {};
  const optionIds: string[] = [];
  if (field.kind === 'DECIMAL' || field.kind === 'INTEGER') {
    if (field.kind === 'INTEGER' && !/^-?\d{1,16}$/.test(String(input))) invalid('valueType');
    const value = decimal(input, field.kind === 'INTEGER' ? 0 : field.precision);
    if (field.hardMin?.gt(value) || field.hardMax?.lt(value)) invalid('hardRange');
    columns.abnormal = Boolean(field.normalMin?.gt(value) || field.normalMax?.lt(value));
    if (field.kind === 'INTEGER') columns.integerValue = BigInt(value.toFixed(0));
    else columns.numberValue = value;
  } else if (field.kind === 'BOOLEAN') {
    if (typeof input !== 'boolean') invalid('valueType');
    columns.booleanValue = input;
  } else if (field.kind === 'SELECT' || field.kind === 'MULTI_SELECT') {
    const list: unknown[] = field.kind === 'SELECT' ? [input] : Array.isArray(input) ? input : invalid('valueType');
    if (!list.length || list.length > 50 || list.some(value => typeof value !== 'string')) invalid('valueType');
    distinct(list as string[]);
    const enabledOptions = new Map(options.filter(option => option.enabled).map(option => [option.code, option.id]));
    for (const code of list as string[]) {
      const id = enabledOptions.get(code);
      if (!id) invalid('option');
      optionIds.push(id);
    }
  } else {
    if (typeof input !== 'string') invalid('valueType');
    if (field.kind === 'TEXT') {
      if (!textValue(input) || input.length > field.textLength) invalid('valueType');
      columns.textValue = input;
    } else if (field.kind === 'DATE') columns.dateValue = dateOnly(input);
    else if (field.kind === 'DATETIME') columns.timestampValue = instant(input);
    else if (field.kind === 'TIME') {
      if (!/^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(input)) invalid('valueType');
      columns.timeValue = input;
    } else invalid('valueType');
  }
  return { columns, optionIds };
}

export function encodeReading(field: Field, input: ReadingDto, submitting: boolean) {
  const { columns, optionIds } = typedValue(field, input.value, field.options);
  if (submitting && columns.abnormal && field.exceptionRequired && !textValue(input.exceptionReason)) invalid('exceptionRequired', { field: field.code });
  if (!field.isQuality && (input.result || input.observedAt || input.inspectionId)) invalid('qualityField', { field: field.code });
  const data: Prisma.OperationalCaptureValueUncheckedCreateWithoutRevisionInput = {
    ...columns, fieldId: field.id, exceptionReason: textValue(input.exceptionReason),
    observedAt: input.observedAt ? instant(input.observedAt) : null,
    result: input.result ?? null, inspectionId: input.inspectionId ?? null,
    selections: optionIds.length ? { createMany: { data: optionIds.map(optionId => ({ optionId })) } } : undefined,
  };
  return data;
}

export function calculateCounter(
  definition: { precision: number; mode: string; allowReset: boolean; rolloverAt: Prisma.Decimal | null },
  input: CounterReadingDto,
) {
  const opening = input.opening == null ? null : decimal(input.opening, definition.precision);
  const closing = decimal(input.closing, definition.precision);
  if (opening?.lt(0) || closing.lt(0)) invalid('counter');
  if (definition.mode === 'INTERVAL') {
    if (opening || input.exception) invalid('counter');
    return { opening, closing, difference: closing, exception: null };
  }
  if (opening === null) invalid('counter');
  if (definition.rolloverAt && (opening.gte(definition.rolloverAt) || closing.gte(definition.rolloverAt))) invalid('counter');
  if (closing.gte(opening)) {
    if (input.exception) invalid('counter');
    return { opening, closing, difference: closing.minus(opening), exception: null };
  }
  if (input.exception && !textValue(input.exceptionReason)) invalid('exceptionRequired');
  if (input.exception === 'RESET') {
    if (!definition.allowReset) invalid('counter');
    return { opening, closing, difference: null, exception: 'RESET' };
  }
  if (input.exception === 'ROLLOVER') {
    if (!definition.rolloverAt) invalid('counter');
    return { opening, closing, difference: definition.rolloverAt.minus(opening).plus(closing), exception: 'ROLLOVER' };
  }
  return { opening, closing, difference: null, exception: 'DECREASE' };
}
