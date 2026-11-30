import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { ActiveOperationalContext } from '../../../common/operational-context/operational-context.types';
import { DailyPerformanceBatchService } from './daily-performance-batch.service';
import { EmployeeDailyPerformanceCalculator } from './employee-performance-daily-calculator.service';
import { enumerateDates, localDateKey, previousClosedBusinessDayKey, resolveBusinessTimezone } from './performance-daily.util';

@Injectable()
export class PerformanceDailyCommandService {
  constructor(
    private prisma: PrismaService,
    private batch: DailyPerformanceBatchService,
    private calculator: EmployeeDailyPerformanceCalculator,
  ) {}

  calculate(dto: any, ctx: ActiveOperationalContext, userId?: string) {
    return this.batch.run({
      ctx,
      dateKeys: [dto.performanceDate],
      triggerType: 'MANUAL',
      userId,
      operationalPersonId: dto.operationalPersonId,
      departmentId: dto.departmentId,
      performanceProfileId: dto.performanceProfileId,
      clientRequestId: dto.clientRequestId,
    });
  }

  async recalculate(dto: any, ctx: ActiveOperationalContext, userId?: string) {
    const owned = await this.prisma.employeePerformanceDailyResult.findFirst({
      where: { id: dto.dailyResultId, companyId: ctx.companyId, branchId: ctx.branchId },
      select: { id: true, operationalPersonId: true, performanceDate: true, revision: true, isCurrent: true, status: true, businessTimezone: true },
    });
    if (!owned) throw new NotFoundException({ messageKey: 'performance.dailyResultNotFound', message: 'Daily performance result not found in active context' });
    const requestedRevisionWasStale = !owned.isCurrent;
    const businessTimezone = String((owned as any).businessTimezone || '') || await resolveBusinessTimezone(this.prisma, ctx);
    const run = await this.batch.run({
      ctx,
      dateKeys: [localDateKey(owned.performanceDate, businessTimezone)],
      triggerType: 'RECALCULATION',
      userId,
      reason: dto.reason,
      operationalPersonId: owned.operationalPersonId,
      clientRequestId: dto.clientRequestId,
      performanceProfileId: dto.performanceProfileId,
      requestedDailyResultId: dto.dailyResultId,
      requestedRevision: owned.revision,
      requestedRevisionWasStale,
      businessTimezone, // preserve historical timezone/source-window authority
    } as any);
    return { ...(run as any), requestedDailyResultId: dto.dailyResultId, requestedRevision: owned.revision, requestedRevisionWasStale, resolvedToCurrentLogicalIdentity: true };
  }

  async backfill(dto: any, ctx: ActiveOperationalContext, userId?: string) {
    const dateKeys = enumerateDates(dto.dateFrom, dto.dateTo);
    return this.batch.run({
      ctx,
      dateKeys,
      triggerType: 'BACKFILL',
      userId,
      reason: dto.reason,
      operationalPersonId: dto.operationalPersonId,
      departmentId: dto.departmentId,
      performanceProfileId: dto.performanceProfileId,
      clientRequestId: dto.clientRequestId,
    });
  }

  /** P4-FINAL-03: selectively retry only durable failed outcomes from an owned prior run. */
  async retryFailed(dto: any, ctx: ActiveOperationalContext, userId?: string) {
    const owned = await this.prisma.performanceCalculationRun.findFirst({
      where: { id: dto?.retryOfRunId, companyId: ctx.companyId, branchId: ctx.branchId },
      select: { id: true, dateFrom: true, dateTo: true, businessTimezone: true },
    });
    if (!owned) throw new NotFoundException({ messageKey: 'performance.runNotFoundInContext', message: 'Calculation run not found in active context' });
    const businessTimezone = String((owned as any).businessTimezone || '') || await resolveBusinessTimezone(this.prisma, ctx);
    const dateKeys = enumerateDates(localDateKey(owned.dateFrom, businessTimezone), localDateKey(owned.dateTo, businessTimezone));
    return this.batch.run({
      ctx,
      dateKeys,
      triggerType: 'MANUAL',
      userId,
      businessTimezone,
      retryOfRunId: owned.id,
      retryFailedOnly: dto?.retryFailedOnly !== false,
    } as any);
  }

  /** Read-only source-change detection for the daily result detail UI. */
  async sourceStatus(id: string, ctx: ActiveOperationalContext) {
    const owned = await this.prisma.employeePerformanceDailyResult.findFirst({
      where: { id, companyId: ctx.companyId, branchId: ctx.branchId },
      select: { id: true, operationalPersonId: true, performanceDate: true, sourceFingerprint: true, status: true, businessTimezone: true },
    });
    if (!owned) throw new NotFoundException({ messageKey: 'performance.dailyResultNotFound', message: 'Daily performance result not found in active context' });
    const tz = (owned as any).businessTimezone || await resolveBusinessTimezone(this.prisma, ctx);
    const preview = await this.calculator.previewFingerprint(ctx, owned.operationalPersonId, owned.performanceDate, tz);
    return {
      dailyResultId: id,
      storedFingerprint: owned.sourceFingerprint,
      currentFingerprint: preview.fingerprint,
      status: owned.sourceFingerprint === preview.fingerprint ? 'UNCHANGED' : 'SOURCE_CHANGED',
      storedStatus: owned.status,
      currentStatus: preview.status,
      performanceDate: localDateKey(owned.performanceDate, tz),
      businessTimezone: tz,
    };
  }

  /** Capability endpoint for an external scheduler. Disabled unless explicitly enabled in the disposable environment. */
  async scheduled(dto: any, ctx: ActiveOperationalContext, userId?: string) {
    if (process.env.PERFORMANCE_DAILY_SCHEDULER_ENABLED !== 'true') {
      throw new ForbiddenException({ messageKey: 'performance.schedulerDisabled', message: 'Daily scheduler is not enabled in this environment' });
    }
    const businessTimezone = await resolveBusinessTimezone(this.prisma, ctx);
    return this.batch.run({
      ctx,
      dateKeys: [dto?.performanceDate || previousClosedBusinessDayKey(new Date(), businessTimezone)],
      triggerType: 'SCHEDULED',
      userId,
    });
  }
}