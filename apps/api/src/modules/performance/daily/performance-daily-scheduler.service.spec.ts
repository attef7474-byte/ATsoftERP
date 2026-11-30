import { PerformanceDailySchedulerService } from './performance-daily-scheduler.service';
import * as util from './performance-daily.util';
import { PRODUCTION_RUN_ACTIVE_STATUSES } from '../../factory/production-runs/production-runs.constants';
import { OPEN_TASK_STATUSES } from '../../factory/maintenance/maintenance-requests/maintenance-request-close-policy';

const branchRow = (companyId = 'c1', branchId = 'b1') => ({
  id: branchId,
  code: branchId,
  name: branchId,
  companyId,
  company: { id: companyId, code: companyId, name: companyId },
});

describe('PerformanceDailySchedulerService', () => {
  const dbNow = new Date('2026-11-29T12:00:00.000Z');
  let prisma: any;
  let batch: any;
  let service: PerformanceDailySchedulerService;

  beforeEach(() => {
    delete process.env.PERFORMANCE_DAILY_SCHEDULER_ENABLED;
    prisma = {
      $transaction: jest.fn(),
      $queryRaw: jest.fn(),
      $queryRawUnsafe: jest.fn().mockResolvedValue([{ value: dbNow }]),
      branch: { findMany: jest.fn().mockResolvedValue([]) },
      performanceCalculationRun: { findFirst: jest.fn().mockResolvedValue({ id: 'prior-run' }) },
      performanceSchedulerDecision: { create: jest.fn().mockResolvedValue({}) },
      productionRun: { count: jest.fn().mockResolvedValue(0) },
      maintenanceTask: { count: jest.fn().mockResolvedValue(0) },
      downtimeLog: { count: jest.fn().mockResolvedValue(0) },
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
    expect(prisma.$queryRawUnsafe).not.toHaveBeenCalled();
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
    expect(prisma.$queryRawUnsafe).not.toHaveBeenCalled();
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

  it('schedules automatic startup and periodic interval ticks only when enabled', () => {
    jest.useFakeTimers();
    try {
      const disabledTick = jest.spyOn(service as any, 'tick').mockResolvedValue({ status: 'DISABLED' });
      service.onModuleInit();
      expect(jest.getTimerCount()).toBe(0);
      expect(disabledTick).not.toHaveBeenCalled();

      enable();
      const enabledService = new PerformanceDailySchedulerService(prisma, batch);
      const enabledTick = jest.spyOn(enabledService as any, 'tick').mockResolvedValue({ status: 'DISABLED' });
      enabledService.onModuleInit();
      expect(jest.getTimerCount()).toBe(1);
      jest.advanceTimersByTime(30_000);
      expect(enabledTick).toHaveBeenCalledWith('STARTUP');
      expect(jest.getTimerCount()).toBe(1);
      jest.advanceTimersByTime(15 * 60 * 1000);
      expect(enabledTick).toHaveBeenCalledWith('INTERVAL');
      enabledService.onModuleDestroy();
    } finally {
      jest.useRealTimers();
    }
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
    const accepted = res.results.filter((r: any) => r.status === 'COMPLETED');
    expect(accepted).toHaveLength(2);
    expect(accepted[0]).toMatchObject({ status: 'COMPLETED', runId: 'run-1', attempts: 1 });
    expect(res.results.filter((r: any) => r.status === 'ALREADY_COMPLETED').length).toBeGreaterThan(0);
    expect(release).toHaveBeenCalledWith('tick:MANUAL:done');
  });

  it('skips a branch whose business day is not safely closed and persists the decision', async () => {
    enable();
    jest.spyOn(service as any, 'acquireLock').mockResolvedValue(true);
    jest.spyOn(service as any, 'renewLock').mockResolvedValue(true);
    jest.spyOn(service as any, 'isBusinessDayClosed').mockResolvedValue({ closed: false, reason: 'OPEN_PRODUCTION_RUNS' });
    prisma.branch.findMany.mockResolvedValue([branchRow()]);
    const res: any = await service.tick('MANUAL');
    expect(batch.run).not.toHaveBeenCalled();
    expect(res.results[0].status).toBe('SKIPPED_OPEN_PRODUCTION_RUNS');
    expect(prisma.performanceSchedulerDecision.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ decision: 'BLOCKED', reason: 'OPEN_PRODUCTION_RUNS', companyId: 'c1', branchId: 'b1' }),
    }));
  });

  it('uses the SQL Server clock and business timezone to derive the scheduled day', async () => {
    enable();
    jest.spyOn(service as any, 'acquireLock').mockResolvedValue(true);
    jest.spyOn(service as any, 'renewLock').mockResolvedValue(true);
    jest.spyOn(util, 'resolveBusinessTimezone').mockResolvedValue('Asia/Riyadh');
    jest.spyOn(service as any, 'isBusinessDayClosed').mockResolvedValue({ closed: true });
    prisma.branch.findMany.mockResolvedValue([branchRow()]);
    batch.run.mockResolvedValue({ id: 'run-1', status: 'COMPLETED' });
    const res: any = await service.tick('MANUAL');
    expect(prisma.$queryRawUnsafe).toHaveBeenCalledWith('SELECT SYSUTCDATETIME() AS value');
    expect(res.results[0].dateKey).toBe(util.previousClosedBusinessDayKey(dbNow, 'Asia/Riyadh'));
  });

  it('fails closed when a closure source is unavailable', async () => {
    enable();
    jest.spyOn(service as any, 'acquireLock').mockResolvedValue(true);
    jest.spyOn(service as any, 'renewLock').mockResolvedValue(true);
    jest.spyOn(service as any, 'isBusinessDayClosed').mockResolvedValue({ closed: false, reason: 'CLOSURE_SOURCE_UNAVAILABLE', detail: 'maintenance source error' });
    prisma.branch.findMany.mockResolvedValue([branchRow()]);
    const res: any = await service.tick('MANUAL');
    expect(batch.run).not.toHaveBeenCalled();
    expect(res.results[0]).toMatchObject({ status: 'SKIPPED_CLOSURE_SOURCE_UNAVAILABLE', error: 'maintenance source error' });
    expect(prisma.performanceSchedulerDecision.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ decision: 'BLOCKED', reason: 'CLOSURE_SOURCE_UNAVAILABLE' }),
    }));
  });

  it('blocks on open maintenance evidence and late maintenance evidence', async () => {
    const at = new Date('2026-11-29T12:00:00.000Z');
    prisma.maintenanceTask.count.mockResolvedValueOnce(1);
    await expect((service as any).isBusinessDayClosed({ companyId: 'c1', branchId: 'b1' }, '2026-11-28', 'UTC', at))
      .resolves.toMatchObject({ closed: false, reason: 'OPEN_MAINTENANCE_EVIDENCE' });
    prisma.maintenanceTask.count.mockResolvedValueOnce(0).mockResolvedValueOnce(1);
    await expect((service as any).isBusinessDayClosed({ companyId: 'c1', branchId: 'b1' }, '2026-11-28', 'UTC', at))
      .resolves.toMatchObject({ closed: false, reason: 'LATE_MAINTENANCE_EVIDENCE' });
    prisma.maintenanceTask.count.mockRejectedValueOnce(new Error('maintenance unavailable'));
    await expect((service as any).isBusinessDayClosed({ companyId: 'c1', branchId: 'b1' }, '2026-11-28', 'UTC', at))
      .resolves.toMatchObject({ closed: false, reason: 'CLOSURE_SOURCE_UNAVAILABLE' });
  });

  it('uses canonical production and maintenance status sets for closure checks', async () => {
    prisma.maintenanceTask.count.mockResolvedValue(0);
    await expect((service as any).isBusinessDayClosed({ companyId: 'c1', branchId: 'b1' }, '2026-11-28', 'UTC', dbNow))
      .resolves.toMatchObject({ closed: true });
    const productionWhere = prisma.productionRun.count.mock.calls[0][0].where;
    const maintenanceWhere = prisma.maintenanceTask.count.mock.calls[0][0].where;
    expect(productionWhere.status.in).toEqual([...PRODUCTION_RUN_ACTIVE_STATUSES]);
    expect(maintenanceWhere.status.in).toEqual([...OPEN_TASK_STATUSES]);
  });

  it('persists a HEARTBEAT_LOST decision and refuses to accept a run after heartbeat failure', async () => {
    jest.spyOn(service as any, 'runWithLockHeartbeat').mockResolvedValue({ value: null, heartbeatFailed: true, error: 'LOCK_HEARTBEAT_LOST' });
    const result = await (service as any).processDate({ companyId: 'c1', branchId: 'b1' }, '2026-11-28', 'UTC', dbNow, 'CURRENT');
    expect(result).toMatchObject({ status: 'HEARTBEAT_LOST', attempts: 1, error: 'LOCK_HEARTBEAT_LOST' });
    expect(batch.run).not.toHaveBeenCalled();
    expect(prisma.performanceSchedulerDecision.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ decision: 'HEARTBEAT_LOST', reason: 'LOCK_HEARTBEAT_LOST' }),
    }));
  });

  it('does not submit a second accepted scheduled result during recovery', async () => {
    jest.spyOn(service as any, 'isBusinessDayClosed').mockResolvedValue({ closed: true });
    prisma.performanceCalculationRun.findFirst.mockResolvedValue({ id: 'accepted-run' });
    const result = await (service as any).processDate({ companyId: 'c1', branchId: 'b1' }, '2026-11-28', 'UTC', dbNow, 'RECOVERY');
    expect(result).toMatchObject({ status: 'ALREADY_COMPLETED' });
    expect(batch.run).not.toHaveBeenCalled();
  });

  it('skips a concurrent tick without touching the lease', async () => {
    enable();
    (service as any).ticking = true;
    const acquire = jest.spyOn(service as any, 'acquireLock');
    await expect(service.tick('MANUAL')).resolves.toEqual({ status: 'SKIPPED_BUSY' });
    expect(acquire).not.toHaveBeenCalled();
  });
});
