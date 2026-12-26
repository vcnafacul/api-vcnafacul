import { Module, forwardRef } from '@nestjs/common';
import { GeoModule } from 'src/modules/geo/geo.module';
import { RoleModule } from 'src/modules/role/role.module';
import { UserModule } from 'src/modules/user/user.module';
import { VcnafaculFormModule } from 'src/modules/vcnafacul-form/vcnafacul-form.module';
import { EnvModule } from 'src/shared/modules/env/env.module';
import { BlobModule } from 'src/shared/services/blob/blob.module';
import { EmailService } from 'src/shared/services/email/email.service';
import { CollaboratorModule } from '../collaborator/collaborator.module';
import { AlertaEvasaoService } from './alertaEvasao/alerta-evasao.service';
import { LogPartnerRepository } from './log-partner/log-partner.repository';
import { CursinhoPaginaRepository } from './pagina/cursinho-pagina.repository';
import { CursinhoPaginaService } from './pagina/cursinho-pagina.service';
import { PartnerPrepCourseController } from './partner-prep-course.controller';
import { PartnerPrepCourseRepository } from './partner-prep-course.repository';
import { PartnerPrepCourseService } from './partner-prep-course.service';
import { RepresentativeController } from './representative/representative.controller';
import { RepresentativeService } from './representative/representative.service';
import { PartnerPrepCourseExistValidator } from './validator/partner-pret-course-exist.validator';

@Module({
  controllers: [PartnerPrepCourseController, RepresentativeController],
  imports: [
    UserModule,
    forwardRef(() => CollaboratorModule),
    RoleModule,
    BlobModule,
    GeoModule,
    EnvModule,
    forwardRef(() => VcnafaculFormModule),
  ],
  providers: [
    PartnerPrepCourseService,
    PartnerPrepCourseRepository,
    PartnerPrepCourseExistValidator,
    RepresentativeService,
    EmailService,
    LogPartnerRepository,
    CursinhoPaginaRepository,
    CursinhoPaginaService,
    AlertaEvasaoService,
  ],
  exports: [
    PartnerPrepCourseService,
    PartnerPrepCourseRepository,
    LogPartnerRepository,
    CursinhoPaginaRepository,
  ],
})
export class PartnerPrepCourseModule {}
