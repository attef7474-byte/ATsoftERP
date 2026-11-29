import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { hostname } from 'os';
import { randomUUID } from 'crypto';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { operationalContextKey, ActiveOperationalContext } from '../../../common/operational-context/operational-context.types';
import { DailyPerformanceBatchService } from './daily-performance-batch.service';
import { previousClosedBusinessDayKey, resolveBusinessTimezone } from './performance-daily.util';

const TICK_MS = 15 * 60 * 1000;
const STARTUP_DELAY_MS = 30 * 1000;
const MAX_SCHEDULER_RETRY_ATTEMPTS = 3;
const LOCK_KEY = 'PERF_DAILY_SCHEDULER_LOCK';
const LOCK_LEASE_MS = 10 * 60 * 1000;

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

  private async isBusinessDayClosed(ctx: ActiveOperationalContext, dateKey: string, businessTimezone: string): Promise<{ closed: boolean; reason?: string }> {
    // Conservative genuine-closed-day check: day must have ended in business timezone and no open production run should block.
    const { parsePerformanceDate } = await import('./performance-daily.util');
    const window = parsePerformanceDate(dateKey, businessTimezone);
    if (Date.now() < window.localEnd.getTime()) return { closed: false, reason: 'BUSINESS_DAY_NOT_ENDED' };
    // If there are open/running production runs overlapping the day for this branch, treat as not safely closed.
    try {
      const openRuns = await this.prisma.productionRun.count({
        where: {
          companyId: ctx.companyId,
          branchId: ctx.branchId,
          deletedAt: null,
          status: { in: ['DRAFT', 'IN_PROGRESS', 'PAUSED', 'PENDING', 'STARTED', 'RUNNING'] as any },
          startedAt: { lt: window.localEnd },
          OR: [{ endedAt: null }, { endedAt: { gt: window.localStart } }],
        },
      });
      if (openRuns > 0) return { closed: false, reason: 'OPEN_PRODUCTION_RUNS' };
    } catch (e: any) {
      // If status values differ, be conservative and only block on clear open-ended runs.
      this.logger.warn(`Closed-day open-run check failed for ${ctx.companyId}/${ctx.branchId}: ${String((e as any)?.message || e)}`);
    }
    return { closed: true };
  }

  async tick(reason: 'STARTUP' | 'INTERVAL' | 'MANUAL' = 'MANUAL') {
    if (!this.isEnabled()) return { status: 'DISABLED' as const };
    if (this.ticking) return { status: 'SKIPPED_BUSY' as const };
    this.ticking = true;
    let lockHeld = false;
    try {
      lockHeld = await this.acquireLock(reason);
      if (!lockHeld) return { status: 'SKIPPED_LOCKED' as const, ownerInstanceId: this.ownerInstanceId };
      await this.batch.recoverStaleRuns().catch((e) => this.logger.warn(`Stale run recovery failed: ${String((e as any)?.message || e)}`));
      const contexts = await this.enumerateContexts();
      const results: Array<{ companyId: string; branchId: string; dateKey: string; status: string; runId?: string; attempts?: number; error?: string }> = [];
      for (const ctx of contexts) {
        const renewed = await this.renewLock(`tick:${reason}:${ctx.companyId}:${ctx.branchId}`);
        if (!renewed) {
          this.logger.warn('Scheduler lock lost during tick; stopping to avoid multi-instance overlap.');
          results.push({ companyId: ctx.companyId, branchId: ctx.branchId, dateKey: '', status: 'LOCK_LOST' });
          break;
        }
        let businessTimezone = 'UTC';
        try { businessTimezone = await resolveBusinessTimezone(this.prisma, ctx); } catch (e: any) { this.logger.warn(`Timezone resolve failed for ${ctx.companyId}/${ctx.branchId}: ${String((e as any)?.message || e)}`); continue; }
        const dateKey = previousClosedBusinessDayKey(new Date(), businessTimezone);
        const closed = await this.isBusinessDayClosed(ctx, dateKey, businessTimezone);
        if (!closed.closed) {
          results.push({ companyId: ctx.companyId, branchId: ctx.branchId, dateKey, status: `SKIPPED_${closed.reason || 'NOT_CLOSED'}` });
          continue;
        }
        let attempts = 0;
        let final: any = null;
        let lastError: string | undefined;
        while (attempts < MAX_SCHEDULER_RETRY_ATTEMPTS) {
          attempts += 1;
          try {
            const run = await this.batch.run({
              ctx,
              dateKeys: [dateKey],
              triggerType: 'SCHEDULED',
              clientRequestId: `SCHEDULED:${dateKey}:${ctx.companyId}:${ctx.branchId}`,
            });
            final = run;
            const status = String((run as any).status ?? 'UNKNOWN');
            // Idempotent completed is fine; failed with errors may be retried on next tick by same deterministic request? batch returns existing.
            if (status === 'FAILED' || status === 'COMPLETED_WITH_ERRORS') {
              lastError = status;
              if (attempts < MAX_SCHEDULER_RETRY_ATTEMPTS) {
                await new Promise((r) => setTimeout(r, 250 * attempts));
                continue;
              }
            }
            break;
          } catch (error: any) {
            lastError = String((error as any)?.message || error);
            this.logger.error(`Scheduler branch run failed company=${ctx.companyId} branch=${ctx.branchId} date=${dateKey} attempt=${attempts}: ${lastError}`);
            if (attempts < MAX_SCHEDULER_RETRY_ATTEMPTS) await new Promise((r) => setTimeout(r, 250 * attempts));
          }
        }
        results.push({
          companyId: ctx.companyId,
          branchId: ctx.branchId,
          dateKey,
          status: String((final as any)?.status ?? (lastError ? 'FAILED' : 'UNKNOWN')),
          runId: (final as any)?.id,
          attempts,
          error: lastError,
        });
      }
      this.logger.log(`Scheduler tick ${reason} contexts=${contexts.length} completed owner=${this.ownerInstanceId}.`);
      return { status: 'COMPLETED' as const, contexts: contexts.length, results, ownerInstanceId: this.ownerInstanceId };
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
