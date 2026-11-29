import 'reflect-metadata';
import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PerformanceScoringService } from './performance-scoring.service';

const D = (v: any) => new Prisma.Decimal(v);
const ctx: any = { companyId: 'c1', branchId: 'b1' };

function mk() {
  const tx: any = {
    $queryRaw: jest.fn().mockResolvedValue([{ result: 0 }]),
    performanceProfileKpiWeight: {
      findMany: jest.fn(),
      findFirst: jest.fn(),
      update: jest.fn(),
    },
  };
  const prisma: any = {
    $transaction: jest.fn(async (cb: any) => cb(tx)),
    performanceProfile: { findFirst: jest.fn().mockResolvedValue({ id: 'p1', companyId: 'c1' }) },
    performanceProfileKpiWeight: { findMany: jest.fn(), findFirst: jest.fn(), update: jest.fn() },
  };
  const audit: any = { logBusiness: jest.fn().mockResolvedValue(undefined) };
  const svc = new PerformanceScoringService(prisma, audit, {} as any, {} as any, {} as any);
  return { svc, prisma, tx, audit };
}

function draft(id: string, kpi: string, pct: string) {
  return { id, companyId: 'c1', performanceProfileId: 'p1', kpiDefinitionId: kpi, weightPercent: D(pct), isRequired: true, isInformational: false, effectiveFrom: new Date('2026-01-01'), effectiveTo: null, revision: 1, status: 'DRAFT', reason: null };
}

describe('PerformanceScoringService.activateWeightSet', () => {
  it('activates 40/35/25 = 100.0000 atomically', async () => {
    const { svc, tx, audit } = mk();
    const rows = [draft('w1', 'k1', '40'), draft('w2', 'k2', '35'), draft('w3', 'k3', '25')];
    tx.performanceProfileKpiWeight.findMany
      .mockResolvedValueOnce(rows) // load set
      .mockResolvedValueOnce([])   // other active
      .mockResolvedValueOnce(rows.map(r => ({ ...r, status: 'ACTIVE' }))); // post-activation check
    tx.performanceProfileKpiWeight.findFirst.mockResolvedValue(null); // no overlap
    tx.performanceProfileKpiWeight.update.mockImplementation(async ({ where, data }: any) => ({ ...rows.find(r => r.id === where.id), ...data }));

    const res = await svc.activateWeightSet({ performanceProfileId: 'p1', weightIds: ['w1', 'w2', 'w3'], reason: 'phase4' }, ctx, 'u1');
    expect(res.totalWeightPercent).toBe('100.0000');
    expect(res.activatedCount).toBe(3);
    expect(tx.performanceProfileKpiWeight.update).toHaveBeenCalledTimes(3);
    expect(audit.logBusiness).toHaveBeenCalled();
  });

  it('rejects 99.5000 and 100.5000', async () => {
    const { svc, tx } = mk();
    tx.performanceProfileKpiWeight.findMany.mockResolvedValueOnce([draft('w1', 'k1', '50'), draft('w2', 'k2', '49.5')]);
    tx.performanceProfileKpiWeight.findFirst.mockResolvedValue(null);
    await expect(svc.activateWeightSet({ performanceProfileId: 'p1', weightIds: ['w1', 'w2'] }, ctx, 'u1')).rejects.toMatchObject({ response: { errors: [{ code: 'validation.invalidWeightTotal' }] } });

    const { svc: svc2, tx: tx2 } = mk();
    tx2.performanceProfileKpiWeight.findMany.mockResolvedValueOnce([draft('w1', 'k1', '50'), draft('w2', 'k2', '50.5')]);
    tx2.performanceProfileKpiWeight.findFirst.mockResolvedValue(null);
    await expect(svc2.activateWeightSet({ performanceProfileId: 'p1', weightIds: ['w1', 'w2'] }, ctx, 'u1')).rejects.toMatchObject({ response: { errors: [{ code: 'validation.invalidWeightTotal' }] } });
  });

  it('supersedes overlapping active weights outside set atomically', async () => {
    const { svc, tx, audit } = mk();
    const rows = [draft('w1', 'k1', '100')];
    const other = { id: 'other', kpiDefinitionId: 'k2', weightPercent: D('10'), status: 'ACTIVE', performanceProfileId: 'p1', effectiveFrom: new Date('2026-01-01'), effectiveTo: null, revision: 1 };
    tx.performanceProfileKpiWeight.findMany
      .mockResolvedValueOnce(rows) // load
      .mockResolvedValueOnce([other]) // overlapping active in same window
      .mockResolvedValueOnce([{ ...rows[0], status: 'ACTIVE' }]); // post-activation check: only new set active
    tx.performanceProfileKpiWeight.findFirst.mockResolvedValue(null);
    tx.performanceProfileKpiWeight.update.mockImplementation(async ({ where, data }: any) => {
      const orig = [...rows, other].find((r: any) => r.id === where.id);
      return { ...(orig || { id: where.id }), ...data };
    });

    const res = await svc.activateWeightSet({ performanceProfileId: 'p1', weightIds: ['w1'], reason: 'replace-set' }, ctx, 'u1');
    expect(res.totalWeightPercent).toBe('100.0000');
    // one update for superseding other, one for activating w1
    expect(tx.performanceProfileKpiWeight.update).toHaveBeenCalledTimes(2);
    expect(tx.performanceProfileKpiWeight.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'other' }, data: expect.objectContaining({ status: 'INACTIVE' }) }));
    expect(audit.logBusiness).toHaveBeenCalled();
  });

  it('rejects tenant-missing weight', async () => {
    const { svc, tx } = mk();
    tx.performanceProfileKpiWeight.findMany.mockResolvedValueOnce([draft('w1', 'k1', '100')]); // missing w2
    await expect(svc.activateWeightSet({ performanceProfileId: 'p1', weightIds: ['w1', 'w2'] }, ctx, 'u1')).rejects.toBeInstanceOf(BadRequestException);
  });
});
