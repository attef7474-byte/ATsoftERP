import { Module } from '@nestjs/common';
import { AuditModule } from '../../../common/audit/audit.module';
import { OperationalContextModule } from '../../../common/operational-context/operational-context.module';
import { NumberingModule } from '../../numbering/numbering.module';
import { OperationalCaptureContext } from './operational-capture-context.service';
import { OperationalCaptureController } from './operational-capture.controller';
import { OperationalCaptureExcel } from './operational-capture-excel.service';
import { OperationalCaptureRecords } from './operational-capture-records.service';
import { OperationalCaptureReports } from './operational-capture-reports.service';
import { OperationalCaptureTemplates } from './operational-capture-templates.service';

@Module({
  imports: [AuditModule, NumberingModule, OperationalContextModule],
  controllers: [OperationalCaptureController],
  providers: [OperationalCaptureContext, OperationalCaptureExcel, OperationalCaptureRecords, OperationalCaptureReports, OperationalCaptureTemplates],
})
export class OperationalCaptureModule {}
