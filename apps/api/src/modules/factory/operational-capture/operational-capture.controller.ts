import { Body, Controller, Get, Param, ParseIntPipe, ParseUUIDPipe, Patch, Post, Query, Res, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { Response } from 'express';
import { ExcelUpload } from '../../../common/excel/excel-parser';
import { EXCEL_LIMITS } from '../../../common/excel/excel.types';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { Permissions } from '../../../common/decorators/permissions.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { AllowedContextResolver } from '../../../common/operational-context/allowed-context.resolver';
import { CurrentActiveContext } from '../../../common/operational-context/current-active-context.decorator';
import { ActiveOperationalContext } from '../../../common/operational-context/operational-context.types';
import { PermissionsGuard } from '../../auth/guards/permissions.guard';
import { OperationalCaptureContext, REFERENCE_KINDS, ReferenceKind } from './operational-capture-context.service';
import { CopyRecordDto, CreateRecordDto, CreateTemplateDto, PageDto, RecordActionDto, RecordQueryDto, ResolveContextDto,
  UpdateRecordDto, UpdateVersionDto, VersionActionDto, VersionDto } from './operational-capture.dto';
import { OperationalCaptureExcel } from './operational-capture-excel.service';
import { OperationalCaptureRecords } from './operational-capture-records.service';
import { OperationalCaptureReports, ReportKind } from './operational-capture-reports.service';
import { forbidden, missing } from './operational-capture.domain';
import { CAPTURE_ACCESS } from './operational-capture.permissions';
import { OperationalCaptureTemplates } from './operational-capture-templates.service';

const LINKED_OBSERVATION_REFERENCES = new Set<ReferenceKind>([
  'inspections', 'issueLines', 'generalIssueLines', 'downtimeLogs', 'downtimeSegments', 'maintenanceRequests', 'outputEvents',
]);
const OBSERVATION_WRITE = ['operational-record:create', 'operational-record:update-draft'];

class ReferenceQuery extends PageDto {
  @IsIn(REFERENCE_KINDS) kind!: ReferenceKind;
}
class ReportQuery extends RecordQueryDto {
  @IsIn(['summary', 'trends', 'quality', 'materials', 'counters', 'downtime']) kind!: ReportKind;
}
class TemplateExcelQuery {
  @IsOptional() @IsIn(['ar', 'en']) locale?: 'ar' | 'en';
}
class ExcelPreviewDto {
  @IsString() @MaxLength(64) versionId!: string;
}
class ImportConfirmDto {
  @IsUUID('4') token!: string;
}
@ApiBearerAuth()
@ApiTags('production-operational-capture')
@UseGuards(JwtAuthGuard, PermissionsGuard)
@Controller({ path: 'production/operational-capture', version: '1' })
export class OperationalCaptureController {
  constructor(private readonly records: OperationalCaptureRecords, private readonly templates: OperationalCaptureTemplates,
    private readonly context: OperationalCaptureContext, private readonly excel: OperationalCaptureExcel,
    private readonly reports: OperationalCaptureReports, private readonly authorization: AllowedContextResolver) {}

  @Get('references')
  @Permissions()
  async references(@Query() query: ReferenceQuery, @CurrentUser('id') id: string, @CurrentActiveContext() ctx: ActiveOperationalContext) {
    await this.assertReferenceAccess(id, query.kind);
    const page = query.page ?? 1;
    const rows = await this.context.references(query.kind, query.search ?? '', page, ctx);
    return { data: rows.slice(0, 25), meta: { page, limit: 25, total: (page - 1) * 25 + rows.length, totalPages: page + Number(rows.length > 25) } };
  }

  @Get('references/:referenceId')
  async reference(@Param('referenceId') referenceId: string, @Query() query: ReferenceQuery, @CurrentUser('id') id: string, @CurrentActiveContext() ctx: ActiveOperationalContext) {
    await this.assertReferenceAccess(id, query.kind);
    const rows = await this.context.references(query.kind, '', 1, ctx, referenceId);
    return rows[0] ?? missing();
  }

  @Get('templates')
  @Permissions('operational-template:read')
  templateList(@Query() query: PageDto, @CurrentActiveContext() ctx: ActiveOperationalContext) {
    return this.templates.list(query, ctx);
  }
  @Get('templates/:id')
  @Permissions('operational-template:read')
  template(@Param('id') id: string, @CurrentActiveContext() ctx: ActiveOperationalContext) {
    return this.templates.one(id, ctx);
  }
  @Get('templates/:id/preview')
  @Permissions('operational-template:read')
  preview(@Param('id') id: string, @CurrentActiveContext() ctx: ActiveOperationalContext) {
    return this.templates.one(id, ctx);
  }
  @Post('templates')
  @Permissions('operational-template:create', 'operational-template:manage-fields')
  createTemplate(@Body() input: CreateTemplateDto, @CurrentUser('id') id: string, @CurrentActiveContext() ctx: ActiveOperationalContext) {
    return this.templates.create(input, id, ctx);
  }
  @Patch('templates/:id')
  @Permissions('operational-template:manage-draft', 'operational-template:manage-fields')
  updateTemplate(@Param('id') versionId: string, @Body() input: UpdateVersionDto, @CurrentUser('id') id: string, @CurrentActiveContext() ctx: ActiveOperationalContext) {
    return this.templates.update(versionId, input, id, ctx);
  }
  @Post('templates/:id/versions')
  @Permissions('operational-template:manage-versions', 'operational-template:manage-fields')
  nextVersion(@Param('id') versionId: string, @Body() input: VersionDto, @CurrentUser('id') id: string, @CurrentActiveContext() ctx: ActiveOperationalContext) {
    return this.templates.next(versionId, input, id, ctx);
  }
  @Post('templates/:id/activate')
  @Permissions('operational-template:activate')
  activate(@Param('id') versionId: string, @Body() input: VersionActionDto, @CurrentUser('id') id: string, @CurrentActiveContext() ctx: ActiveOperationalContext) {
    return this.templates.activate(versionId, input, id, ctx);
  }
  @Post('templates/:id/deactivate')
  @Permissions('operational-template:deactivate')
  deactivate(@Param('id') versionId: string, @Body() input: VersionActionDto, @CurrentUser('id') id: string, @CurrentActiveContext() ctx: ActiveOperationalContext) {
    return this.templates.retire(versionId, input, 'INACTIVE', id, ctx);
  }
  @Post('templates/:id/supersede')
  @Permissions('operational-template:deactivate', 'operational-template:manage-versions')
  supersede(@Param('id') versionId: string, @Body() input: VersionActionDto, @CurrentUser('id') id: string, @CurrentActiveContext() ctx: ActiveOperationalContext) {
    return this.templates.retire(versionId, input, 'SUPERSEDED', id, ctx);
  }
  @Post('resolve')
  @Permissions('operational-record:create')
  async resolve(@Body() input: ResolveContextDto, @CurrentUser('id') id: string, @CurrentActiveContext() ctx: ActiveOperationalContext) {
    return this.records.resolve(input, await this.actor(id, Boolean(input.operatorId)), ctx);
  }
  @Get('records')
  @Permissions('operational-record:read')
  list(@Query() query: RecordQueryDto, @CurrentActiveContext() ctx: ActiveOperationalContext) {
    return this.records.list(query, ctx);
  }
  @Get('records/:id')
  @Permissions('operational-record:read')
  one(@Param('id') id: string, @CurrentActiveContext() ctx: ActiveOperationalContext) {
    return this.records.one(id, ctx);
  }
  @Post('records')
  @Permissions('operational-record:create')
  async create(@Body() input: CreateRecordDto, @CurrentUser('id') id: string, @CurrentActiveContext() ctx: ActiveOperationalContext) {
    return this.records.create(input, await this.actor(id, Boolean(input.context.operatorId)), ctx);
  }
  @Patch('records/:id')
  @Permissions('operational-record:update-draft')
  update(@Param('id') recordId: string, @Body() input: UpdateRecordDto, @CurrentUser('id') id: string, @CurrentActiveContext() ctx: ActiveOperationalContext) {
    return this.records.update(recordId, input, { id }, ctx);
  }
  @Post('records/:id/correct')
  @Permissions('operational-record:correct')
  correct(@Param('id') recordId: string, @Body() input: RecordActionDto, @CurrentUser('id') id: string, @CurrentActiveContext() ctx: ActiveOperationalContext) {
    return this.records.correct(recordId, input, { id }, ctx);
  }
  @Post('records/:id/copy')
  @Permissions('operational-record:read', 'operational-record:create')
  async copy(@Param('id') recordId: string, @Body() input: CopyRecordDto, @CurrentUser('id') id: string, @CurrentActiveContext() ctx: ActiveOperationalContext) {
    return this.records.copy(recordId, input, await this.actor(id, Boolean(input.context.operatorId)), ctx);
  }
  @Get('records/:id/history')
  @Permissions('operational-record:read', 'operational-record:read-history')
  history(@Param('id') id: string, @Query() query: PageDto, @CurrentActiveContext() ctx: ActiveOperationalContext) {
    return this.records.history(id, ctx, query);
  }
  @Get('records/:id/revisions/:revision')
  @Permissions('operational-record:read', 'operational-record:read-history')
  revision(@Param('id') id: string, @Param('revision', ParseIntPipe) revision: number, @CurrentActiveContext() ctx: ActiveOperationalContext) {
    return this.records.version(id, revision, ctx);
  }
  @Get('records/:id/print')
  @Permissions('operational-record:read', 'operational-record:print')
  print(@Param('id') id: string, @CurrentActiveContext() ctx: ActiveOperationalContext) {
    return this.records.one(id, ctx);
  }

  @Post('records/:id/submit')
  @Permissions('operational-record:submit')
  submit(@Param('id') recordId: string, @Body() input: RecordActionDto, @CurrentUser('id') id: string, @CurrentActiveContext() ctx: ActiveOperationalContext) {
    return this.records.transition(recordId, 'submit', input, { id }, ctx);
  }

  @Post('records/:id/review')
  @Permissions('operational-record:review')
  review(@Param('id') recordId: string, @Body() input: RecordActionDto, @CurrentUser('id') id: string, @CurrentActiveContext() ctx: ActiveOperationalContext) {
    return this.records.transition(recordId, 'review', input, { id }, ctx);
  }

  @Post('records/:id/approve')
  @Permissions('operational-record:approve')
  approve(@Param('id') recordId: string, @Body() input: RecordActionDto, @CurrentUser('id') id: string, @CurrentActiveContext() ctx: ActiveOperationalContext) {
    return this.records.transition(recordId, 'approve', input, { id }, ctx);
  }

  @Post('records/:id/return')
  @Permissions('operational-record:reject-return')
  return(@Param('id') recordId: string, @Body() input: RecordActionDto, @CurrentUser('id') id: string, @CurrentActiveContext() ctx: ActiveOperationalContext) {
    return this.records.transition(recordId, 'return', input, { id }, ctx);
  }

  @Post('records/:id/reject')
  @Permissions('operational-record:reject-return')
  reject(@Param('id') recordId: string, @Body() input: RecordActionDto, @CurrentUser('id') id: string, @CurrentActiveContext() ctx: ActiveOperationalContext) {
    return this.records.transition(recordId, 'reject', input, { id }, ctx);
  }

  @Post('records/:id/lock')
  @Permissions('operational-record:lock')
  lock(@Param('id') recordId: string, @Body() input: RecordActionDto, @CurrentUser('id') id: string, @CurrentActiveContext() ctx: ActiveOperationalContext) {
    return this.records.transition(recordId, 'lock', input, { id }, ctx);
  }


  @Get('reports')
  @Permissions('operational-report:read')
  report(@Query() query: ReportQuery, @CurrentActiveContext() ctx: ActiveOperationalContext) {
    return this.reports.report(query.kind, query, ctx);
  }
  @Get('excel/templates/:id')
  @Permissions('operational-template:read', 'operational-record:import')
  async excelTemplate(@Param('id') id: string, @Query() query: TemplateExcelQuery, @CurrentActiveContext() ctx: ActiveOperationalContext, @Res() response: Response) {
    this.sendExcel(response, await this.excel.template(id, query.locale ?? 'en', ctx), 'operational-capture-template.xlsx');
  }
  @Get('excel/export')
  @Permissions('operational-record:read', 'operational-record:export')
  async exportExcel(@Query() query: RecordQueryDto, @CurrentActiveContext() ctx: ActiveOperationalContext, @Res() response: Response) {
    this.sendExcel(response, await this.excel.export(query, ctx), 'operational-records.xlsx');
  }
  @Get('records/:id/excel')
  @Permissions('operational-record:read', 'operational-record:export')
  async exportRecord(@Param('id') id: string, @CurrentActiveContext() ctx: ActiveOperationalContext, @Res() response: Response) {
    this.sendExcel(response, await this.excel.export({}, ctx, id), 'operational-record.xlsx');
  }
  @Post('excel/preview')
  @Permissions('operational-record:create', 'operational-record:import', 'operational-template:read')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: EXCEL_LIMITS.fileBytes, files: 1, fields: 2, parts: 4, fieldSize: 200 } }))
  async previewImport(@Body() input: ExcelPreviewDto, @UploadedFile() file: ExcelUpload, @CurrentUser('id') id: string, @CurrentActiveContext() ctx: ActiveOperationalContext) {
    return this.excel.preview(file, input.versionId, await this.actor(id, true), ctx);
  }
  @Post('excel/confirm')
  @Permissions('operational-record:create', 'operational-record:import')
  async confirmImport(@Body() input: ImportConfirmDto, @CurrentUser('id') id: string, @CurrentActiveContext() ctx: ActiveOperationalContext) {
    return this.excel.confirm(input.token, await this.actor(id, true), ctx);
  }
  @Get('excel/results/:token')
  @Permissions('operational-record:import')
  importResult(@Param('token', new ParseUUIDPipe({ version: '4' })) token: string, @CurrentUser('id') id: string, @CurrentActiveContext() ctx: ActiveOperationalContext) {
    return this.excel.result(token, { id }, ctx);
  }

  private async assertReferenceAccess(id: string, kind: ReferenceKind) {
    const { authorization } = await this.authorization.resolve(id);
    const permissions = LINKED_OBSERVATION_REFERENCES.has(kind) ? OBSERVATION_WRITE : CAPTURE_ACCESS;
    if (!authorization.isSuperAdmin && !authorization.permissions.some(key => permissions.includes(key))) forbidden();
  }

  private async actor(id: string, checkAttribution: boolean) {
    if (!checkAttribution) return { id };
    const { authorization } = await this.authorization.resolve(id);
    return { id, mayAttribute: authorization.isSuperAdmin || authorization.permissions.includes('operational-record:attribute-operator') };
  }
  private sendExcel(response: Response, data: Buffer, name: string) {
    response.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    response.setHeader('Content-Disposition', 'attachment; filename="' + name + '"');
    response.setHeader('Cache-Control', 'no-store');
    response.send(data);
  }
}
