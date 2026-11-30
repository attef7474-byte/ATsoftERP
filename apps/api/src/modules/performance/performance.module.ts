import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { ProductionAnalyticsModule } from '../factory/production-analytics/production-analytics.module';
import { PerformanceProfilesService } from './profiles/performance-profiles.service';
import { PerformanceProfilesController } from './profiles/performance-profiles.controller';
import { PerformanceProfileMappingsService } from './mappings/performance-profile-mappings.service';
import { PerformanceProfileMappingsController } from './mappings/performance-profile-mappings.controller';
import { PerformanceContextService } from './context/performance-context.service';
import { PerformanceContextController } from './context/performance-context.controller';
import { PerformanceCoverageService } from './coverage/performance-coverage.service';
import { PerformanceCoverageController } from './coverage/performance-coverage.controller';
import { PerformanceKpisService } from './kpis/performance-kpis.service';
import { PerformanceKpisController } from './kpis/performance-kpis.controller';
import { PerformanceKpiEligibilityService } from './kpi-eligibility/performance-kpi-eligibility.service';
import { PerformanceKpiEligibilityController } from './kpi-eligibility/performance-kpi-eligibility.controller';
import { PerformanceKpiPreviewService } from './kpi-preview/performance-kpi-preview.service';
import { PerformanceKpiPreviewController } from './kpi-preview/performance-kpi-preview.controller';
import { PerformanceKpiCoverageService } from './kpi-coverage/performance-kpi-coverage.service';
import { PerformanceKpiCoverageController } from './kpi-coverage/performance-kpi-coverage.controller';
import { PerformanceScoringService } from './scoring/performance-scoring.service';
import { PerformanceScoringController } from './scoring/performance-scoring.controller';
import { PerformanceDailyController } from './daily/performance-daily.controller';
import { PerformanceDailyReadService } from './daily/performance-daily-read.service';
import { PerformanceDailyCommandService } from './daily/performance-daily-command.service';
import { EmployeeDailyPerformanceCalculator } from './daily/employee-performance-daily-calculator.service';
import { DailyPerformanceBatchService } from './daily/daily-performance-batch.service';
import { PerformanceDailySchedulerService } from './daily/performance-daily-scheduler.service';

@Module({
  imports: [AuditModule, ProductionAnalyticsModule],
  controllers: [
    PerformanceProfilesController,
    PerformanceProfileMappingsController,
    PerformanceContextController,
    PerformanceCoverageController,
    PerformanceKpiCoverageController,
    PerformanceKpiPreviewController,
    PerformanceKpisController,
    PerformanceKpiEligibilityController,
    PerformanceScoringController,
    PerformanceDailyController,
  ],
  providers: [
    PerformanceProfilesService,
    PerformanceProfileMappingsService,
    PerformanceContextService,
    PerformanceCoverageService,
    PerformanceKpisService,
    PerformanceKpiEligibilityService,
    PerformanceKpiPreviewService,
    PerformanceKpiCoverageService,
    PerformanceScoringService,
    EmployeeDailyPerformanceCalculator,
    DailyPerformanceBatchService,
    PerformanceDailyCommandService,
    PerformanceDailyReadService,
    PerformanceDailySchedulerService,
  ],
  exports: [PerformanceContextService, PerformanceKpiPreviewService, PerformanceScoringService],
})
export class PerformanceModule {}
