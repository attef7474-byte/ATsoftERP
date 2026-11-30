import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../auth/guards/permissions.guard';
import { Permissions } from '../../auth/decorators/permissions.decorator';
import { CurrentActiveContext } from '../../../common/operational-context/current-active-context.decorator';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { ActiveOperationalContext } from '../../../common/operational-context/operational-context.types';
import {
  BackfillPerformanceDailyDto,
  CalculatePerformanceDailyDto,
  PerformanceDailyQueryDto,
  PerformanceRunQueryDto,
  RecalculatePerformanceDailyDto,
  RetryFailedPerformanceDailyDto,
  ScheduledPerformanceDailyDto,
} from '../dto/performance-daily.dto';
import { PerformanceDailyCommandService } from './performance-daily-command.service';
import { PerformanceDailyReadService } from './performance-daily-read.service';

@ApiTags('performance-daily')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionsGuard)
@Controller({ path: 'performance', version: '1' })
export class PerformanceDailyController {
  constructor(
    private readonly read: PerformanceDailyReadService,
    private readonly commands: PerformanceDailyCommandService,
  ) {}

  @Get('daily')
  @Permissions('performance-result:read')
  @ApiOperation({ summary: 'List current daily performance results' })
  list(@Query() query: PerformanceDailyQueryDto, @CurrentActiveContext() ctx: ActiveOperationalContext) {
    return this.read.list(query, ctx);
  }

  @Get('daily/:id')
  @Permissions('performance-result:read')
  @ApiOperation({ summary: 'Daily performance result detail' })
  detail(@Param('id') id: string, @CurrentActiveContext() ctx: ActiveOperationalContext) {
    return this.read.detail(id, ctx);
  }

  @Get('daily/:id/kpis')
  @Permissions('performance-result:read')
  @ApiOperation({ summary: 'KPI snapshot breakdown for a daily result' })
  kpis(@Param('id') id: string, @CurrentActiveContext() ctx: ActiveOperationalContext) {
    return this.read.kpis(id, ctx);
  }

  @Get('daily/:id/evidence')
  @Permissions('performance-evidence:read')
  @ApiOperation({ summary: 'Evidence references for a daily result' })
  evidence(@Param('id') id: string, @CurrentActiveContext() ctx: ActiveOperationalContext) {
    return this.read.evidence(id, ctx);
  }

  @Get('daily/:id/source-status')
  @Permissions('performance-result:read')
  @ApiOperation({ summary: 'Read-only check whether source evidence changed since the stored result' })
  sourceStatus(@Param('id') id: string, @CurrentActiveContext() ctx: ActiveOperationalContext) {
    return this.commands.sourceStatus(id, ctx);
  }

  @Get('daily/:id/revisions')
  @Permissions('performance-result:read')
  @ApiOperation({ summary: 'Revision history for a daily result' })
  revisions(@Param('id') id: string, @CurrentActiveContext() ctx: ActiveOperationalContext) {
    return this.read.revisions(id, ctx);
  }

  @Get('coverage/daily')
  @Permissions('performance-result:read')
  @ApiOperation({ summary: 'Daily calculation coverage summary' })
  coverage(@Query() query: PerformanceDailyQueryDto, @CurrentActiveContext() ctx: ActiveOperationalContext) {
    return this.read.coverage(query, ctx);
  }

  @Get('calculation-runs')
  @Permissions('performance-run:read')
  @ApiOperation({ summary: 'List performance calculation runs' })
  runs(@Query() query: PerformanceRunQueryDto, @CurrentActiveContext() ctx: ActiveOperationalContext) {
    return this.read.runs(query, ctx);
  }

  @Get('calculation-runs/:id')
  @Permissions('performance-run:read')
  @ApiOperation({ summary: 'Calculation run detail' })
  runDetail(@Param('id') id: string, @CurrentActiveContext() ctx: ActiveOperationalContext) {
    return this.read.runDetail(id, ctx);
  }

  @Post('calculate/daily')
  @Permissions('performance-run:execute')
  @ApiOperation({ summary: 'Calculate daily performance for an authorized scope' })
  calculate(
    @Body() dto: CalculatePerformanceDailyDto,
    @CurrentActiveContext() ctx: ActiveOperationalContext,
    @CurrentUser('id') userId: string,
  ) {
    return this.commands.calculate(dto, ctx, userId);
  }

  @Post('recalculate/daily')
  @Permissions('performance-recalculate:execute')
  @ApiOperation({ summary: 'Create a controlled new revision of an owned daily result' })
  recalculate(
    @Body() dto: RecalculatePerformanceDailyDto,
    @CurrentActiveContext() ctx: ActiveOperationalContext,
    @CurrentUser('id') userId: string,
  ) {
    return this.commands.recalculate(dto, ctx, userId);
  }

  @Post('backfill/daily')
  @Permissions('performance-backfill:execute')
  @ApiOperation({ summary: 'Backfill a bounded daily date range' })
  backfill(
    @Body() dto: BackfillPerformanceDailyDto,
    @CurrentActiveContext() ctx: ActiveOperationalContext,
    @CurrentUser('id') userId: string,
  ) {
    return this.commands.backfill(dto, ctx, userId);
  }

  @Post('retry-failed/daily')
  @Permissions('performance-run:execute')
  @ApiOperation({ summary: 'Retry only failed employee outcomes from an owned calculation run' })
  retryFailed(
    @Body() dto: RetryFailedPerformanceDailyDto,
    @CurrentActiveContext() ctx: ActiveOperationalContext,
    @CurrentUser('id') userId: string,
  ) {
    return this.commands.retryFailed(dto, ctx, userId);
  }

  @Post('calculate/scheduled')
  @Permissions('performance-schedule:execute')
  @ApiOperation({ summary: 'Scheduler capability; disabled unless explicitly enabled' })
  scheduled(
    @Body() dto: ScheduledPerformanceDailyDto,
    @CurrentActiveContext() ctx: ActiveOperationalContext,
    @CurrentUser('id') userId: string,
  ) {
    return this.commands.scheduled(dto, ctx, userId);
  }
}