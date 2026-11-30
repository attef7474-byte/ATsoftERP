import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { hostname } from 'os';
import { randomUUID } from 'crypto';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { operationalContextKey, ActiveOperationalContext } from '../../../common/operational-context/operational-context.types';
import { DailyPerformanceBatchService } from './daily-performance-batch.service';
import { parsePerformanceDate, previousClosedBusinessDayKey, resolveBusinessTimezone } from './performance-daily.util';
import { PRODUCTION_RUN_ACTIVE_STATUSES } from '../../factory/production-runs/production-runs.constants';
import { OPEN_TASK_STATUSES } from '../../factory/maintenance/maintenance-requests/maintenance-request-close-policy';

const TICK_MS = 15 * 60 * 1000;
const STARTUP_DELAY_MS = 30 * 1000;
const MAX_SCHEDULER_RETRY_ATTEMPTS = 3;
const LOCK_KEY = 'PERF_DAILY_SCHEDULER_LOCK';
const LOCK_LEASE_MS = 10 * 60 * 1000;
const LOCK_HEARTBEAT_MS = 60 * 1000;
const MISSED_DAY_LOOKBACK = 7;

@Injectable()
export class PerformanceDailySchedulerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PerformanceDailySchedulerService.name);
  private timer: NodeJS.Timeout | null = null;
  private startupTimer: NodeJS.Timeout | null = null;
  private ticking = false;
  private readonly ownerToken = randomUUID();
  private readonly ownerInstanceId = `${hostname()}:${process.pid}:${randomUUID().slice(0, 8)}`;

  constructor(
    private readonly prisma: PrismaService,
    private readonly batch: DailyPerformanceBatchService,
  ) {}

  onModuleInit() {
    if (!this.isEnabled()) {
      this.logger.log('Daily performance scheduler disabled by environment.');
      return;
    }
    this.logger.log(`Daily performance scheduler enabled; tick=${TICK_MS}ms owner=${this.ownerInstanceId}.`);
    this.startupTimer = setTimeout(() => {
      void this.tick('STARTUP');
      this.timer = setInterval(() => void this.tick('INTERVAL'), TICK_MS);
      this.timer.unref?.();
    }, STARTUP_DELAY_MS);
    this.startupTimer.unref?.();
  }

  onModuleDestroy() {
    if (this.startupTimer) clearTimeout(this.startupTimer);
    if (this.timer) clearInterval(this.timer);
    this.startupTimer = null;
    this.timer = null;
    void this.releaseLock('SHUTDOWN').catch(() => undefined);
  }

  isEnabled() {
    return process.env.PERFORMANCE_DAILY_SCHEDULER_ENABLED === 'true';
  }

  /**
   * DB-backed scheduler lease lock using dedicated `performance_scheduler_locks` table.
   * Scope: global scheduler tick (enumerates all active company/branch contexts). Global scope is intentional
   * to prevent multi-instance duplicate scheduling across the same deployment.
   * Correctness: mutations use SQL Server DB-authoritative time (SYSUTCDATETIME) for lease expiry/takeover/renew/release.
   * All protected mutations are DB-conditional with exact ownerToken equality. No string-contains ownership checks.
   * Expired owner cannot renew/release another owner's lock.
   */
  private async acquireLock(reason: string): Promise<boolean> {
    try {
      const rows = await this.prisma.$transaction(async (tx) => {
        return tx.$queryRaw<Array<{ ownerToken: string | null; leaseUntil: Date | null; owned: number }>>`
          DECLARE @now datetime2 = SYSUTCDATETIME();
          DECLARE @lease datetime2 = DATEADD(MILLISECOND, ${LOCK_LEASE_MS}, @now);
          DECLARE @lockResult int;
          EXEC @lockResult = sp_getapplock @Resource = ${'ATSOFT:PERF:SCHED_LOCK:' + LOCK_KEY}, @LockMode = 'Exclusive', @LockOwner = 'Transaction', @LockTimeout = 10000;
          IF @lockResult < 0 THROW 51000, 'SCHEDULER_LOCK_TABLE_APPLOCK_FAILED', 1;

          UPDATE [dbo].[performance_scheduler_locks]
          SET [ownerToken] = ${this.ownerToken},
              [ownerInstanceId] = ${this.ownerInstanceId},
              [leaseUntil] = @lease,
              [heartbeatAt] = @now,
              [reason] = ${reason},
              [updatedAt] = @now
          WHERE [lockKey] = ${LOCK_KEY}
            AND ([ownerToken] = ${this.ownerToken} OR [leaseUntil] <= @now OR [leaseUntil] IS NULL);

          IF @@ROWCOUNT = 0 AND NOT EXISTS (SELECT 1 FROM [dbo].[performance_scheduler_locks] WHERE [lockKey] = ${LOCK_KEY})
          BEGIN
            BEGIN TRY
              INSERT INTO [dbo].[performance_scheduler_locks] ([id], [lockKey], [ownerToken], [ownerInstanceId], [leaseUntil], [heartbeatAt], [reason], [createdAt], [updatedAt])
              VALUES (${randomUUID()}, ${LOCK_KEY}, ${this.ownerToken}, ${this.ownerInstanceId}, @lease, @now, ${reason}, @now, @now);
            END TRY
            BEGIN CATCH
              IF ERROR_NUMBER() NOT IN (2601, 2627) THROW;
            END CATCH
          END

          SELECT [ownerToken], [leaseUntil], CASE WHEN [ownerToken] = ${this.ownerToken} AND [leaseUntil] > SYSUTCDATETIME() THEN 1 ELSE 0 END AS [owned]
          FROM [dbo].[performance_scheduler_locks] WHERE [lockKey] = ${LOCK_KEY};
        `;
      });
      return Number(rows[0]?.owned ?? 0) === 1;
    } catch (e) {
      this.logger.warn(`Scheduler lock acquire failed: ${String((e as any)?.message || e)}`);
      return false;
    }
  }

  private async renewLock(reason: string): Promise<boolean> {
    try {
      const rows = await this.prisma.$queryRaw<Array<{ count: number }>>`
        DECLARE @now datetime2 = SYSUTCDATETIME();
        DECLARE @lease datetime2 = DATEADD(MILLISECOND, ${LOCK_LEASE_MS}, @now);
        UPDATE [dbo].[performance_scheduler_locks]
        SET [leaseUntil] = @lease,
            [heartbeatAt] = @now,
            [reason] = ${reason},
            [ownerInstanceId] = ${this.ownerInstanceId},
            [updatedAt] = @now
        WHERE [lockKey] = ${LOCK_KEY}
          AND [ownerToken] = ${this.ownerToken}
          AND [leaseUntil] > @now;
        SELECT @@ROWCOUNT AS [count];
      `;
      return Number((rows[0] as any)?.count ?? 0) === 1;
    } catch (e) {
      this.logger.warn(`Scheduler lock renew failed: ${String((e as any)?.message || e)}`);
      return false;
    }
  }

  private async releaseLock(reason: string): Promise<void> {
    try {
      await this.prisma.$queryRaw`
        DECLARE @now datetime2 = SYSUTCDATETIME();
        UPDATE [dbo].[performance_scheduler_locks]
        SET [leaseUntil] = CONVERT(datetime2, '1970-01-01T00:00:00.0000000'),
            [heartbeatAt] = @now,
            [reason] = ${reason},
            [ownerInstanceId] = ${this.ownerInstanceId},
            [updatedAt] = @now
        WHERE [lockKey] = ${LOCK_KEY}
          AND [ownerToken] = ${this.ownerToken};
        SELECT @@ROWCOUNT AS [count];
      `;
    } catch (e) {
      this.logger.warn(`Scheduler lock release failed: ${String((e as any)?.message || e)}`);
    }
  }

  /** Single DB-authoritative clock for the whole scheduler. Host time is never consulted. */
  private async serverNow(): Promise<Date> {
    const rows: any[] = await this.prisma.$queryRawUnsafe('SELECT SYSUTCDATETIME() AS value');
    const raw = rows?.[0]?.value;
    const value = raw instanceof Date ? raw : new Date(raw);
    if (Number.isNaN(value.getTime())) throw new Error('SERVER_TIME_UNAVAILABLE');
    return value;
  }

  private async persistDecision(
    ctx: ActiveOperationalContext,
    dateKey: string,
    decision: string,
    reason: string | null,
    snapshotAt: Date,
  ): Promise<void> {
    await this.prisma.performanceSchedulerDecision.create({
      data: {
        companyId: ctx.companyId,
        branchId: ctx.branchId,
        dateKey,
        decision,
        reason: reason ? String(reason).slice(0, 200) : null,
        ownerInstanceId: this.ownerInstanceId,
        snapshotAt,
      },
    });
  }

  /**
   * Fail-closed source-window check. Every source read must succeed; any unavailable source,
   * open run, open maintenance evidence, or late evidence blocks calculation for the day.
   */
  private async isBusinessDayClosed(
    ctx: ActiveOperationalContext,
    dateKey: string,
    businessTimezone: string,
    now: Date,
  ): Promise<{ closed: boolean; reason?: string; detail?: string }> {
    const window = parsePerformanceDate(dateKey, businessTimezone);
    if (now.getTime() < window.localEnd.getTime()) return { closed: false, reason: 'BUSINESS_DAY_NOT_ENDED' };
    try {
      const openRuns = await this.prisma.productionRun.count({
        where: {
          companyId: ctx.companyId,
          branchId: ctx.branchId,
          deletedAt: null,
          // Canonical production active statuses only; invented legacy statuses must not
          // silently block or unblock a business-day closure decision.
          status: { in: [...PRODUCTION_RUN_ACTIVE_STATUSES] as any },
          startedAt: { lt: window.localEnd },
          OR: [{ endedAt: null }, { endedAt: { gt: window.localStart } }],
        },
      });
      if (openRuns > 0) return { closed: false, reason: 'OPEN_PRODUCTION_RUNS' };

      const openMaintenance = await this.prisma.maintenanceTask.count({
        where: {
          companyId: ctx.companyId,
          branchId: ctx.branchId,
          cancelledAt: null,
          status: { in: [...OPEN_TASK_STATUSES] as any },
          createdAt: { lt: window.localEnd },
          OR: [{ completedAt: null }, { completedAt: { gt: window.localStart } }],
        },
      });
      if (openMaintenance > 0) return { closed: false, reason: 'OPEN_MAINTENANCE_EVIDENCE' };

      const lateMaintenance = await this.prisma.maintenanceTask.count({
        where: {
          companyId: ctx.companyId,
          branchId: ctx.branchId,
          createdAt: { lt: window.localEnd },
          OR: [
            { startedAt: { gt: window.localEnd } },
            { completedAt: { gt: window.localEnd } },
            { updatedAt: { gt: window.localEnd } },
          ],
        },
      });
      if (lateMaintenance > 0) return { closed: false, reason: 'LATE_MAINTENANCE_EVIDENCE' };

      const openDowntime = await this.prisma.downtimeLog.count({
        where: {
          cancelledAt: null,
          endTime: null,
          startTime: { lt: window.localEnd },
          machine: { companyId: ctx.companyId, OR: [{ branchId: ctx.branchId }, { branchId: null }] },
        },
      });
      if (openDowntime > 0) return { closed: false, reason: 'OPEN_DOWNTIME_EVIDENCE' };
      return { closed: true };
    } catch (e: any) {
      return { closed: false, reason: 'CLOSURE_SOURCE_UNAVAILABLE', detail: String((e as any)?.message || e).slice(0, 200) };
    }
  }

  private async runWithLockHeartbeat<T>(reason: string, work: () => Promise<T>): Promise<{ value: T | null; heartbeatFailed: boolean; error?: string }> {
    let heartbeatFailed = false;
    let heartbeatError: string | undefined;
    const timer = setInterval(() => {
      void this.renewLock(`heartbeat:${reason}`).then((ok) => {
        if (!ok) {
          heartbeatFailed = true;
          heartbeatError = 'LOCK_HEARTBEAT_LOST';
        }
      }).catch((e) => {
        heartbeatFailed = true;
        heartbeatError = String((e as any)?.message || e).slice(0, 200);
      });
    }, LOCK_HEARTBEAT_MS);
    timer.unref?.();
    try {
      return { value: await work(), heartbeatFailed, error: heartbeatError };
    } catch (e) {
      return { value: null, heartbeatFailed, error: heartbeatFailed ? heartbeatError : String((e as any)?.message || e).slice(0, 200), };
    } finally {
      clearInterval(timer);
    }
  }

  private async hasSuccessfulScheduledRun(ctx: ActiveOperationalContext, dateKey: string): Promise<boolean> {
    const clientRequestId = `SCHEDULED:${dateKey}:${ctx.companyId}:${ctx.branchId}`;
    const run = await this.prisma.performanceCalculationRun.findFirst({
      where: {
        companyId: ctx.companyId,
        branchId: ctx.branchId,
        triggerType: 'SCHEDULED',
        clientRequestId,
        status: 'COMPLETED',
      },
      select: { id: true },
    });
    return !!run;
  }

  private missedDayKeys(dateKey: string, businessTimezone: string): string[] {
    const out: string[] = [];
    let cursor = parsePerformanceDate(dateKey, businessTimezone).dateKey;
    for (let i = 0; i < MISSED_DAY_LOOKBACK; i += 1) {
      const middle = new Date(parsePerformanceDate(cursor, businessTimezone).localStart.getTime() - 12 * 3600 * 1000);
      cursor = parsePerformanceDate(middle, businessTimezone).dateKey;
      out.push(cursor);
    }
    return out;
  }

  private async processDate(
    ctx: ActiveOperationalContext,
    dateKey: string,
    businessTimezone: string,
    now: Date,
    mode: 'CURRENT' | 'RECOVERY',
  ): Promise<{ companyId: string; branchId: string; dateKey: string; status: string; runId?: string; attempts?: number; error?: string }> {
    const check = await this.isBusinessDayClosed(ctx, dateKey, businessTimezone, now);
    await this.persistDecision(ctx, dateKey, check.closed ? 'CLOSED' : 'BLOCKED', check.reason ?? null, now);
    if (!check.closed) {
      return { companyId: ctx.companyId, branchId: ctx.branchId, dateKey, status: `SKIPPED_${check.reason || 'NOT_CLOSED'}`, error: check.detail };
    }
    if (mode === 'RECOVERY' && await this.hasSuccessfulScheduledRun(ctx, dateKey)) {
      return { companyId: ctx.companyId, branchId: ctx.branchId, dateKey, status: 'ALREADY_COMPLETED' };
    }
    let attempts = 0;
    let final: any = null;
    let lastError: string | undefined;
    while (attempts < MAX_SCHEDULER_RETRY_ATTEMPTS) {
      attempts += 1;
      const guarded = await this.runWithLockHeartbeat(`tick:${dateKey}:${ctx.companyId}:${ctx.branchId}`, async () => this.batch.run({
        ctx,
        dateKeys: [dateKey],
        triggerType: 'SCHEDULED',
        clientRequestId: `SCHEDULED:${dateKey}:${ctx.companyId}:${ctx.branchId}`,
      }));
      if (guarded.heartbeatFailed) {
        lastError = guarded.error || 'LOCK_HEARTBEAT_LOST';
        // Heartbeat loss must be auditable per branch/day, not only a return value.
        await this.persistDecision(ctx, dateKey, 'HEARTBEAT_LOST', lastError, now).catch(() => undefined);
        return { companyId: ctx.companyId, branchId: ctx.branchId, dateKey, status: 'HEARTBEAT_LOST', attempts, error: lastError };
      }
      if (guarded.value) {
        final = guarded.value;
        const status = String((final as any).status ?? 'UNKNOWN');
        if (status === 'FAILED' || status === 'COMPLETED_WITH_ERRORS') {
          lastError = status;
          if (attempts < MAX_SCHEDULER_RETRY_ATTEMPTS) {
            await new Promise((r) => setTimeout(r, 250 * attempts));
            continue;
          }
        }
        break;
      }
      lastError = guarded.error || 'RUN_FAILED';
      if (attempts < MAX_SCHEDULER_RETRY_ATTEMPTS) await new Promise((r) => setTimeout(r, 250 * attempts));
    }
    const status = String((final as any)?.status ?? (lastError ? 'FAILED' : 'UNKNOWN'));
    await this.persistDecision(ctx, dateKey, status === 'COMPLETED' ? 'RUN_ACCEPTED' : 'RUN_FAILED', lastError ?? null, now);
    return {
      companyId: ctx.companyId,
      branchId: ctx.branchId,
      dateKey,
      status,
      runId: (final as any)?.id,
      attempts,
      error: lastError,
    };
  }

  async tick(reason: 'STARTUP' | 'INTERVAL' | 'MANUAL' = 'MANUAL') {
    if (!this.isEnabled()) return { status: 'DISABLED' as const };
    if (this.ticking) return { status: 'SKIPPED_BUSY' as const };
    this.ticking = true;
    let lockHeld = false;
    try {
      lockHeld = await this.acquireLock(reason);
      if (!lockHeld) return { status: 'SKIPPED_LOCKED' as const, ownerInstanceId: this.ownerInstanceId };
      const now = await this.serverNow();
      const stale = await this.batch.recoverStaleRuns();
      if ((stale as any)?.error) return { status: 'FAILED' as const, error: (stale as any).error, ownerInstanceId: this.ownerInstanceId };
      const contexts = await this.enumerateContexts();
      const results: Array<{ companyId: string; branchId: string; dateKey: string; status: string; runId?: string; attempts?: number; error?: string }> = [];
      for (const ctx of contexts) {
        const renewed = await this.renewLock(`tick:${reason}:${ctx.companyId}:${ctx.branchId}`);
        if (!renewed) {
          this.logger.warn('Scheduler lock lost during tick; stopping to avoid multi-instance overlap.');
          results.push({ companyId: ctx.companyId, branchId: ctx.branchId, dateKey: '', status: 'LOCK_LOST' });
          break;
        }
        let businessTimezone: string;
        try {
          businessTimezone = await resolveBusinessTimezone(this.prisma, ctx);
        } catch (e: any) {
          const message = String((e as any)?.message || e).slice(0, 200);
          await this.persistDecision(ctx, 'UNKNOWN', 'BLOCKED', `TIMEZONE_UNAVAILABLE:${message}`, now).catch(() => undefined);
          results.push({ companyId: ctx.companyId, branchId: ctx.branchId, dateKey: '', status: 'BLOCKED_TIMEZONE_UNAVAILABLE', error: message });
          continue;
        }
        const dateKey = previousClosedBusinessDayKey(now, businessTimezone);
        results.push(await this.processDate(ctx, dateKey, businessTimezone, now, 'CURRENT'));
        for (const missedKey of this.missedDayKeys(dateKey, businessTimezone)) {
          const recoveryRenewed = await this.renewLock(`recovery:${ctx.companyId}:${ctx.branchId}:${missedKey}`);
          if (!recoveryRenewed) {
            results.push({ companyId: ctx.companyId, branchId: ctx.branchId, dateKey: missedKey, status: 'LOCK_LOST' });
            break;
          }
          results.push(await this.processDate(ctx, missedKey, businessTimezone, now, 'RECOVERY'));
        }
      }
      this.logger.log(`Scheduler tick ${reason} contexts=${contexts.length} completed owner=${this.ownerInstanceId}.`);
      return { status: 'COMPLETED' as const, contexts: contexts.length, results, ownerInstanceId: this.ownerInstanceId };
    } catch (e: any) {
      const message = String((e as any)?.message || e).slice(0, 200);
      this.logger.error(`Scheduler tick ${reason} failed owner=${this.ownerInstanceId}: ${message}`);
      return { status: 'FAILED' as const, error: message, ownerInstanceId: this.ownerInstanceId };
    } finally {
      if (lockHeld) await this.releaseLock(`tick:${reason}:done`).catch(() => undefined);
      this.ticking = false;
    }
  }

  private async enumerateContexts(): Promise<ActiveOperationalContext[]> {
    const branches = await this.prisma.branch.findMany({
      where: {
        deletedAt: null,
        status: 'ACTIVE',
        company: { deletedAt: null, status: 'ACTIVE' },
      },
      select: {
        id: true,
        code: true,
        name: true,
        companyId: true,
        company: { select: { id: true, code: true, name: true } },
      },
      orderBy: [{ companyId: 'asc' }, { id: 'asc' }],
    });
    return branches.map((b) => {
      const selection = { companyId: b.companyId, branchId: b.id, administrationId: null, departmentId: null };
      return {
        contextKey: operationalContextKey(selection),
        scopeId: null,
        companyId: b.company.id,
        companyName: b.company.name,
        companyCode: b.company.code,
        branchId: b.id,
        branchName: b.name,
        branchCode: b.code,
        administrationId: null,
        administrationName: null,
        administrationCode: null,
        departmentId: null,
        departmentName: null,
        departmentCode: null,
        isDefault: false,
        source: 'EXPLICIT_SCOPE' as const,
        isArchived: false,
        archivedAncestors: [],
      };
    });
  }
}
