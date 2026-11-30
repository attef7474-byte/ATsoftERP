-- P4-FINAL corrective hardening: additive bounded evidence staging, exact retry lineage,
-- per-employee outcomes, scheduler closure decisions, and SQL Server snapshot isolation.
-- No existing table is altered, dropped, backfilled, or reset.

SET QUOTED_IDENTIFIER ON;
SET XACT_ABORT ON;
BEGIN TRY

-- SQL Server row-versioning snapshot isolation is required for a single consistent source
-- snapshot across employee/history, eligibility, configuration, and raw records. Fail closed
-- before any table DDL when the executing principal cannot enable it, so a permission error
-- cannot leave committed tables behind with an unrecorded migration state.
IF HAS_PERMS_BY_NAME(DB_NAME(), 'DATABASE', 'ALTER') = 0
    THROW 52001, 'P4 hardening migration requires ALTER permission to enable ALLOW_SNAPSHOT_ISOLATION.', 1;

-- Database-scoped DDL must run outside the CREATE TABLE transaction.
DECLARE @setSnapshot nvarchar(max) = N'ALTER DATABASE ' + QUOTENAME(DB_NAME()) + N' SET ALLOW_SNAPSHOT_ISOLATION ON';
EXEC sp_executesql @setSnapshot;

-- ALLOW_SNAPSHOT_ISOLATION can transition asynchronously while other sessions are active.
DECLARE @snapshotWait int = 0;
WHILE @snapshotWait < 30 AND (SELECT snapshot_isolation_state FROM sys.databases WHERE database_id = DB_ID()) <> 1
BEGIN
    WAITFOR DELAY '00:00:01';
    SET @snapshotWait = @snapshotWait + 1;
END
IF (SELECT snapshot_isolation_state FROM sys.databases WHERE database_id = DB_ID()) <> 1
    THROW 52002, 'P4 hardening migration could not confirm ALLOW_SNAPSHOT_ISOLATION = ON.', 1;

BEGIN TRAN;

CREATE TABLE [dbo].[performance_evidence_staging_batches] (
    [id] NVARCHAR(200) NOT NULL,
    [stagingKey] NVARCHAR(300) NOT NULL,
    [runId] NVARCHAR(200) NOT NULL,
    [companyId] NVARCHAR(1000) NOT NULL,
    [branchId] NVARCHAR(1000) NOT NULL,
    [kpiCode] NVARCHAR(100) NOT NULL,
    [kpiId] NVARCHAR(1000) NOT NULL,
    [batchIndex] INT NOT NULL,
    [rowCount] INT NOT NULL,
    [payloadJson] NVARCHAR(MAX) NOT NULL,
    [payloadHash] NVARCHAR(64) NOT NULL,
    [status] NVARCHAR(30) NOT NULL CONSTRAINT [performance_evidence_staging_batches_status_df] DEFAULT 'STAGED',
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [performance_evidence_staging_batches_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    [consumedAt] DATETIME2,
    CONSTRAINT [performance_evidence_staging_batches_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [p4_evidence_stage_uq] UNIQUE NONCLUSTERED ([stagingKey], [kpiCode], [batchIndex])
);
CREATE NONCLUSTERED INDEX [p4_evidence_stage_lookup_ix]
    ON [dbo].[performance_evidence_staging_batches]([stagingKey], [status], [batchIndex]);
CREATE NONCLUSTERED INDEX [p4_evidence_stage_run_ix]
    ON [dbo].[performance_evidence_staging_batches]([runId], [status]);
CREATE NONCLUSTERED INDEX [p4_evidence_stage_expiry_ix]
    ON [dbo].[performance_evidence_staging_batches]([createdAt], [status]);

CREATE TABLE [dbo].[performance_daily_retry_attempts] (
    [id] NVARCHAR(200) NOT NULL,
    [companyId] NVARCHAR(1000) NOT NULL,
    [branchId] NVARCHAR(1000) NOT NULL,
    [parentRunId] NVARCHAR(200) NOT NULL,
    [previousRunId] NVARCHAR(200) NOT NULL,
    [runId] NVARCHAR(200) NOT NULL,
    [attemptNumber] INT NOT NULL,
    [requestKeyHash] NVARCHAR(128) NOT NULL,
    [clientRequestId] NVARCHAR(300) NOT NULL,
    [status] NVARCHAR(30) NOT NULL CONSTRAINT [performance_daily_retry_attempts_status_df] DEFAULT 'ALLOCATED',
    [metadataJson] NVARCHAR(4000),
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [performance_daily_retry_attempts_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [completedAt] DATETIME2,
    CONSTRAINT [performance_daily_retry_attempts_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [performance_daily_retry_attempts_runId_uq] UNIQUE NONCLUSTERED ([runId]),
    CONSTRAINT [performance_daily_retry_attempts_requestKeyHash_uq] UNIQUE NONCLUSTERED ([requestKeyHash]),
    CONSTRAINT [p4_retry_lineage_uq] UNIQUE NONCLUSTERED ([parentRunId], [attemptNumber]),
    CONSTRAINT [p4_retry_client_request_uq] UNIQUE NONCLUSTERED ([companyId], [branchId], [clientRequestId])
);
CREATE NONCLUSTERED INDEX [p4_retry_scope_ix]
    ON [dbo].[performance_daily_retry_attempts]([companyId], [branchId], [parentRunId]);

CREATE TABLE [dbo].[performance_daily_employee_outcomes] (
    [id] NVARCHAR(200) NOT NULL,
    [runId] NVARCHAR(200) NOT NULL,
    [companyId] NVARCHAR(1000) NOT NULL,
    [branchId] NVARCHAR(1000) NOT NULL,
    [operationalPersonId] NVARCHAR(1000) NOT NULL,
    [dateKey] NVARCHAR(10) NOT NULL,
    [status] NVARCHAR(30) NOT NULL,
    [errorCode] NVARCHAR(100),
    [resultId] NVARCHAR(200),
    [retryable] BIT NOT NULL CONSTRAINT [performance_daily_employee_outcomes_retryable_df] DEFAULT 0,
    [attempts] INT NOT NULL CONSTRAINT [performance_daily_employee_outcomes_attempts_df] DEFAULT 1,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [performance_daily_employee_outcomes_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [performance_daily_employee_outcomes_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [p4_employee_outcome_uq] UNIQUE NONCLUSTERED ([runId], [operationalPersonId], [dateKey])
);
CREATE NONCLUSTERED INDEX [p4_employee_outcome_scope_ix]
    ON [dbo].[performance_daily_employee_outcomes]([companyId], [branchId], [runId], [status]);

CREATE TABLE [dbo].[performance_scheduler_decisions] (
    [id] NVARCHAR(200) NOT NULL,
    [companyId] NVARCHAR(1000) NOT NULL,
    [branchId] NVARCHAR(1000) NOT NULL,
    [dateKey] NVARCHAR(10) NOT NULL,
    [decision] NVARCHAR(50) NOT NULL,
    [reason] NVARCHAR(200),
    [ownerInstanceId] NVARCHAR(200),
    [snapshotAt] DATETIME2,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [performance_scheduler_decisions_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [performance_scheduler_decisions_pkey] PRIMARY KEY CLUSTERED ([id])
);
CREATE NONCLUSTERED INDEX [p4_scheduler_decision_ix]
    ON [dbo].[performance_scheduler_decisions]([companyId], [branchId], [dateKey]);

-- Nullable column: existing revisions remain valid and are not backfilled.
ALTER TABLE [dbo].[employee_performance_daily_results]
    ADD [snapshotAt] DATETIME2 NULL;

COMMIT TRAN;

END TRY
BEGIN CATCH
    IF @@TRANCOUNT > 0 ROLLBACK TRAN;
    THROW;
END CATCH
