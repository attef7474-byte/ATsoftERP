import 'reflect-metadata';
import { PATH_METADATA } from '@nestjs/common/constants';
import { PerformanceDailyController } from './performance-daily.controller';
import { PerformanceDailyReadService } from './performance-daily-read.service';

const ctx: any = { companyId: 'c1', branchId: 'b1' };
const permissions = (fn: any) => Reflect.getMetadata('permissions', fn);

describe('PerformanceDailyController routes and permissions', () => {
  it('uses the canonical performance base path with distinct daily/run endpoints', () => {
    expect(Reflect.getMetadata(PATH_METADATA, PerformanceDailyController)).toBe('performance');
    const proto = PerformanceDailyController.prototype as any;
    const methods = Object.getOwnPropertyNames(proto).filter((m) => m !== 'constructor');
    const paths = methods.map((m) => Reflect.getMetadata(PATH_METADATA, proto[m])).filter(Boolean);
    expect(paths).toEqual(expect.arrayContaining([
      'daily','daily/:id','daily/:id/kpis','daily/:id/evidence','daily/:id/source-status','daily/:id/revisions',
      'coverage/daily','calculation-runs','calculation-runs/:id',
      'calculate/daily','recalculate/daily','backfill/daily','calculate/scheduled',
    ]));
  });

  it('enforces distinct stable permissions for read, execute, recalculate, backfill and scheduler', () => {
    const proto = PerformanceDailyController.prototype as any;
    expect(permissions(proto.list)).toEqual(['performance-result:read']);
    expect(permissions(proto.detail)).toEqual(['performance-result:read']);
    expect(permissions(proto.kpis)).toEqual(['performance-result:read']);
    expect(permissions(proto.evidence)).toEqual(['performance-evidence:read']);
    expect(permissions(proto.sourceStatus)).toEqual(['performance-result:read']);
    expect(permissions(proto.revisions)).toEqual(['performance-result:read']);
    expect(permissions(proto.runs)).toEqual(['performance-run:read']);
    expect(permissions(proto.calculate)).toEqual(['performance-run:execute']);
    expect(permissions(proto.recalculate)).toEqual(['performance-recalculate:execute']);
    expect(permissions(proto.backfill)).toEqual(['performance-backfill:execute']);
    expect(permissions(proto.scheduled)).toEqual(['performance-schedule:execute']);
  });
});

describe('PerformanceDailyReadService tenant isolation', () => {
  function setup(row: any = { id: 'd1', identityHash: 'h1' }) {
    const prisma: any = {
      employeePerformanceDailyResult: {
        findFirst: jest.fn().mockResolvedValue(row),
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
        groupBy: jest.fn().mockResolvedValue([]),
      },
      employeePerformanceDailyKpiResult: { findMany: jest.fn().mockResolvedValue([]) },
      employeePerformanceEvidenceReference: { findMany: jest.fn().mockResolvedValue([]) },
      performanceCalculationRun: { findFirst: jest.fn().mockResolvedValue(null), findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0) },
      operationalPersonAssignment: { groupBy: jest.fn().mockResolvedValue([]) },
      systemSetting: { findUnique: jest.fn().mockResolvedValue(null) },
    };
    return { service: new PerformanceDailyReadService(prisma), prisma };
  }

  it('always scopes list and run queries by active company/branch', async () => {
    const { service, prisma } = setup();
    await service.list({}, ctx);
    await service.runs({}, ctx);
    expect(prisma.employeePerformanceDailyResult.findMany.mock.calls[0][0].where).toMatchObject({ companyId: 'c1', branchId: 'b1', isCurrent: true });
    expect(prisma.performanceCalculationRun.findMany.mock.calls[0][0].where).toMatchObject({ companyId: 'c1', branchId: 'b1' });
  });

  it('scopes KPI, evidence and revision reads through an owned parent', async () => {
    const { service, prisma } = setup();
    await service.kpis('d1', ctx);
    await service.evidence('d1', ctx);
    await service.revisions('d1', ctx);
    expect(prisma.employeePerformanceDailyResult.findFirst).toHaveBeenCalledWith({ where: { id: 'd1', companyId: 'c1', branchId: 'b1' }, select: { id: true, identityHash: true } });
    expect(prisma.employeePerformanceDailyKpiResult.findMany.mock.calls[0][0].where).toMatchObject({ dailyResultId: 'd1', companyId: 'c1' });
    expect(prisma.employeePerformanceEvidenceReference.findMany.mock.calls[0][0].where).toMatchObject({ dailyResultId: 'd1', companyId: 'c1' });
    expect(prisma.employeePerformanceDailyResult.findMany.mock.calls[0][0].where).toMatchObject({ identityHash: 'h1', companyId: 'c1', branchId: 'b1' });
  });

  it('scopes detail by active tenant and returns the owned row', async () => {
    const row = { id: 'd1', identityHash: 'h1', operationalPerson: { id: 'p1' } };
    const { service, prisma } = setup(row);
    await expect(service.detail('d1', ctx)).resolves.toBe(row);
    expect(prisma.employeePerformanceDailyResult.findFirst).toHaveBeenCalledWith({
      where: { id: 'd1', companyId: 'c1', branchId: 'b1' },
      include: { operationalPerson: { select: { id: true, code: true, name: true, category: true } } },
    });
  });

  it('rejects a foreign tenant result id instead of returning it', async () => {
    const { service, prisma } = setup(null);
    await expect(service.detail('foreign', ctx)).rejects.toMatchObject({ response: expect.objectContaining({ messageKey: 'performance.dailyResultNotFound' }) });
    await expect(service.kpis('foreign', ctx)).rejects.toMatchObject({ response: expect.objectContaining({ messageKey: 'performance.dailyResultNotFound' }) });
    expect(prisma.employeePerformanceDailyResult.findFirst).toHaveBeenCalledWith({ where: { id: 'foreign', companyId: 'c1', branchId: 'b1' }, select: { id: true, identityHash: true } });
  });
});