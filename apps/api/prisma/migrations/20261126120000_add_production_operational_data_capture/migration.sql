SET ANSI_NULLS ON;
SET ANSI_PADDING ON;
SET ANSI_WARNINGS ON;
SET ARITHABORT ON;
SET CONCAT_NULL_YIELDS_NULL ON;
SET QUOTED_IDENTIFIER ON;
SET NUMERIC_ROUNDABORT OFF;

BEGIN TRY

BEGIN TRAN;

-- CreateTable
CREATE TABLE [dbo].[operational_capture_templates] (
    [id] NVARCHAR(64) NOT NULL,
    [companyId] NVARCHAR(1000) NOT NULL,
    [branchId] NVARCHAR(1000) NOT NULL,
    [code] NVARCHAR(48) NOT NULL,
    CONSTRAINT [operational_capture_templates_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [operational_capture_templates_companyId_branchId_code_key] UNIQUE NONCLUSTERED ([companyId],[branchId],[code])
);

-- CreateTable
CREATE TABLE [dbo].[operational_capture_versions] (
    [id] NVARCHAR(64) NOT NULL,
    [templateId] NVARCHAR(64) NOT NULL,
    [categoryId] NVARCHAR(1000) NOT NULL,
    [departmentId] NVARCHAR(1000),
    [lineId] NVARCHAR(1000),
    [machineId] NVARCHAR(1000),
    [machineCategoryId] NVARCHAR(1000),
    [version] INT NOT NULL,
    [nameAr] NVARCHAR(160) NOT NULL,
    [nameEn] NVARCHAR(160) NOT NULL,
    [description] NVARCHAR(1000),
    [status] NVARCHAR(16) NOT NULL CONSTRAINT [operational_capture_versions_status_df] DEFAULT 'DRAFT',
    [scopeKey] NVARCHAR(140) NOT NULL,
    [effectiveFrom] DATE NOT NULL,
    [effectiveTo] DATE,
    [displayOrder] INT NOT NULL CONSTRAINT [operational_capture_versions_displayOrder_df] DEFAULT 0,
    [lockVersion] INT NOT NULL CONSTRAINT [operational_capture_versions_lockVersion_df] DEFAULT 0,
    [createdById] NVARCHAR(64) NOT NULL,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [operational_capture_versions_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    CONSTRAINT [operational_capture_versions_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [operational_capture_versions_templateId_version_key] UNIQUE NONCLUSTERED ([templateId],[version])
);

-- CreateTable
CREATE TABLE [dbo].[operational_capture_sections] (
    [id] NVARCHAR(64) NOT NULL,
    [versionId] NVARCHAR(64) NOT NULL,
    [code] NVARCHAR(48) NOT NULL,
    [nameAr] NVARCHAR(160) NOT NULL,
    [nameEn] NVARCHAR(160) NOT NULL,
    [displayOrder] INT NOT NULL CONSTRAINT [operational_capture_sections_displayOrder_df] DEFAULT 0,
    [enabled] BIT NOT NULL CONSTRAINT [operational_capture_sections_enabled_df] DEFAULT 1,
    [condition] NVARCHAR(20),
    CONSTRAINT [operational_capture_sections_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [operational_capture_sections_versionId_code_key] UNIQUE NONCLUSTERED ([versionId],[code])
);

-- CreateTable
CREATE TABLE [dbo].[operational_capture_fields] (
    [id] NVARCHAR(64) NOT NULL,
    [versionId] NVARCHAR(64) NOT NULL,
    [sectionId] NVARCHAR(64) NOT NULL,
    [unitId] NVARCHAR(1000),
    [code] NVARCHAR(48) NOT NULL,
    [nameAr] NVARCHAR(160) NOT NULL,
    [nameEn] NVARCHAR(160) NOT NULL,
    [description] NVARCHAR(1000),
    [helpAr] NVARCHAR(400),
    [helpEn] NVARCHAR(400),
    [kind] NVARCHAR(20) NOT NULL,
    [unitCode] NVARCHAR(50),
    [unitLabel] NVARCHAR(100),
    [required] BIT NOT NULL CONSTRAINT [operational_capture_fields_required_df] DEFAULT 0,
    [enabled] BIT NOT NULL CONSTRAINT [operational_capture_fields_enabled_df] DEFAULT 1,
    [condition] NVARCHAR(20),
    [isQuality] BIT NOT NULL CONSTRAINT [operational_capture_fields_isQuality_df] DEFAULT 0,
    [exceptionRequired] BIT NOT NULL CONSTRAINT [operational_capture_fields_exceptionRequired_df] DEFAULT 0,
    [defaultJson] NVARCHAR(max),
    [hardMin] DECIMAL(24,8),
    [hardMax] DECIMAL(24,8),
    [normalMin] DECIMAL(24,8),
    [normalMax] DECIMAL(24,8),
    [precision] INT NOT NULL CONSTRAINT [operational_capture_fields_precision_df] DEFAULT 0,
    [textLength] INT NOT NULL CONSTRAINT [operational_capture_fields_textLength_df] DEFAULT 400,
    [displayOrder] INT NOT NULL CONSTRAINT [operational_capture_fields_displayOrder_df] DEFAULT 0,
    CONSTRAINT [operational_capture_fields_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [operational_capture_fields_versionId_code_key] UNIQUE NONCLUSTERED ([versionId],[code])
);

-- CreateTable
CREATE TABLE [dbo].[operational_capture_options] (
    [id] NVARCHAR(64) NOT NULL,
    [fieldId] NVARCHAR(64) NOT NULL,
    [code] NVARCHAR(48) NOT NULL,
    [nameAr] NVARCHAR(160) NOT NULL,
    [nameEn] NVARCHAR(160) NOT NULL,
    [displayOrder] INT NOT NULL CONSTRAINT [operational_capture_options_displayOrder_df] DEFAULT 0,
    [enabled] BIT NOT NULL CONSTRAINT [operational_capture_options_enabled_df] DEFAULT 1,
    CONSTRAINT [operational_capture_options_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [operational_capture_options_fieldId_code_key] UNIQUE NONCLUSTERED ([fieldId],[code])
);

-- CreateTable
CREATE TABLE [dbo].[operational_capture_counters] (
    [id] NVARCHAR(64) NOT NULL,
    [versionId] NVARCHAR(64) NOT NULL,
    [unitId] NVARCHAR(1000) NOT NULL,
    [code] NVARCHAR(48) NOT NULL,
    [nameAr] NVARCHAR(160) NOT NULL,
    [nameEn] NVARCHAR(160) NOT NULL,
    [unitCode] NVARCHAR(50) NOT NULL,
    [unitLabel] NVARCHAR(100) NOT NULL,
    [kind] NVARCHAR(20) NOT NULL,
    [mode] NVARCHAR(16) NOT NULL,
    [precision] INT NOT NULL CONSTRAINT [operational_capture_counters_precision_df] DEFAULT 0,
    [allowReset] BIT NOT NULL CONSTRAINT [operational_capture_counters_allowReset_df] DEFAULT 0,
    [rolloverAt] DECIMAL(24,8),
    [ceilingCode] NVARCHAR(48),
    [displayOrder] INT NOT NULL CONSTRAINT [operational_capture_counters_displayOrder_df] DEFAULT 0,
    CONSTRAINT [operational_capture_counters_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [operational_capture_counters_versionId_code_key] UNIQUE NONCLUSTERED ([versionId],[code])
);

-- CreateTable
CREATE TABLE [dbo].[operational_capture_records] (
    [id] NVARCHAR(64) NOT NULL,
    [companyId] NVARCHAR(1000) NOT NULL,
    [branchId] NVARCHAR(1000) NOT NULL,
    [recordNumber] NVARCHAR(50) NOT NULL,
    [requestId] NVARCHAR(100) NOT NULL,
    [requestHash] CHAR(64) NOT NULL,
    [currentRevision] INT NOT NULL CONSTRAINT [operational_capture_records_currentRevision_df] DEFAULT 1,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [operational_capture_records_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [operational_capture_records_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [operational_capture_records_companyId_branchId_recordNumber_key] UNIQUE NONCLUSTERED ([companyId],[branchId],[recordNumber]),
    CONSTRAINT [operational_capture_records_companyId_branchId_requestId_key] UNIQUE NONCLUSTERED ([companyId],[branchId],[requestId])
);

-- CreateTable
CREATE TABLE [dbo].[operational_capture_revisions] (
    [id] NVARCHAR(64) NOT NULL,
    [recordId] NVARCHAR(64) NOT NULL,
    [versionId] NVARCHAR(64) NOT NULL,
    [companyId] NVARCHAR(1000) NOT NULL,
    [branchId] NVARCHAR(1000) NOT NULL,
    [departmentId] NVARCHAR(1000),
    [machineId] NVARCHAR(1000),
    [lineId] NVARCHAR(1000),
    [runId] NVARCHAR(1000),
    [productId] NVARCHAR(1000),
    [shiftId] NVARCHAR(1000),
    [operatorId] NVARCHAR(1000),
    [recordedById] NVARCHAR(1000) NOT NULL,
    [revision] INT NOT NULL,
    [isCurrent] BIT NOT NULL CONSTRAINT [operational_capture_revisions_isCurrent_df] DEFAULT 1,
    [status] NVARCHAR(16) NOT NULL CONSTRAINT [operational_capture_revisions_status_df] DEFAULT 'DRAFT',
    [lockVersion] INT NOT NULL CONSTRAINT [operational_capture_revisions_lockVersion_df] DEFAULT 0,
    [productionDate] DATE NOT NULL,
    [shiftDate] DATE,
    [observedAt] DATETIME2 NOT NULL,
    [recordedAt] DATETIME2 NOT NULL CONSTRAINT [operational_capture_revisions_recordedAt_df] DEFAULT CURRENT_TIMESTAMP,
    [contextSnapshot] NVARCHAR(max) NOT NULL,
    [batch] NVARCHAR(80),
    [notes] NVARCHAR(2000),
    [correctionReason] NVARCHAR(1000),
    [submittedAt] DATETIME2,
    [submittedById] NVARCHAR(64),
    [reviewedAt] DATETIME2,
    [reviewedById] NVARCHAR(64),
    [reviewNotes] NVARCHAR(1000),
    [lockedAt] DATETIME2,
    [lockedById] NVARCHAR(64),
    [updatedAt] DATETIME2 NOT NULL,
    CONSTRAINT [operational_capture_revisions_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [operational_capture_revisions_recordId_revision_key] UNIQUE NONCLUSTERED ([recordId],[revision])
);

-- CreateTable
CREATE TABLE [dbo].[operational_capture_values] (
    [id] NVARCHAR(64) NOT NULL,
    [revisionId] NVARCHAR(64) NOT NULL,
    [fieldId] NVARCHAR(64) NOT NULL,
    [inspectionId] NVARCHAR(1000),
    [numberValue] DECIMAL(24,8),
    [integerValue] BIGINT,
    [booleanValue] BIT,
    [textValue] NVARCHAR(2000),
    [dateValue] DATE,
    [timeValue] VARCHAR(8),
    [timestampValue] DATETIME2,
    [abnormal] BIT NOT NULL CONSTRAINT [operational_capture_values_abnormal_df] DEFAULT 0,
    [exceptionReason] NVARCHAR(1000),
    [observedAt] DATETIME2,
    [result] NVARCHAR(12),
    CONSTRAINT [operational_capture_values_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [operational_capture_values_revisionId_fieldId_key] UNIQUE NONCLUSTERED ([revisionId],[fieldId])
);

-- CreateTable
CREATE TABLE [dbo].[operational_capture_selections] (
    [id] NVARCHAR(64) NOT NULL,
    [valueId] NVARCHAR(64) NOT NULL,
    [optionId] NVARCHAR(64) NOT NULL,
    CONSTRAINT [operational_capture_selections_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [operational_capture_selections_valueId_optionId_key] UNIQUE NONCLUSTERED ([valueId],[optionId])
);

-- CreateTable
CREATE TABLE [dbo].[operational_capture_materials] (
    [id] NVARCHAR(64) NOT NULL,
    [revisionId] NVARCHAR(64) NOT NULL,
    [productId] NVARCHAR(1000) NOT NULL,
    [unitId] NVARCHAR(1000) NOT NULL,
    [issueLineId] NVARCHAR(1000),
    [generalIssueLineId] NVARCHAR(1000),
    [itemCode] NVARCHAR(100) NOT NULL,
    [itemName] NVARCHAR(250) NOT NULL,
    [unitCode] NVARCHAR(50) NOT NULL,
    [baseUnitCode] NVARCHAR(50),
    [quantity] DECIMAL(24,8) NOT NULL,
    [baseQuantity] DECIMAL(32,14),
    [quality] NVARCHAR(16),
    [lot] NVARCHAR(80),
    [batch] NVARCHAR(80),
    [notes] NVARCHAR(1000),
    CONSTRAINT [operational_capture_materials_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[operational_capture_downtimes] (
    [id] NVARCHAR(64) NOT NULL,
    [revisionId] NVARCHAR(64) NOT NULL,
    [machineId] NVARCHAR(1000),
    [reasonId] NVARCHAR(1000) NOT NULL,
    [logId] NVARCHAR(1000),
    [segmentId] NVARCHAR(1000),
    [maintenanceRequestId] NVARCHAR(1000),
    [startedAt] DATETIME2 NOT NULL,
    [endedAt] DATETIME2,
    [durationMinutes] DECIMAL(18,4),
    [reasonCode] NVARCHAR(50) NOT NULL,
    [reasonCategory] NVARCHAR(50) NOT NULL,
    [reasonAr] NVARCHAR(160) NOT NULL,
    [reasonEn] NVARCHAR(160) NOT NULL,
    [notes] NVARCHAR(1000),
    CONSTRAINT [operational_capture_downtimes_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[operational_capture_readings] (
    [id] NVARCHAR(64) NOT NULL,
    [revisionId] NVARCHAR(64) NOT NULL,
    [counterId] NVARCHAR(64) NOT NULL,
    [machineId] NVARCHAR(1000),
    [outputEventId] NVARCHAR(1000),
    [openedAt] DATETIME2,
    [closedAt] DATETIME2,
    [opening] DECIMAL(24,8),
    [closing] DECIMAL(24,8) NOT NULL,
    [difference] DECIMAL(24,8),
    [exception] NVARCHAR(16),
    [exceptionReason] NVARCHAR(1000),
    CONSTRAINT [operational_capture_readings_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [operational_capture_readings_revisionId_counterId_key] UNIQUE NONCLUSTERED ([revisionId],[counterId])
);

-- CreateIndex
CREATE NONCLUSTERED INDEX [operational_capture_versions_categoryId_scopeKey_status_effectiveFrom_idx] ON [dbo].[operational_capture_versions]([categoryId], [scopeKey], [status], [effectiveFrom]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [operational_capture_fields_sectionId_displayOrder_idx] ON [dbo].[operational_capture_fields]([sectionId], [displayOrder]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [opcap_revision_date_idx] ON [dbo].[operational_capture_revisions]([companyId], [branchId], [isCurrent], [productionDate], [id]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [opcap_revision_status_idx] ON [dbo].[operational_capture_revisions]([companyId], [branchId], [isCurrent], [status], [productionDate]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [operational_capture_revisions_versionId_productionDate_idx] ON [dbo].[operational_capture_revisions]([versionId], [productionDate]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [operational_capture_values_fieldId_revisionId_idx] ON [dbo].[operational_capture_values]([fieldId], [revisionId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [operational_capture_materials_revisionId_idx] ON [dbo].[operational_capture_materials]([revisionId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [operational_capture_downtimes_revisionId_startedAt_idx] ON [dbo].[operational_capture_downtimes]([revisionId], [startedAt]);

-- AddForeignKey
ALTER TABLE [dbo].[operational_capture_templates] ADD CONSTRAINT [operational_capture_templates_companyId_fkey] FOREIGN KEY ([companyId]) REFERENCES [dbo].[companies]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[operational_capture_templates] ADD CONSTRAINT [operational_capture_templates_branchId_fkey] FOREIGN KEY ([branchId]) REFERENCES [dbo].[branches]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[operational_capture_versions] ADD CONSTRAINT [operational_capture_versions_templateId_fkey] FOREIGN KEY ([templateId]) REFERENCES [dbo].[operational_capture_templates]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[operational_capture_versions] ADD CONSTRAINT [operational_capture_versions_categoryId_fkey] FOREIGN KEY ([categoryId]) REFERENCES [dbo].[operation_types]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[operational_capture_versions] ADD CONSTRAINT [operational_capture_versions_departmentId_fkey] FOREIGN KEY ([departmentId]) REFERENCES [dbo].[departments]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[operational_capture_versions] ADD CONSTRAINT [operational_capture_versions_lineId_fkey] FOREIGN KEY ([lineId]) REFERENCES [dbo].[production_lines]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[operational_capture_versions] ADD CONSTRAINT [operational_capture_versions_machineId_fkey] FOREIGN KEY ([machineId]) REFERENCES [dbo].[machines]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[operational_capture_versions] ADD CONSTRAINT [operational_capture_versions_machineCategoryId_fkey] FOREIGN KEY ([machineCategoryId]) REFERENCES [dbo].[machine_categories]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[operational_capture_sections] ADD CONSTRAINT [operational_capture_sections_versionId_fkey] FOREIGN KEY ([versionId]) REFERENCES [dbo].[operational_capture_versions]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[operational_capture_fields] ADD CONSTRAINT [operational_capture_fields_versionId_fkey] FOREIGN KEY ([versionId]) REFERENCES [dbo].[operational_capture_versions]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[operational_capture_fields] ADD CONSTRAINT [operational_capture_fields_sectionId_fkey] FOREIGN KEY ([sectionId]) REFERENCES [dbo].[operational_capture_sections]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[operational_capture_fields] ADD CONSTRAINT [operational_capture_fields_unitId_fkey] FOREIGN KEY ([unitId]) REFERENCES [dbo].[units]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[operational_capture_options] ADD CONSTRAINT [operational_capture_options_fieldId_fkey] FOREIGN KEY ([fieldId]) REFERENCES [dbo].[operational_capture_fields]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[operational_capture_counters] ADD CONSTRAINT [operational_capture_counters_versionId_fkey] FOREIGN KEY ([versionId]) REFERENCES [dbo].[operational_capture_versions]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[operational_capture_counters] ADD CONSTRAINT [operational_capture_counters_unitId_fkey] FOREIGN KEY ([unitId]) REFERENCES [dbo].[units]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[operational_capture_records] ADD CONSTRAINT [operational_capture_records_companyId_fkey] FOREIGN KEY ([companyId]) REFERENCES [dbo].[companies]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[operational_capture_records] ADD CONSTRAINT [operational_capture_records_branchId_fkey] FOREIGN KEY ([branchId]) REFERENCES [dbo].[branches]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[operational_capture_revisions] ADD CONSTRAINT [operational_capture_revisions_recordId_fkey] FOREIGN KEY ([recordId]) REFERENCES [dbo].[operational_capture_records]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[operational_capture_revisions] ADD CONSTRAINT [operational_capture_revisions_versionId_fkey] FOREIGN KEY ([versionId]) REFERENCES [dbo].[operational_capture_versions]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[operational_capture_revisions] ADD CONSTRAINT [operational_capture_revisions_companyId_fkey] FOREIGN KEY ([companyId]) REFERENCES [dbo].[companies]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[operational_capture_revisions] ADD CONSTRAINT [operational_capture_revisions_branchId_fkey] FOREIGN KEY ([branchId]) REFERENCES [dbo].[branches]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[operational_capture_revisions] ADD CONSTRAINT [operational_capture_revisions_departmentId_fkey] FOREIGN KEY ([departmentId]) REFERENCES [dbo].[departments]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[operational_capture_revisions] ADD CONSTRAINT [operational_capture_revisions_machineId_fkey] FOREIGN KEY ([machineId]) REFERENCES [dbo].[machines]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[operational_capture_revisions] ADD CONSTRAINT [operational_capture_revisions_lineId_fkey] FOREIGN KEY ([lineId]) REFERENCES [dbo].[production_lines]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[operational_capture_revisions] ADD CONSTRAINT [operational_capture_revisions_runId_fkey] FOREIGN KEY ([runId]) REFERENCES [dbo].[production_runs]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[operational_capture_revisions] ADD CONSTRAINT [operational_capture_revisions_productId_fkey] FOREIGN KEY ([productId]) REFERENCES [dbo].[products]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[operational_capture_revisions] ADD CONSTRAINT [operational_capture_revisions_shiftId_fkey] FOREIGN KEY ([shiftId]) REFERENCES [dbo].[production_shifts]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[operational_capture_revisions] ADD CONSTRAINT [operational_capture_revisions_operatorId_fkey] FOREIGN KEY ([operatorId]) REFERENCES [dbo].[operational_people]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[operational_capture_revisions] ADD CONSTRAINT [operational_capture_revisions_recordedById_fkey] FOREIGN KEY ([recordedById]) REFERENCES [dbo].[users]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[operational_capture_values] ADD CONSTRAINT [operational_capture_values_revisionId_fkey] FOREIGN KEY ([revisionId]) REFERENCES [dbo].[operational_capture_revisions]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[operational_capture_values] ADD CONSTRAINT [operational_capture_values_fieldId_fkey] FOREIGN KEY ([fieldId]) REFERENCES [dbo].[operational_capture_fields]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[operational_capture_values] ADD CONSTRAINT [operational_capture_values_inspectionId_fkey] FOREIGN KEY ([inspectionId]) REFERENCES [dbo].[production_inspections]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[operational_capture_selections] ADD CONSTRAINT [operational_capture_selections_valueId_fkey] FOREIGN KEY ([valueId]) REFERENCES [dbo].[operational_capture_values]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[operational_capture_selections] ADD CONSTRAINT [operational_capture_selections_optionId_fkey] FOREIGN KEY ([optionId]) REFERENCES [dbo].[operational_capture_options]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[operational_capture_materials] ADD CONSTRAINT [operational_capture_materials_revisionId_fkey] FOREIGN KEY ([revisionId]) REFERENCES [dbo].[operational_capture_revisions]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[operational_capture_materials] ADD CONSTRAINT [operational_capture_materials_productId_fkey] FOREIGN KEY ([productId]) REFERENCES [dbo].[products]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[operational_capture_materials] ADD CONSTRAINT [operational_capture_materials_unitId_fkey] FOREIGN KEY ([unitId]) REFERENCES [dbo].[units]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[operational_capture_materials] ADD CONSTRAINT [operational_capture_materials_issueLineId_fkey] FOREIGN KEY ([issueLineId]) REFERENCES [dbo].[production_material_document_lines]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[operational_capture_materials] ADD CONSTRAINT [operational_capture_materials_generalIssueLineId_fkey] FOREIGN KEY ([generalIssueLineId]) REFERENCES [dbo].[general_inventory_issue_lines]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[operational_capture_downtimes] ADD CONSTRAINT [operational_capture_downtimes_revisionId_fkey] FOREIGN KEY ([revisionId]) REFERENCES [dbo].[operational_capture_revisions]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[operational_capture_downtimes] ADD CONSTRAINT [operational_capture_downtimes_machineId_fkey] FOREIGN KEY ([machineId]) REFERENCES [dbo].[machines]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[operational_capture_downtimes] ADD CONSTRAINT [operational_capture_downtimes_reasonId_fkey] FOREIGN KEY ([reasonId]) REFERENCES [dbo].[operational_loss_reasons]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[operational_capture_downtimes] ADD CONSTRAINT [operational_capture_downtimes_logId_fkey] FOREIGN KEY ([logId]) REFERENCES [dbo].[downtime_logs]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[operational_capture_downtimes] ADD CONSTRAINT [operational_capture_downtimes_segmentId_fkey] FOREIGN KEY ([segmentId]) REFERENCES [dbo].[downtime_segments]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[operational_capture_downtimes] ADD CONSTRAINT [operational_capture_downtimes_maintenanceRequestId_fkey] FOREIGN KEY ([maintenanceRequestId]) REFERENCES [dbo].[maintenance_requests]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[operational_capture_readings] ADD CONSTRAINT [operational_capture_readings_revisionId_fkey] FOREIGN KEY ([revisionId]) REFERENCES [dbo].[operational_capture_revisions]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[operational_capture_readings] ADD CONSTRAINT [operational_capture_readings_counterId_fkey] FOREIGN KEY ([counterId]) REFERENCES [dbo].[operational_capture_counters]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[operational_capture_readings] ADD CONSTRAINT [operational_capture_readings_machineId_fkey] FOREIGN KEY ([machineId]) REFERENCES [dbo].[machines]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[operational_capture_readings] ADD CONSTRAINT [operational_capture_readings_outputEventId_fkey] FOREIGN KEY ([outputEventId]) REFERENCES [dbo].[production_output_events]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- One current revision per logical record. Prisma does not represent filtered indexes.
CREATE UNIQUE INDEX [opcap_record_current_revision_key]
  ON [dbo].[operational_capture_revisions]([recordId]) WHERE [isCurrent] = 1;

ALTER TABLE [dbo].[operational_capture_versions] ADD CONSTRAINT [opcap_version_dates_check]
  CHECK ([effectiveTo] IS NULL OR [effectiveTo] > [effectiveFrom]);
ALTER TABLE [dbo].[operational_capture_downtimes] ADD CONSTRAINT [opcap_downtime_dates_check]
  CHECK ([endedAt] IS NULL OR [endedAt] > [startedAt]);
ALTER TABLE [dbo].[operational_capture_materials] ADD CONSTRAINT [opcap_material_quantity_check]
  CHECK ([quantity] > 0 AND ([issueLineId] IS NULL OR [generalIssueLineId] IS NULL));

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
