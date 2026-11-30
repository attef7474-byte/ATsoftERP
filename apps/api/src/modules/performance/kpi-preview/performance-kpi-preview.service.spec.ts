import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PerformanceKpiPreviewService } from './performance-kpi-preview.service';
import { aggregateFactor, availabilityFactor, idealRatePerHour, oeeProduct, performanceFactor, qualityFactor } from '../../factory/production-analytics/oee-formula.util';
import { deriveRunTotals } from '../../factory/production-runs/production-runs.util';
import { truncatedEvidenceFingerprint } from '../daily/performance-daily.util';

describe('PerformanceKpiPreviewService', () => {
  const prisma: any = {
    $queryRawUnsafe: jest.fn(),
    performanceKpiDefinition: { findFirst: jest.fn() },
    performanceProfileKpiEligibility: { findFirst: jest.fn() },
    operationalPerson: { findFirst: jest.fn() },
    downtimeLog: { findMany: jest.fn() },
    maintenancePersonnel: { findFirst: jest.fn() },
    machineResponsibilityAssignment: { findMany: jest.fn() },
    productionRun: { findMany: jest.fn() },
    productionLossQuantityEvent: { findMany: jest.fn() },
  };
  const contextService: any = { resolve: jest.fn() };
  const ctx: any = { companyId: 'c1', branchId: 'b1' };
  let service: PerformanceKpiPreviewService;

  beforeEach(() => {
    jest.resetAllMocks();
    prisma.$queryRawUnsafe.mockResolvedValue([{ snapshotAt: new Date('2026-01-31T23:59:59.999Z') }]);
    service = new PerformanceKpiPreviewService(prisma, contextService);
  });

  const baseDto = { operationalPersonId: 'p1', kpiCode: 'MAINT_RESPONSE_TIME_AVG', dateFrom: '2026-01-01T00:00:00.000Z', dateTo: '2026-01-31T23:59:59.999Z' };

  function mockProfileAndKpi(kpiOverrides: any = {}, eligible = true) {
    contextService.resolve.mockResolvedValue({ employee: { id: 'p1', code: 'E1', name: 'Emp' }, performanceProfile: { id: 'prof1', code: 'MAINT_TECH' }, organization: {} });
    prisma.performanceKpiDefinition.findFirst.mockResolvedValue({ id: 'k1', code: baseDto.kpiCode, name: 'Response Time', nameAr: null, nameEn: null, domain: 'MAINTENANCE_EXECUTION', measurementUnit: 'MINUTES', direction: 'LOWER_IS_BETTER', aggregationType: 'AVERAGE', calculationMode: 'FORMULA', sourceContractKey: 'maintenance.response_time', calculationVersion: 1, status: 'ACTIVE', isActive: true, ...kpiOverrides });
    prisma.performanceProfileKpiEligibility.findFirst.mockResolvedValue(eligible ? { id: 'e1' } : null);
  }

  it('returns NOT_APPLICABLE when KPI not eligible for profile', async () => {
    mockProfileAndKpi({}, false);
    const res = await service.preview(baseDto as any, ctx);
    expect(res.status).toBe('NOT_APPLICABLE');
  });

  it('returns INSUFFICIENT_DATA when no attributed records exist', async () => {
    mockProfileAndKpi();
    prisma.operationalPerson.findFirst.mockResolvedValue({ userId: 'u1' });
    prisma.downtimeLog.findMany.mockResolvedValue([]);
    const res = await service.preview(baseDto as any, ctx);
    expect(res.status).toBe('INSUFFICIENT_DATA');
  });

  it('calculates response time average and excludes missing timestamps/invalid values', async () => {
    mockProfileAndKpi();
    prisma.operationalPerson.findFirst.mockResolvedValue({ userId: 'u1' });
    prisma.downtimeLog.findMany.mockResolvedValue([
      { id: 'd1', startTime: new Date('2026-01-05T10:00:00Z'), detectedAt: new Date('2026-01-05T10:00:00Z'), responseStartedAt: new Date('2026-01-05T10:12:00Z'), machine: { code: 'M1' }, requestId: 'r1', executionId: 'ex1' },
      { id: 'd2', startTime: new Date('2026-01-06T10:00:00Z'), detectedAt: new Date('2026-01-06T10:00:00Z'), responseStartedAt: new Date('2026-01-06T10:18:00Z'), machine: { code: 'M1' }, requestId: 'r2', executionId: 'ex2' },
      { id: 'd3', startTime: new Date('2026-01-07T10:00:00Z'), detectedAt: new Date('2026-01-07T10:00:00Z'), responseStartedAt: null, machine: { code: 'M1' }, requestId: 'r3', executionId: 'ex3' },
    ]);
    const res = await service.preview(baseDto as any, ctx);
    expect(res.status).toBe('CALCULABLE');
    expect(res.rawValue).toBe(15);
    expect(res.evidenceCount).toBe(2);
    expect(res.excluded.count).toBe(1);
  });

  it('uses tenant-scoped downtime query for maintenance KPIs', async () => {
    mockProfileAndKpi();
    prisma.operationalPerson.findFirst.mockResolvedValue({ userId: 'u1' });
    prisma.downtimeLog.findMany.mockResolvedValue([]);
    await service.preview(baseDto as any, ctx);
    const arg = prisma.downtimeLog.findMany.mock.calls[0][0];
    expect(arg.where.machine).toEqual({ companyId: 'c1', OR: [{ branchId: 'b1' }, { branchId: null }] });
  });

  it('uses a half-open evidence window for every maintenance source adapter', async () => {
    const from = new Date('2026-01-01T00:00:00.000Z');
    const to = new Date('2026-01-02T00:00:00.000Z');
    for (const code of ['MAINT_RESPONSE_TIME_AVG', 'MAINT_REPAIR_TIME_AVG', 'MAINT_REPEAT_FAILURE_RATE']) {
      mockProfileAndKpi({ code });
      prisma.operationalPerson.findFirst.mockResolvedValue({ userId: 'u1' });
      prisma.maintenancePersonnel.findFirst.mockResolvedValue({ id: 'mp1' });
      prisma.machineResponsibilityAssignment.findMany.mockResolvedValue([{ id: 'a1', machineId: 'm1', startDate: new Date('2025-01-01'), endDate: null }]);
      prisma.downtimeLog.findMany.mockResolvedValue([]);
      await service.preview({ ...baseDto, kpiCode: code, dateFrom: from.toISOString(), dateTo: to.toISOString() } as any, ctx);
    }
    const wheres = prisma.downtimeLog.findMany.mock.calls.map((call: any[]) => call[0].where);
    expect(wheres).toHaveLength(3);
    for (const where of wheres) expect(where.startTime).toEqual({ gte: from, lt: to });
  });
  it('returns ATTRIBUTION_AMBIGUOUS when employee has no linked user for execution attribution', async () => {
    mockProfileAndKpi();
    prisma.operationalPerson.findFirst.mockResolvedValue({ userId: null });
    const res = await service.preview(baseDto as any, ctx);
    expect(res.status).toBe('ATTRIBUTION_AMBIGUOUS');
  });

  it('computes production OEE using canonical formula utilities and run standardRateSnapshot/timeBasisSnapshot', async () => {
    mockProfileAndKpi({ code: 'PROD_OEE', domain: 'PRODUCTION_EFFICIENCY', measurementUnit: 'PERCENT', direction: 'HIGHER_IS_BETTER', aggregationType: 'RATIO', calculationMode: 'DERIVED_FROM_CANONICAL_ANALYTICS', sourceContractKey: 'production.oee' });
    const from = new Date('2026-01-01T00:00:00.000Z');
    const to = new Date('2026-01-01T08:00:00.000Z');
    const run: any = {
      id: 'run1', runNumber: 'RUN-1', startedAt: from, endedAt: to, standardRateSnapshot: new Prisma.Decimal(10), timeBasisSnapshot: 'HOUR',
      productionOrder: { orderNumber: 'PO-1' }, productionLine: { code: 'L1' },
      sessions: [{ startedAt: from, closedAt: to }],
      downtimeSegments: [{ id: 's1', startedAt: new Date('2026-01-01T01:00:00.000Z'), endedAt: new Date('2026-01-01T01:30:00.000Z'), planned: false, status: 'CLOSED' }],
      outputEvents: [
        { id: 'o1', occurredAt: new Date('2026-01-01T02:00:00Z'), eventType: 'PRODUCTION', classification: 'FINAL_OUTPUT', quantity: new Prisma.Decimal(70), goodQuantity: new Prisma.Decimal(70), rejectQuantity: new Prisma.Decimal(0), correctsEventId: null, measurementPointId: 'mp1', measurementPoint: { isAuthoritativeFinal: true } },
        { id: 'o2', occurredAt: new Date('2026-01-01T03:00:00Z'), eventType: 'PRODUCTION', classification: 'FINAL_OUTPUT', quantity: new Prisma.Decimal(5), goodQuantity: new Prisma.Decimal(0), rejectQuantity: new Prisma.Decimal(5), correctsEventId: null, measurementPointId: 'mp1', measurementPoint: { isAuthoritativeFinal: true } },
      ],
    };
    prisma.productionRun.findMany.mockResolvedValue([run]);

    const res = await service.preview({ ...baseDto, kpiCode: 'PROD_OEE', dateFrom: from.toISOString(), dateTo: to.toISOString() } as any, ctx);
    expect(res.status).toBe('CALCULABLE');

    const planned = new Prisma.Decimal(480);
    const operating = new Prisma.Decimal(450);
    const ideal = idealRatePerHour(run.standardRateSnapshot, run.timeBasisSnapshot).mul(operating.div(60)).toDecimalPlaces(4);
    const totals = deriveRunTotals(run.outputEvents as any, { from, to });
    const total = new Prisma.Decimal(totals.finalOutputTotal);
    const good = new Prisma.Decimal(totals.finalOutputGood);
    const availability = availabilityFactor(planned, operating);
    const performance = performanceFactor(ideal, total);
    const quality = qualityFactor(good, total);
    const oee = oeeProduct(availability, performance, quality);
    expect(res.rawValue).toBe(Number(Number(oee.percent).toFixed(4)));
  });

  it('reports missing repair timestamps as exclusions and splits multi-technician repair time evenly', async () => {
    mockProfileAndKpi({ code: 'MAINT_REPAIR_TIME_AVG', domain: 'MAINTENANCE_EXECUTION', measurementUnit: 'MINUTES', direction: 'LOWER_IS_BETTER', aggregationType: 'AVERAGE', calculationMode: 'FORMULA', sourceContractKey: 'maintenance.repair_time' });
    prisma.operationalPerson.findFirst.mockResolvedValue({ userId: 'u1' });
    prisma.downtimeLog.findMany.mockResolvedValue([
      { id: 'd1', startTime: new Date('2026-01-05T10:00:00Z'), repairStartedAt: new Date('2026-01-05T10:00:00Z'), repairCompletedAt: new Date('2026-01-05T11:00:00Z'), machine: { code: 'M1' }, requestId: 'r1', executionId: 'ex1', execution: { sessions: [{ technicianUserId: 'u1' }, { technicianUserId: 'u2' }] } },
      { id: 'd2', startTime: new Date('2026-01-06T10:00:00Z'), repairStartedAt: null, repairCompletedAt: new Date('2026-01-06T11:00:00Z'), machine: { code: 'M1' }, requestId: 'r2', executionId: 'ex2', execution: { sessions: [{ technicianUserId: 'u1' }] } },
    ]);
    const res = await service.preview({ ...baseDto, kpiCode: 'MAINT_REPAIR_TIME_AVG' } as any, ctx);
    expect(res.status).toBe('CALCULABLE');
    expect(res.rawValue).toBe(30);
    expect(res.excluded.reasons.missingTimestamps).toBe(1);
    expect(res.excluded.reasons.splitAcrossTechnicians).toBe(1);
    expect(res.evidence[0].contribution).toMatchObject({ repairMinutes: 30, rawRepairMinutes: 60, technicianCount: 2 });
  });

  it('splits multi-technician response time evenly and reports raw/technicianCount evidence', async () => {
    mockProfileAndKpi();
    prisma.operationalPerson.findFirst.mockResolvedValue({ userId: 'u1' });
    prisma.downtimeLog.findMany.mockResolvedValue([
      { id: 'd1', startTime: new Date('2026-01-05T10:00:00Z'), detectedAt: new Date('2026-01-05T10:00:00Z'), responseStartedAt: new Date('2026-01-05T10:20:00Z'), machine: { code: 'M1' }, requestId: 'r1', executionId: 'ex1', execution: { sessions: [{ technicianUserId: 'u1' }, { technicianUserId: 'u2' }] } },
    ]);
    const res = await service.preview(baseDto as any, ctx);
    expect(res.status).toBe('CALCULABLE');
    expect(res.rawValue).toBe(10);
    expect(res.evidence[0].contribution).toMatchObject({ responseMinutes: 10, rawResponseMinutes: 20, technicianCount: 2 });
  });

  it('streams evidence to the sink in bounded batches while keeping a bounded display sample', async () => {
    mockProfileAndKpi();
    (service as any).EVIDENCE_BATCH_SIZE = 2;
    prisma.operationalPerson.findFirst.mockResolvedValue({ userId: 'u1' });
    prisma.downtimeLog.findMany.mockImplementation(async ({ cursor }: any) => {
      const rows = [
        { id: 'd1', startTime: new Date('2026-01-05T10:00:00Z'), detectedAt: new Date('2026-01-05T10:00:00Z'), responseStartedAt: new Date('2026-01-05T10:12:00Z'), machine: { code: 'M1' }, requestId: 'r1', executionId: 'ex1' },
        { id: 'd2', startTime: new Date('2026-01-06T10:00:00Z'), detectedAt: new Date('2026-01-06T10:00:00Z'), responseStartedAt: new Date('2026-01-06T10:14:00Z'), machine: { code: 'M1' }, requestId: 'r2', executionId: 'ex2' },
        { id: 'd3', startTime: new Date('2026-01-07T10:00:00Z'), detectedAt: new Date('2026-01-07T10:00:00Z'), responseStartedAt: new Date('2026-01-07T10:16:00Z'), machine: { code: 'M1' }, requestId: 'r3', executionId: 'ex3' },
      ];
      const index = cursor?.id ? rows.findIndex((r) => r.id === cursor.id) + 1 : 0;
      return rows.slice(index, index + 2);
    });
    const batches: any[][] = [];
    const res = await service.preview({ ...baseDto, evidenceLimit: 1, evidenceSink: { push: (batch: any[]) => { batches.push(batch); } } } as any, ctx);
    expect(res.status).toBe('CALCULABLE');
    expect(res.evidenceCount).toBe(3);
    expect(res.evidence).toHaveLength(1);
    expect(res.evidenceFingerprint?.count).toBe(3);
    expect(batches.flat().map((e) => e.sourceId)).toEqual(['d1', 'd2', 'd3']);
    expect(prisma.downtimeLog.findMany).toHaveBeenCalledTimes(2);
  });

  it('aborts streamed evidence and refuses truncation above the hard ceiling', async () => {
    mockProfileAndKpi();
    (service as any).EVIDENCE_BATCH_SIZE = 2;
    (service as any).HARD_EVIDENCE_MAX = 3;
    prisma.operationalPerson.findFirst.mockResolvedValue({ userId: 'u1' });
    prisma.downtimeLog.findMany.mockImplementation(async ({ cursor }: any) => {
      const rows = ['d1', 'd2', 'd3', 'd4'].map((id) => ({ id, startTime: new Date('2026-01-05T10:00:00Z'), detectedAt: new Date('2026-01-05T10:00:00Z'), responseStartedAt: new Date('2026-01-05T10:12:00Z'), machine: { code: 'M1' }, requestId: 'r', executionId: 'ex' }));
      const index = cursor?.id ? rows.findIndex((r) => r.id === cursor.id) + 1 : 0;
      return rows.slice(index, index + 2);
    });
    const abort = jest.fn();
    const push = jest.fn();
    const res = await service.preview({ ...baseDto, evidenceSink: { push, abort } } as any, ctx);
    expect(res.status).toBe('SOURCE_UNAVAILABLE');
    expect(res.dataQuality.issues).toContain('evidenceHardMaxExceeded');
    expect(res.evidenceComplete).toBe(false);
    expect(res.evidenceTruncated).toBe(true);
    // Refused streams publish no evidence; the fingerprint must canonicalize the empty set,
    // not expose a partially read prefix or the over-limit count.
    expect(res.evidenceFingerprint).toEqual(truncatedEvidenceFingerprint());
    expect(res.evidenceFingerprint?.count).toBe(0);
    expect(abort).toHaveBeenCalledTimes(1);
  });

  it('rejects preview window over 366 days', async () => {
    await expect(service.preview({ ...baseDto, dateFrom: '2025-01-01T00:00:00.000Z', dateTo: '2026-02-01T00:00:00.000Z' } as any, ctx)).rejects.toBeInstanceOf(BadRequestException);
  });
});
