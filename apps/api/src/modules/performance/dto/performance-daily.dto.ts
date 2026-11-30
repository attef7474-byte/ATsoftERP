import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import { PERFORMANCE_RECALCULATION_REASONS, PERFORMANCE_RESULT_STATUSES } from '../daily/performance-daily.constants';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export class CalculatePerformanceDailyDto {
  @Matches(DATE) performanceDate!: string;
  @IsOptional() @IsString() @MaxLength(200) operationalPersonId?: string;
  @IsOptional() @IsString() @MaxLength(200) departmentId?: string;
  @IsOptional() @IsString() @MaxLength(200) performanceProfileId?: string;
  @IsOptional() @IsString() @MaxLength(200) clientRequestId?: string;
}

export class RecalculatePerformanceDailyDto {
  @IsString() @MaxLength(200) dailyResultId!: string;
  @IsIn(PERFORMANCE_RECALCULATION_REASONS as any) reason!: string;
  @IsOptional() @IsString() @MaxLength(200) clientRequestId?: string;
}

export class BackfillPerformanceDailyDto {
  @Matches(DATE) dateFrom!: string;
  @Matches(DATE) dateTo!: string;
  @IsIn(PERFORMANCE_RECALCULATION_REASONS as any) reason!: string;
  @IsOptional() @IsString() @MaxLength(200) scope?: string;
  @IsOptional() @IsString() @MaxLength(200) operationalPersonId?: string;
  @IsOptional() @IsString() @MaxLength(200) departmentId?: string;
  @IsOptional() @IsString() @MaxLength(200) performanceProfileId?: string;
  @IsOptional() @IsString() @MaxLength(200) clientRequestId?: string;
}

export class PerformanceDailyQueryDto {
  @IsOptional() @Matches(DATE) performanceDate?: string;
  @IsOptional() @IsString() @MaxLength(200) employeeId?: string;
  @IsOptional() @IsString() @MaxLength(200) departmentId?: string;
  @IsOptional() @IsString() @MaxLength(200) performanceProfileId?: string;
  @IsOptional() @IsIn(PERFORMANCE_RESULT_STATUSES as any) status?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) limit?: number = 50;
}

export class PerformanceRunQueryDto {
  @IsOptional() @Matches(DATE) performanceDate?: string;
  @IsOptional() @IsString() @MaxLength(30) status?: string;
  @IsOptional() @IsString() @MaxLength(30) triggerType?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) limit?: number = 50;
}

export class ScheduledPerformanceDailyDto {
  @IsOptional() @Matches(DATE) performanceDate?: string;
}

export class RetryFailedPerformanceDailyDto {
  @IsString() @MaxLength(200) retryOfRunId!: string;
  @IsOptional() @IsBoolean() retryFailedOnly?: boolean;
}