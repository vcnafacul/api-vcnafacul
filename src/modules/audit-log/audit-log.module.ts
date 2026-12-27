import { HttpModule } from '@nestjs/axios';
import { Module } from '@nestjs/common';
import { EnvModule } from 'src/shared/modules/env/env.module';
import { HttpServiceAxiosFactory } from 'src/shared/services/axios/http-service-axios.factory';
import { AuditLogRepository } from './audit-log.repository';
import { AuditLogService } from './audit-log.service';

@Module({
  imports: [HttpModule, EnvModule],
  providers: [AuditLogService, AuditLogRepository, HttpServiceAxiosFactory],
  exports: [AuditLogService, AuditLogRepository],
})
export class AuditLogModule {}
