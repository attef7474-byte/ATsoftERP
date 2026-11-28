import { Type } from 'class-transformer';
import {
  ArrayMaxSize, IsArray, IsBoolean, IsDefined, IsIn, IsInt, IsOptional, IsString, Matches,
  Max, MaxLength, Min, ValidateNested,
} from 'class-validator';

export const FIELD_KINDS = ['DECIMAL', 'INTEGER', 'TEXT', 'BOOLEAN', 'SELECT', 'MULTI_SELECT', 'DATE', 'TIME', 'DATETIME'] as const;
export const CONDITIONS = ['PRODUCT', 'NO_PRODUCT', 'RUN', 'NO_RUN'] as const;
export const RECORD_STATUSES = ['DRAFT', 'SUBMITTED', 'APPROVED', 'LOCKED', 'RETURNED', 'REJECTED'] as const;
export const COUNTER_KINDS = ['PRODUCTION', 'DURATION', 'ENERGY', 'FUEL', 'OTHER'] as const;
export const COUNTER_MODES = ['CUMULATIVE', 'INTERVAL'] as const;
export const QUALITY_RESULTS = ['PASS', 'FAIL', 'GOOD', 'ACCEPTABLE', 'POOR'] as const;
const CODE = /^[A-Z][A-Z0-9_]{0,47}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const NUMBER = /^-?\d{1,16}(?:\.\d{1,8})?$/;

export class NamedDto {
  @Matches(CODE) code!: string;
  @IsString() @MaxLength(160) nameAr!: string;
  @IsString() @MaxLength(160) nameEn!: string;
  @IsOptional() @IsInt() @Min(0) @Max(10000) displayOrder?: number;
}

export class OptionDto extends NamedDto {
  @IsOptional() @IsBoolean() enabled?: boolean;
}

export class FieldDto extends NamedDto {
  @IsIn(FIELD_KINDS) kind!: typeof FIELD_KINDS[number];
  @IsOptional() @IsString() @MaxLength(64) unitId?: string | null;
  @IsOptional() @IsString() @MaxLength(1000) description?: string | null;
  @IsOptional() @IsString() @MaxLength(400) helpAr?: string | null;
  @IsOptional() @IsString() @MaxLength(400) helpEn?: string | null;
  @IsOptional() @IsBoolean() required?: boolean;
  @IsOptional() @IsBoolean() enabled?: boolean;
  @IsOptional() @IsBoolean() isQuality?: boolean;
  @IsOptional() @IsBoolean() exceptionRequired?: boolean;
  @IsOptional() @IsIn(CONDITIONS) condition?: typeof CONDITIONS[number] | null;
  @IsOptional() @Matches(NUMBER) hardMin?: string | null;
  @IsOptional() @Matches(NUMBER) hardMax?: string | null;
  @IsOptional() @Matches(NUMBER) normalMin?: string | null;
  @IsOptional() @Matches(NUMBER) normalMax?: string | null;
  @IsOptional() @IsInt() @Min(0) @Max(8) precision?: number;
  @IsOptional() @IsInt() @Min(1) @Max(2000) textLength?: number;
  @IsOptional() defaultValue?: unknown;
  @IsOptional() @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => OptionDto)
  options?: OptionDto[];
}

export class SectionDto extends OptionDto {
  @IsOptional() @IsIn(CONDITIONS) condition?: typeof CONDITIONS[number] | null;
  @IsArray() @ArrayMaxSize(80) @ValidateNested({ each: true }) @Type(() => FieldDto) fields!: FieldDto[];
}

export class CounterDto extends NamedDto {
  @IsString() @MaxLength(64) unitId!: string;
  @IsIn(COUNTER_KINDS) kind!: typeof COUNTER_KINDS[number];
  @IsIn(COUNTER_MODES) mode!: typeof COUNTER_MODES[number];
  @IsOptional() @IsInt() @Min(0) @Max(8) precision?: number;
  @IsOptional() @IsBoolean() allowReset?: boolean;
  @IsOptional() @Matches(NUMBER) rolloverAt?: string | null;
  @IsOptional() @Matches(CODE) ceilingCode?: string | null;
}

export class VersionDto {
  @IsString() @MaxLength(160) nameAr!: string;
  @IsString() @MaxLength(160) nameEn!: string;
  @IsOptional() @IsString() @MaxLength(1000) description?: string | null;
  @IsString() @MaxLength(64) categoryId!: string;
  @IsOptional() @IsString() @MaxLength(64) machineId?: string | null;
  @IsOptional() @IsString() @MaxLength(64) lineId?: string | null;
  @IsOptional() @IsString() @MaxLength(64) machineCategoryId?: string | null;
  @IsOptional() @IsString() @MaxLength(64) departmentId?: string | null;
  @Matches(DATE) effectiveFrom!: string;
  @IsOptional() @Matches(DATE) effectiveTo?: string | null;
  @IsOptional() @IsInt() @Min(0) @Max(10000) displayOrder?: number;
  @IsArray() @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => SectionDto) sections!: SectionDto[];
  @IsOptional() @IsArray() @ArrayMaxSize(30) @ValidateNested({ each: true }) @Type(() => CounterDto)
  counters?: CounterDto[];
}

export class CreateTemplateDto extends VersionDto {
  @Matches(CODE) code!: string;
}

export class UpdateVersionDto extends VersionDto {
  @IsInt() @Min(0) lockVersion!: number;
}

export class VersionActionDto {
  @IsInt() @Min(0) lockVersion!: number;
  @IsOptional() @IsString() @MaxLength(64) supersedesVersionId?: string;
  @IsOptional() @Matches(DATE) effectiveTo?: string;
  @IsOptional() @IsString() @MaxLength(1000) reason?: string;
}

export class PageDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(10000) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
  @IsOptional() @IsString() @MaxLength(100) search?: string;
}

export class ResolveContextDto {
  @IsString() @MaxLength(64) categoryId!: string;
  @IsOptional() @IsString() @MaxLength(64) machineId?: string | null;
  @IsOptional() @IsString() @MaxLength(64) lineId?: string | null;
  @IsOptional() @IsString() @MaxLength(64) departmentId?: string | null;
  @IsOptional() @IsString() @MaxLength(64) runId?: string | null;
  @IsOptional() @IsString() @MaxLength(64) productId?: string | null;
  @IsOptional() @IsString() @MaxLength(64) shiftId?: string | null;
  @IsOptional() @IsString() @MaxLength(64) operatorId?: string | null;
  @IsOptional() @IsString() @MaxLength(40) observedAt?: string;
}

export class ReadingDto {
  @Matches(CODE) code!: string;
  @IsDefined() value!: unknown;
  @IsOptional() @IsString() @MaxLength(1000) exceptionReason?: string;
  @IsOptional() @IsIn(QUALITY_RESULTS) result?: string;
  @IsOptional() @IsString() @MaxLength(40) observedAt?: string;
  @IsOptional() @IsString() @MaxLength(64) inspectionId?: string;
}

export class MaterialDto {
  @IsString() @MaxLength(64) productId!: string;
  @IsString() @MaxLength(64) unitId!: string;
  @Matches(NUMBER) quantity!: string;
  @IsOptional() @IsIn(QUALITY_RESULTS) quality?: string;
  @IsOptional() @IsString() @MaxLength(80) lot?: string;
  @IsOptional() @IsString() @MaxLength(80) batch?: string;
  @IsOptional() @IsString() @MaxLength(64) issueLineId?: string;
  @IsOptional() @IsString() @MaxLength(64) generalIssueLineId?: string;
  @IsOptional() @IsString() @MaxLength(1000) notes?: string;
}

export class DowntimeDto {
  @IsString() @MaxLength(40) startedAt!: string;
  @IsOptional() @IsString() @MaxLength(40) endedAt?: string;
  @IsString() @MaxLength(64) reasonId!: string;
  @IsOptional() @IsString() @MaxLength(64) machineId?: string;
  @IsOptional() @IsString() @MaxLength(64) logId?: string;
  @IsOptional() @IsString() @MaxLength(64) segmentId?: string;
  @IsOptional() @IsString() @MaxLength(64) maintenanceRequestId?: string;
  @IsOptional() @IsString() @MaxLength(1000) notes?: string;
}

export class CounterReadingDto {
  @Matches(CODE) code!: string;
  @IsOptional() @Matches(NUMBER) opening?: string;
  @Matches(NUMBER) closing!: string;
  @IsOptional() @IsString() @MaxLength(40) openedAt?: string;
  @IsOptional() @IsString() @MaxLength(40) closedAt?: string;
  @IsOptional() @IsIn(['RESET', 'ROLLOVER']) exception?: string;
  @IsOptional() @IsString() @MaxLength(1000) exceptionReason?: string;
  @IsOptional() @IsString() @MaxLength(64) outputEventId?: string;
}

export class RecordContentDto {
  @IsOptional() @IsString() @MaxLength(80) batch?: string | null;
  @IsOptional() @IsString() @MaxLength(2000) notes?: string | null;
  @IsArray() @ArrayMaxSize(120) @ValidateNested({ each: true }) @Type(() => ReadingDto) values!: ReadingDto[];
  @IsOptional() @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => MaterialDto)
  materials?: MaterialDto[];
  @IsOptional() @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => DowntimeDto)
  downtime?: DowntimeDto[];
  @IsOptional() @IsArray() @ArrayMaxSize(30) @ValidateNested({ each: true }) @Type(() => CounterReadingDto)
  readings?: CounterReadingDto[];
}

export class CreateRecordDto extends RecordContentDto {
  @ValidateNested() @IsDefined() @Type(() => ResolveContextDto) context!: ResolveContextDto;
  @IsString() @MaxLength(64) versionId!: string;
  @Matches(/^[A-Za-z0-9_.:-]{12,100}$/) requestId!: string;
}

export class UpdateRecordDto extends RecordContentDto {
  @IsInt() @Min(0) lockVersion!: number;
}

export class RecordActionDto {
  @IsInt() @Min(0) lockVersion!: number;
  @IsOptional() @IsString() @MaxLength(1000) reason?: string;
}

export class CopyRecordDto {
  @ValidateNested() @IsDefined() @Type(() => ResolveContextDto) context!: ResolveContextDto;
  @IsString() @MaxLength(64) versionId!: string;
  @Matches(/^[A-Za-z0-9_.:-]{12,100}$/) requestId!: string;
  @IsOptional() @IsBoolean() acknowledgeOmissions?: boolean;
}

export class RecordQueryDto extends PageDto {
  @IsOptional() @Matches(DATE) from?: string;
  @IsOptional() @Matches(DATE) to?: string;
  @IsOptional() @Matches(DATE) productionDate?: string;
  @IsOptional() @IsIn(RECORD_STATUSES) status?: typeof RECORD_STATUSES[number];
  @IsOptional() @IsString() @MaxLength(64) branchId?: string;
  @IsOptional() @IsString() @MaxLength(64) departmentId?: string;
  @IsOptional() @IsString() @MaxLength(64) categoryId?: string;
  @IsOptional() @IsString() @MaxLength(64) machineId?: string;
  @IsOptional() @IsString() @MaxLength(64) lineId?: string;
  @IsOptional() @IsString() @MaxLength(64) productId?: string;
  @IsOptional() @IsString() @MaxLength(64) shiftId?: string;
  @IsOptional() @IsString() @MaxLength(64) operatorId?: string;
  @IsOptional() @IsString() @MaxLength(64) recorderId?: string;
  @IsOptional() @IsString() @MaxLength(64) templateId?: string;
  @IsOptional() @IsString() @MaxLength(64) versionId?: string;
}
