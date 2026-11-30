-- Performance Phase 4: additive daily result, KPI snapshot, evidence reference, and calculation run authorities.
-- No existing table/data mutation. No historical backfill. No score import. No aggregation or ranking.
-- Recovery: roll back application; retain additive structures/data. Never edit an applied migration.
SET QUOTED_IDENTIFIER ON;
SET XACT_ABORT ON;
BEGIN TRY

BEGIN TRAN;

-- CreateTable
CREATE TABLE [dbo].[performance_calculation_runs] (
    [id] NVARCHAR(200) NOT NULL,
    [companyId] NVARCHAR(1000) NOT NULL,
    [branchId] NVARCHAR(1000) NOT NULL,
    [requestKeyHash] NVARCHAR(128) NOT NULL,
    [clientRequestId] NVARCHAR(300) NOT NULL,
    [clientRequestHash] NVARCHAR(128) NOT NULL,
    [periodType] NVARCHAR(20) NOT NULL CONSTRAINT [performance_calculation_runs_periodType_df] DEFAULT 'DAILY',
    [performanceDate] DATETIME2 NOT NULL,
    [dateFrom] DATETIME2 NOT NULL,
    [dateTo] DATETIME2 NOT NULL,
    [businessTimezone] NVARCHAR(100) NOT NULL CONSTRAINT [performance_calculation_runs_businessTimezone_df] DEFAULT 'UTC',
    [status] NVARCHAR(30) NOT NULL CONSTRAINT [performance_calculation_runs_status_df] DEFAULT 'PENDING',
    [triggerType] NVARCHAR(30) NOT NULL,
    [triggeredByUserId] NVARCHAR(1000),
    [engineVersion] NVARCHAR(100) NOT NULL,
    [startedAt] DATETIME2,
    [completedAt] DATETIME2,
    [ownerInstanceId] NVARCHAR(200),
    [claimToken] NVARCHAR(128),
    [heartbeatAt] DATETIME2,
    [recoveredAt] DATETIME2,
    [recoveryReason] NVARCHAR(4000),
    [eligibleEmployees] INT NOT NULL CONSTRAINT [performance_calculation_runs_eligibleEmployees_df] DEFAULT 0,
    [calculated] INT NOT NULL CONSTRAINT [performance_calculation_runs_calculated_df] DEFAULT 0,
    [incomplete] INT NOT NULL CONSTRAINT [performance_calculation_runs_incomplete_df] DEFAULT 0,
    [notApplicable] INT NOT NULL CONSTRAINT [performance_calculation_runs_notApplicable_df] DEFAULT 0,
    [failed] INT NOT NULL CONSTRAINT [performance_calculation_runs_failed_df] DEFAULT 0,
    [unchanged] INT NOT NULL CONSTRAINT [performance_calculation_runs_unchanged_df] DEFAULT 0,
    [sourceChanged] INT NOT NULL CONSTRAINT [performance_calculation_runs_sourceChanged_df] DEFAULT 0,
    [errorSummary] NVARCHAR(4000),
    [metadataJson] NVARCHAR(4000),
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [performance_calculation_runs_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    CONSTRAINT [performance_calculation_runs_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [p4_run_request_uq] UNIQUE NONCLUSTERED ([requestKeyHash]),
    CONSTRAINT [p4_run_client_request_uq] UNIQUE NONCLUSTERED ([clientRequestHash])
);

-- CreateTable
CREATE TABLE [dbo].[employee_performance_daily_results] (
    [id] NVARCHAR(200) NOT NULL,
    [companyId] NVARCHAR(1000) NOT NULL,
    [branchId] NVARCHAR(1000) NOT NULL,
    [operationalPersonId] NVARCHAR(1000) NOT NULL,
    [performanceDate] DATETIME2 NOT NULL,
    [evaluationContextKey] NVARCHAR(100) NOT NULL CONSTRAINT [employee_performance_daily_results_evaluationContextKey_df] DEFAULT 'DAILY',
    [identityHash] NVARCHAR(128) NOT NULL,
    [revision] INT NOT NULL CONSTRAINT [employee_performance_daily_results_revision_df] DEFAULT 1,
    [isCurrent] BIT NOT NULL CONSTRAINT [employee_performance_daily_results_isCurrent_df] DEFAULT 1,
    [status] NVARCHAR(30) NOT NULL,
    [statusReason] NVARCHAR(100),
    [configurationCoverageStatus] NVARCHAR(50),
    [performanceProfileId] NVARCHAR(1000),
    [performanceProfileCodeSnapshot] NVARCHAR(100),
    [performanceProfileNameSnapshot] NVARCHAR(200),
    [assignmentSnapshot] NVARCHAR(300),
    [supervisorNameSnapshot] NVARCHAR(200),
    [supervisorCodeSnapshot] NVARCHAR(100),
    [calculationRunId] NVARCHAR(200) NOT NULL,
    [engineVersion] NVARCHAR(100) NOT NULL,
    [calculationVersion] NVARCHAR(100) NOT NULL,
    [weightedScore] DECIMAL(9,4),
    [completenessPercent] DECIMAL(7,4) NOT NULL CONSTRAINT [employee_performance_daily_results_completenessPercent_df] DEFAULT 0,
    [requiredKpiCount] INT NOT NULL CONSTRAINT [employee_performance_daily_results_requiredKpiCount_df] DEFAULT 0,
    [calculatedKpiCount] INT NOT NULL CONSTRAINT [employee_performance_daily_results_calculatedKpiCount_df] DEFAULT 0,
    [missingKpiCount] INT NOT NULL CONSTRAINT [employee_performance_daily_results_missingKpiCount_df] DEFAULT 0,
    [informationalKpiCount] INT NOT NULL CONSTRAINT [employee_performance_daily_results_informationalKpiCount_df] DEFAULT 0,
    [totalEvidenceCount] INT NOT NULL CONSTRAINT [employee_performance_daily_results_totalEvidenceCount_df] DEFAULT 0,
    [exclusionCount] INT NOT NULL CONSTRAINT [employee_performance_daily_results_exclusionCount_df] DEFAULT 0,
    [calculatedAt] DATETIME2 NOT NULL,
    [calculatedByType] NVARCHAR(30) NOT NULL,
    [calculatedByUserId] NVARCHAR(1000),
    [businessTimezone] NVARCHAR(100) NOT NULL CONSTRAINT [employee_performance_daily_results_businessTimezone_df] DEFAULT 'UTC',
    [sourceWindowStart] DATETIME2 NOT NULL,
    [sourceWindowEnd] DATETIME2 NOT NULL,
    [sourceFingerprint] NVARCHAR(128) NOT NULL,
    [recalculationReason] NVARCHAR(100),
    [supersedesId] NVARCHAR(200),
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [employee_performance_daily_results_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    CONSTRAINT [employee_performance_daily_results_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [p4_daily_revision_uq] UNIQUE NONCLUSTERED ([identityHash],[revision])
);

-- CreateTable
CREATE TABLE [dbo].[employee_performance_daily_kpi_results] (
    [id] NVARCHAR(200) NOT NULL,
    [dailyResultId] NVARCHAR(200) NOT NULL,
    [companyId] NVARCHAR(1000) NOT NULL,
    [kpiDefinitionId] NVARCHAR(1000) NOT NULL,
    [kpiCodeSnapshot] NVARCHAR(100) NOT NULL,
    [kpiNameSnapshot] NVARCHAR(200) NOT NULL,
    [kpiNameArSnapshot] NVARCHAR(200),
    [kpiNameEnSnapshot] NVARCHAR(200),
    [domainSnapshot] NVARCHAR(50),
    [measurementUnitSnapshot] NVARCHAR(30),
    [directionSnapshot] NVARCHAR(30),
    [rawStatus] NVARCHAR(50) NOT NULL,
    [rawValue] DECIMAL(20,6),
    [numerator] DECIMAL(20,6),
    [denominator] DECIMAL(20,6),
    [targetSnapshotJson] NVARCHAR(4000),
    [targetResolutionJson] NVARCHAR(4000),
    [scoringRuleSnapshotJson] NVARCHAR(4000),
    [scoringModeSnapshot] NVARCHAR(40),
    [ruleRevisionSnapshot] INT,
    [weightPercent] DECIMAL(7,4) NOT NULL,
    [isRequired] BIT NOT NULL CONSTRAINT [employee_performance_daily_kpi_results_isRequired_df] DEFAULT 0,
    [isInformational] BIT NOT NULL CONSTRAINT [employee_performance_daily_kpi_results_isInformational_df] DEFAULT 0,
    [score] DECIMAL(9,4),
    [scoreStatus] NVARCHAR(50) NOT NULL,
    [weightedContribution] DECIMAL(9,6),
    [evidenceCount] INT NOT NULL CONSTRAINT [employee_performance_daily_kpi_results_evidenceCount_df] DEFAULT 0,
    [exclusionCount] INT NOT NULL CONSTRAINT [employee_performance_daily_kpi_results_exclusionCount_df] DEFAULT 0,
    [exclusionReasonsJson] NVARCHAR(4000),
    [explanation] NVARCHAR(4000),
    [rawExplanation] NVARCHAR(4000),
    [rawCalculationVersion] NVARCHAR(50),
    [versionsJson] NVARCHAR(2000),
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [employee_performance_daily_kpi_results_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [employee_performance_daily_kpi_results_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [p4_daily_kpi_uq] UNIQUE NONCLUSTERED ([dailyResultId],[kpiDefinitionId])
);

-- CreateTable
CREATE TABLE [dbo].[performance_evidence_references] (
    [id] NVARCHAR(200) NOT NULL,
    [dailyKpiResultId] NVARCHAR(200) NOT NULL,
    [dailyResultId] NVARCHAR(200) NOT NULL,
    [companyId] NVARCHAR(1000) NOT NULL,
    [sourceType] NVARCHAR(100) NOT NULL,
    [sourceId] NVARCHAR(1000) NOT NULL,
    [sourceNumber] NVARCHAR(200),
    [occurredAt] DATETIME2,
    [contributionType] NVARCHAR(100),
    [contributionValueJson] NVARCHAR(2000),
    [contextJson] NVARCHAR(2000),
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [performance_evidence_references_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [performance_evidence_references_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateIndex
CREATE NONCLUSTERED INDEX [p4_run_scope_ix] ON [dbo].[performance_calculation_runs]([companyId], [branchId], [performanceDate]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [p4_run_status_ix] ON [dbo].[performance_calculation_runs]([companyId], [branchId], [status], [createdAt]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [p4_daily_scope_ix] ON [dbo].[employee_performance_daily_results]([companyId], [branchId], [performanceDate], [status]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [p4_daily_employee_ix] ON [dbo].[employee_performance_daily_results]([companyId], [branchId], [operationalPersonId], [performanceDate]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [p4_daily_run_ix] ON [dbo].[employee_performance_daily_results]([calculationRunId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [p4_daily_current_ix] ON [dbo].[employee_performance_daily_results]([isCurrent], [performanceDate]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [p4_daily_kpi_lookup_ix] ON [dbo].[employee_performance_daily_kpi_results]([companyId], [kpiDefinitionId], [rawStatus]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [p4_evidence_kpi_ix] ON [dbo].[performance_evidence_references]([dailyKpiResultId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [p4_evidence_daily_ix] ON [dbo].[performance_evidence_references]([dailyResultId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [p4_evidence_source_ix] ON [dbo].[performance_evidence_references]([companyId], [sourceType], [sourceId]);

-- AddForeignKey
ALTER TABLE [dbo].[performance_calculation_runs] ADD CONSTRAINT [performance_calculation_runs_companyId_fkey] FOREIGN KEY ([companyId]) REFERENCES [dbo].[companies]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[performance_calculation_runs] ADD CONSTRAINT [performance_calculation_runs_branchId_fkey] FOREIGN KEY ([branchId]) REFERENCES [dbo].[branches]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[employee_performance_daily_results] ADD CONSTRAINT [employee_performance_daily_results_companyId_fkey] FOREIGN KEY ([companyId]) REFERENCES [dbo].[companies]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[employee_performance_daily_results] ADD CONSTRAINT [employee_performance_daily_results_branchId_fkey] FOREIGN KEY ([branchId]) REFERENCES [dbo].[branches]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[employee_performance_daily_results] ADD CONSTRAINT [employee_performance_daily_results_operationalPersonId_fkey] FOREIGN KEY ([operationalPersonId]) REFERENCES [dbo].[operational_people]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[employee_performance_daily_results] ADD CONSTRAINT [employee_performance_daily_results_performanceProfileId_fkey] FOREIGN KEY ([performanceProfileId]) REFERENCES [dbo].[performance_profiles]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[employee_performance_daily_results] ADD CONSTRAINT [employee_performance_daily_results_calculationRunId_fkey] FOREIGN KEY ([calculationRunId]) REFERENCES [dbo].[performance_calculation_runs]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[employee_performance_daily_results] ADD CONSTRAINT [employee_performance_daily_results_supersedesId_fkey] FOREIGN KEY ([supersedesId]) REFERENCES [dbo].[employee_performance_daily_results]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[employee_performance_daily_kpi_results] ADD CONSTRAINT [employee_performance_daily_kpi_results_dailyResultId_fkey] FOREIGN KEY ([dailyResultId]) REFERENCES [dbo].[employee_performance_daily_results]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[employee_performance_daily_kpi_results] ADD CONSTRAINT [employee_performance_daily_kpi_results_kpiDefinitionId_fkey] FOREIGN KEY ([kpiDefinitionId]) REFERENCES [dbo].[performance_kpi_definitions]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[performance_evidence_references] ADD CONSTRAINT [performance_evidence_references_dailyKpiResultId_fkey] FOREIGN KEY ([dailyKpiResultId]) REFERENCES [dbo].[employee_performance_daily_kpi_results]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[performance_evidence_references] ADD CONSTRAINT [performance_evidence_references_dailyResultId_fkey] FOREIGN KEY ([dailyResultId]) REFERENCES [dbo].[employee_performance_daily_results]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;


-- Scheduler DB-backed lease lock (global scope; multi-instance safety). Additive Phase 4 hardening.
CREATE TABLE [dbo].[performance_scheduler_locks] (
    [id] NVARCHAR(200) NOT NULL,
    [lockKey] NVARCHAR(200) NOT NULL,
    [ownerToken] NVARCHAR(128),
    [ownerInstanceId] NVARCHAR(200),
    [leaseUntil] DATETIME2,
    [heartbeatAt] DATETIME2,
    [reason] NVARCHAR(200),
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [performance_scheduler_locks_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    CONSTRAINT [performance_scheduler_locks_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [performance_scheduler_locks_lockKey_uq] UNIQUE NONCLUSTERED ([lockKey])
);

CREATE NONCLUSTERED INDEX [p4_sched_lock_lease_ix] ON [dbo].[performance_scheduler_locks]([leaseUntil]);

-- Exactly one current revision per employee/day/business context.
CREATE UNIQUE INDEX [p4_daily_current_uq]
ON [dbo].[employee_performance_daily_results] ([identityHash])
WHERE [isCurrent] = 1;
COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
