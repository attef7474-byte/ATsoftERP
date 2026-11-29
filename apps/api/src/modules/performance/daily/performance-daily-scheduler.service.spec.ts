import { PerformanceDailySchedulerService } from './performance-daily-scheduler.service';
import * as util from './performance-daily.util';

const branchRow = (companyId = 'c1', branchId = 'b1') => ({
  id: branchId,
  code: branchId,
  name: branchId,
  companyId,
  company: { id: companyId, code: companyId, name: companyId },
});

describe('PerformanceDailySchedulerService', () => {
  let prisma: any;
  let batch: any;
  let service: PerformanceDailySchedulerService;

  beforeEach(() => {
    delete process.env.PERFORMANCE_DAILY_SCHEDULER_ENABLED;
    prisma = {
      $transaction: jest.fn(),
      $queryRaw: jest.fn(),
      branch: { findMany: jest.fn().mockResolvedValue([]) },
      productionRun: { count: jest.fn().mockResolvedValue(0) },
    };
    batch = {
      run: jest.fn(),
      recoverStaleRuns: jest.fn().mockResolvedValue(undefined),
    };
    service = new PerformanceDailySchedulerService(prisma, batch);
    jest.spyOn(util, 'resolveBusinessTimezone').mockResolvedValue('UTC');
  });

  afterEach(() => {
    jest.restoreAllMocks();
    delete process.env.PERFORMANCE_DAILY_SCHEDULER_ENABLED;
  });

  const enable = () => { process.env.PERFORMANCE_DAILY_SCHEDULER_ENABLED = 'true'; };

  it('does nothing when the scheduler is disabled', async () => {
    await expect(service.tick('MANUAL')).resolves.toEqual({ status: 'DISABLED' });
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(batch.recoverStaleRuns).not.toHaveBeenCalled();
    expect(batch.run).not.toHaveBeenCalled();
  });

  it('skips the tick when another instance holds the DB lease', async () => {
    enable();
    jest.spyOn(service as any, 'acquireLock').mockResolvedValue(false);
    const release = jest.spyOn(service as any, 'releaseLock').mockResolvedValue(undefined);
    const res: any = await service.tick('INTERVAL');
    expect(res.status).toBe('SKIPPED_LOCKED');
    expect(res.ownerInstanceId).toEqual(expect.any(String));
    expect(batch.recoverStaleRuns).not.toHaveBeenCalled();
    expect(release).not.toHaveBeenCalled();
  });

  it('recovers stale runs once when it owns the tick and releases the lease', async () => {
    enable();
    jest.spyOn(service as any, 'acquireLock').mockResolvedValue(true);
    const release = jest.spyOn(service as any, 'releaseLock').mockResolvedValue(undefined);
    prisma.branch.findMany.mockResolvedValue([]);
    const res: any = await service.tick('MANUAL');
    expect(batch.recoverStaleRuns).toHaveBeenCalledTimes(1);
    expect(res).toMatchObject({ status: 'COMPLETED', contexts: 0 });
    expect(release).toHaveBeenCalledWith('tick:MANUAL:done');
  });

  it('stops on lock loss mid-tick and never runs a branch', async () => {
    enable();
    jest.spyOn(service as any, 'acquireLock').mockResolvedValue(true);
    jest.spyOn(service as any, 'renewLock').mockResolvedValue(false);
    const release = jest.spyOn(service as any, 'releaseLock').mockResolvedValue(undefined);
    prisma.branch.findMany.mockResolvedValue([branchRow()]);
    const res: any = await service.tick('INTERVAL');
    expect(res.status).toBe('COMPLETED');
    expect(res.results).toEqual([{ companyId: 'c1', branchId: 'b1', dateKey: '', status: 'LOCK_LOST' }]);
    expect(batch.run).not.toHaveBeenCalled();
    expect(release).toHaveBeenCalledWith('tick:INTERVAL:done');
  });

  it('runs the previous closed business day for each active branch and releases the lease', async () => {
    enable();
    jest.spyOn(service as any, 'acquireLock').mockResolvedValue(true);
    jest.spyOn(service as any, 'renewLock').mockResolvedValue(true);
    jest.spyOn(service as any, 'isBusinessDayClosed').mockResolvedValue({ closed: true });
    const release = jest.spyOn(service as any, 'releaseLock').mockResolvedValue(undefined);
    prisma.branch.findMany.mockResolvedValue([branchRow('c1', 'b1'), branchRow('c2', 'b2')]);
    batch.run.mockResolvedValue({ id: 'run-1', status: 'COMPLETED' });
    const res: any = await service.tick('MANUAL');
    expect(batch.run).toHaveBeenCalledTimes(2);
    expect(batch.run).toHaveBeenCalledWith(expect.objectContaining({
      ctx: expect.objectContaining({ companyId: 'c1', branchId: 'b1' }),
      triggerType: 'SCHEDULED',
      dateKeys: [expect.any(String)],
    }));
    expect(res.results).toHaveLength(2);
    expect(res.results[0]).toMatchObject({ status: 'COMPLETED', runId: 'run-1', attempts: 1 });
    expect(release).toHaveBeenCalledWith('tick:MANUAL:done');
  });

  it('skips a branch whose business day is not safely closed', async () => {
    enable();
    jest.spyOn(service as any, 'acquireLock').mockResolvedValue(true);
    jest.spyOn(service as any, 'renewLock').mockResolvedValue(true);
    jest.spyOn(service as any, 'isBusinessDayClosed').mockResolvedValue({ closed: false, reason: 'OPEN_PRODUCTION_RUNS' });
    prisma.branch.findMany.mockResolvedValue([branchRow()]);
    const res: any = await service.tick('MANUAL');
    expect(batch.run).not.toHaveBeenCalled();
    expect(res.results[0].status).toBe('SKIPPED_OPEN_PRODUCTION_RUNS');
  });

  it('skips a concurrent tick without touching the lease', async () => {
    enable();
    (service as any).ticking = true;
    const acquire = jest.spyOn(service as any, 'acquireLock');
    await expect(service.tick('MANUAL')).resolves.toEqual({ status: 'SKIPPED_BUSY' });
    expect(acquire).not.toHaveBeenCalled();
  });
});
