import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ActiveOperationalContext } from '../../../common/operational-context/operational-context.types';
import { businessDate, resolveMonitoringShift } from '../production-analytics/production-monitoring.util';
import { calculateCounter, hashRequest, instant, typedValue } from './operational-capture.domain';
import { CreateRecordDto, VersionDto } from './operational-capture.dto';
import { applicabilityKeys, selectVersion } from './operational-capture-templates.service';
import { recordWhere } from './operational-capture-records.service';

const type = (kind: string) => ({ kind, precision: 2, textLength: 12, hardMin: null, hardMax: null, normalMin: null, normalMax: null });
const options = [{ id: 'one', code: 'ONE', enabled: true }, { id: 'two', code: 'TWO', enabled: true }, { id: 'old', code: 'OLD', enabled: false }];
const ctx = { companyId: 'c', branchId: 'b', departmentId: 'd' } as ActiveOperationalContext;

describe('operational capture types', () => {
  it.each([
    ['BOOLEAN', false, 'booleanValue', false],
    ['INTEGER', '0', 'integerValue', 0n],
    ['TEXT', 'measurement', 'textValue', 'measurement'],
    ['TIME', '00:00:00', 'timeValue', '00:00:00'],
  ])('preserves a %s value exactly', (kind, input, column, expected) => {
    expect(typedValue(type(kind), input, options).columns).toHaveProperty(column, expected);
  });

  it('preserves decimals and separates normal from hard ranges', () => {
    const field = { ...type('DECIMAL'), hardMin: new Prisma.Decimal(-5), normalMin: new Prisma.Decimal(1) };
    expect(typedValue(field, '0.00', options).columns).toEqual({ numberValue: new Prisma.Decimal(0), abnormal: true });
    expect(() => typedValue(field, '-5.01', options)).toThrow(BadRequestException);
    expect(() => typedValue(field, '1.001', options)).toThrow(BadRequestException);
  });

  it('validates calendar days, offsets and clock times', () => {
    expect(typedValue(type('DATE'), '2024-02-29', []).columns.dateValue).toEqual(new Date('2024-02-29'));
    expect(typedValue(type('DATETIME'), '2026-11-26T01:30:00+03:00', []).columns.timestampValue).toEqual(new Date('2026-11-25T22:30:00Z'));
    for (const value of ['2026-02-31T01:30:00Z', '2026-11-26T25:30:00Z', '2026-11-26T01:30:00']) {
      expect(() => instant(value)).toThrow(BadRequestException);
    }
  });

  it('resolves only enabled options and rejects duplicate selections', () => {
    expect(typedValue(type('SELECT'), 'ONE', options).optionIds).toEqual(['one']);
    expect(typedValue(type('MULTI_SELECT'), ['TWO', 'ONE'], options).optionIds).toEqual(['two', 'one']);
    expect(() => typedValue(type('SELECT'), 'OLD', options)).toThrow(BadRequestException);
    expect(() => typedValue(type('MULTI_SELECT'), ['ONE', 'ONE'], options)).toThrow(BadRequestException);
  });

  it('retains unknown fields at DTO validation to reject mass assignment', async () => {
    const dto = plainToInstance(CreateRecordDto, {
      requestId: 'fixture-request-01', versionId: 'version', context: { categoryId: 'category', companyId: 'other' },
      values: [{ code: 'FLAG', value: false, abnormal: true }], status: 'APPROVED', recordedById: 'other',
    });
    const result = await validate(dto, { whitelist: true, forbidNonWhitelisted: true });
    expect(result.map(error => error.property)).toEqual(expect.arrayContaining(['status', 'recordedById', 'context', 'values']));
    expect(JSON.stringify(result)).toContain('abnormal');
  });

  it('rejects unauthorized nested template lifecycle fields', async () => {
    const dto = plainToInstance(VersionDto, { nameAr: 'اسم', nameEn: 'Name', categoryId: 'cat', effectiveFrom: '2026-11-26',
      sections: [{ code: 'MEASUREMENTS', nameAr: 'القراءات', nameEn: 'Measurements', fields: [
        { code: 'WEIGHT', nameAr: 'الوزن', nameEn: 'Weight', kind: 'DECIMAL', versionId: 'other' },
      ] }],
    });
    const errors = await validate(dto, { whitelist: true, forbidNonWhitelisted: true });
    expect(JSON.stringify(errors)).toContain('property versionId should not exist');
  });
});

describe('selection, counters and ownership', () => {
  it('prioritizes scoped templates and refuses an equal-priority tie', () => {
    const keys = applicabilityKeys({ categoryId: 'cat', machineId: 'm', lineId: 'l', machineCategoryId: 'type',
      departmentId: 'd', productionDate: new Date('2026-11-26') });
    expect(keys).toEqual(['MACHINE:m', 'LINE:l', 'TYPE:type', 'DEPARTMENT:d', 'GENERAL']);
    const candidates = [{ scopeKey: 'GENERAL', version: 2 }, { scopeKey: 'LINE:l', version: 1 }];
    expect(selectVersion(keys, candidates)).toEqual(candidates[1]);
    expect(() => selectVersion(keys, [...candidates, { ...candidates[1], version: 2 }])).toThrow(ConflictException);
  });

  it('derives the production date from the start of a shift crossing midnight', () => {
    const { currentShift, ambiguous } = resolveMonitoringShift([], [{
      id: 'night', code: 'NIGHT', name: 'Night', startTime: '22:00', endTime: '06:00',
    }], new Date('2026-11-26T01:45:00Z'));
    expect(ambiguous).toBe(false);
    expect(businessDate(currentShift!.from)).toBe('2026-11-25');
    expect(currentShift?.to.toISOString()).toBe('2026-11-26T06:00:00.000Z');
  });

  it('preserves decreasing readings and only calculates an explicitly configured rollover', () => {
    const def = { mode: 'CUMULATIVE', precision: 0, allowReset: true, rolloverAt: new Prisma.Decimal(100) };
    const row = { code: 'METER', opening: '95', closing: '2' };
    expect(calculateCounter(def, row)).toMatchObject({ difference: null, exception: 'DECREASE' });
    expect(calculateCounter(def, { ...row, exception: 'RESET', exceptionReason: 'Meter replaced' }).difference).toBeNull();
    expect(calculateCounter(def, { ...row, exception: 'ROLLOVER', exceptionReason: 'Meter limit' }).difference?.toString()).toBe('7');
    expect(() => calculateCounter(def, { ...row, exception: 'ROLLOVER' })).toThrow(BadRequestException);
  });

  it('keeps zero interval values and rejects mixed modes', () => {
    const def = { mode: 'INTERVAL', precision: 2, allowReset: false, rolloverAt: null };
    expect(calculateCounter(def, { code: 'METER', closing: '0' }).difference?.toString()).toBe('0');
    expect(() => calculateCounter(def, { code: 'METER', opening: '0', closing: '2' })).toThrow(BadRequestException);
  });

  it('holds report and export filters inside the active scope and selects a single current revision', () => {
    expect(recordWhere({ status: 'APPROVED', search: 'OPC-' }, ctx)).toMatchObject({
      companyId: 'c', branchId: 'b', departmentId: 'd', isCurrent: true,
      status: 'APPROVED', record: { companyId: 'c', branchId: 'b', recordNumber: { contains: 'OPC-' } },
    });
    expect(() => recordWhere({ branchId: 'other' }, ctx)).toThrow(ForbiddenException);
    expect(() => recordWhere({ departmentId: 'other' }, ctx)).toThrow(ForbiddenException);
  });

  it('hashes retries independently of JSON object key order', () => {
    expect(hashRequest({ x: false, y: 0 })).toBe(hashRequest({ y: 0, x: false }));
    expect(hashRequest({ x: false, y: 0 })).not.toBe(hashRequest({ y: 1, x: false }));
  });
});
