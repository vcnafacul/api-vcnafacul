import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  SetMetadata,
  UploadedFile,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import {
  FileFieldsInterceptor,
  FileInterceptor,
  FilesInterceptor,
} from '@nestjs/platform-express';
import { ApiBearerAuth, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { THROTTLE_CONFIG } from 'src/shared/config/email.config';
import { Request, Response } from 'express';
import { Permissions } from 'src/modules/role/permissions/permissions';
import { CreateUserDtoInput } from 'src/modules/user/dto/create.dto.input';
import { UserDtoOutput } from 'src/modules/user/dto/user.dto.output';
import { User } from 'src/modules/user/user.entity';
import { JwtAuthGuard } from 'src/shared/guards/jwt-auth.guard';
import { PermissionsGuard } from 'src/shared/guards/permission.guard';
import { CreateStudentCourseInput } from './dtos/create-student-course.dto.input';
import { CreateStudentCourseOutput } from './dtos/create-student-course.dto.output';
import { GetEnrolledDtoOutput } from './dtos/get-enrolled.dto.output';
import { CorrecaoCadastralDtoInput } from './dtos/correcao-cadastral.dto.input';
import { GetEnrolleds } from './dtos/get-enrolleds';
import { ScheduleEnrolledDtoInput } from './dtos/schedule-enrolled.dto.input';
import { UpdateClassDTOInput } from './dtos/update-class.dto.input';
import { VerifyDeclaredInterestDtoOutput } from './dtos/verify-declared-interest.dto.out';
import { VerifyEnrollmentStatusDtoInput } from './dtos/verify-enrollment-status.dto.input';
import { VerifyEnrollmentStatusDtoOutput } from './dtos/verify-enrollment-status.dto.output';
import { ConfirmDeclarationDtoInput } from './dtos/confirm-declaration.dto.input';
import { SubmitSurveyDtoInput } from './dtos/submit-survey.dto.input';
import { StudentCourseService } from './student-course.service';
import { GetSubscribersDtoOutput } from '../InscriptionCourse/dtos/get-subscribers.dto.output';
import { OwnRegistrationDetailsDtoOutput } from './dtos/own-registration-details.dto.output';
import { AggregatePeriodDtoInput } from 'src/shared/dtos/aggregate-period.dto.input';

@ApiTags('StudentCourse')
@Controller('student-course')
export class StudentCourseController {
  constructor(private readonly service: StudentCourseService) {}

  @Post()
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  async create(
    @Body() dto: CreateStudentCourseInput,
    @Req() req: Request,
  ): Promise<CreateStudentCourseOutput> {
    // ⚠️ tickets/069: a inscrição é sempre de quem está logado. O userId do
    // corpo deixava qualquer um inscrever (e reescrever o cadastro de) outro.
    dto.userId = (req.user as User).id;
    return await this.service.create(dto);
  }

  @Post('user/:inscriptionId')
  @Throttle({
    default: {
      ttl: THROTTLE_CONFIG.CREATE_USER.ttl,
      limit: THROTTLE_CONFIG.CREATE_USER.limit,
    },
  })
  async createUser(
    @Body() userDto: CreateUserDtoInput,
    @Param('inscriptionId') inscriptionId: string,
  ): Promise<void> {
    return await this.service.createUser(userDto, inscriptionId);
  }

  @Patch('confirm-enrolled/:id/class/:classId')
  @ApiBearerAuth()
  @UseGuards(PermissionsGuard)
  @SetMetadata(PermissionsGuard.name, Permissions.gerenciarProcessoSeletivo)
  async confirmEnrolled(
    @Param('id') id: string,
    @Param('classId') classId: string,
    @Req() req: Request,
  ): Promise<void> {
    // ⚠️ A turma também: sem ela, o cursinho matricula o próprio aluno numa
    // turma de outro.
    await this.service.garantirDoCursinho((req.user as User).id, {
      estudanteId: id,
      turmaId: classId,
    });
    return await this.service.confirmEnrolled(id, classId);
  }

  @Get('aggregate')
  async aggregate(@Query() query: AggregatePeriodDtoInput) {
    return await this.service.aggregateStudentCourseByPeriod(query);
  }

  @Get(':id/declared-interest')
  @ApiBearerAuth()
  @UseGuards(PermissionsGuard)
  @SetMetadata(PermissionsGuard.name, Permissions.gerenciarProcessoSeletivo)
  @Throttle({
    default: {
      ttl: THROTTLE_CONFIG.WAITING_LIST.ttl,
      limit: THROTTLE_CONFIG.WAITING_LIST.limit,
    },
  })
  async sendEmailDeclaredInterestById(
    @Param('id') id: string,
    @Req() req: Request,
  ): Promise<void> {
    await this.service.garantirDoCursinho((req.user as User).id, {
      estudanteId: id,
    });
    await this.service.sendEmailDeclaredInterestById(id);
  }

  @Patch('declared-interest')
  @ApiResponse({
    status: 200,
    description: 'declaração de interesse do estudante',
  })
  @UseInterceptors(
    FileFieldsInterceptor([
      { name: 'files', maxCount: 10 },
      { name: 'photo', maxCount: 1 },
    ]),
  )
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  public async uploadImage(
    @UploadedFiles()
    files: { files?: Express.Multer.File[]; photo?: Express.Multer.File[] },
    @Req() req: Request,
  ) {
    const areaInterest = req.body.areaInterest
      ? Array.isArray(req.body.areaInterest)
        ? req.body.areaInterest
        : [req.body.areaInterest]
      : [];

    const selectedCourses = req.body.selectedCourses
      ? Array.isArray(req.body.selectedCourses)
        ? req.body.selectedCourses
        : [req.body.selectedCourses]
      : [];
    const declarationContext = {
      userAgent: (req.headers['user-agent'] as string) || undefined,
      ip:
        (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() ??
        req.socket?.remoteAddress,
    };
    await this.service.declaredInterest(
      files.files || [],
      files.photo?.[0] || null,
      areaInterest,
      selectedCourses,
      req.body.studentId,
      (req.user as User).id,
      declarationContext,
    );
  }

  @Get('document/:fileKey')
  @ApiBearerAuth()
  @UseGuards(PermissionsGuard)
  @SetMetadata(PermissionsGuard.name, Permissions.gerenciarProcessoSeletivo)
  @ApiResponse({
    status: 200,
    description: 'Busca de documento de estudante',
  })
  public async getDocument(
    @Param('fileKey') fileKey: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const { buffer, contentType } = await this.service.getDocument(
      fileKey,
      (req.user as User).id,
    );

    return res.status(HttpStatus.OK).json({
      buffer: buffer,
      contentType,
    });
  }

  @Get('profile-photo/:fileKey')
  @ApiBearerAuth()
  @UseGuards(PermissionsGuard)
  @SetMetadata(PermissionsGuard.name, [
    Permissions.visualizarEstudantes,
    Permissions.gerenciarProcessoSeletivo,
  ])
  @ApiResponse({
    status: 200,
    description: 'Busca de documento de estudante',
  })
  public async getProfilePhoto(
    @Param('fileKey') fileKey: string,
    @Res() res: Response,
  ) {
    const { buffer, contentType } = await this.service.getProfilePhoto(fileKey);

    return res.status(HttpStatus.OK).json({
      buffer: buffer,
      contentType,
    });
  }

  @Get('get-user-info/:inscriptionId')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  async getUserInfo(
    @Param('inscriptionId') inscriptionId: string,
    @Req() req: Request,
  ): Promise<UserDtoOutput> {
    return await this.service.getUserInfoToInscription(
      inscriptionId,
      (req.user as User).id,
    );
  }

  @Get('declared-interest/:inscriptionId')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  async verifyDeclaredInterest(
    @Param('inscriptionId') inscriptionId: string,
    @Req() req: Request,
  ): Promise<VerifyDeclaredInterestDtoOutput> {
    return await this.service.verifyDeclaredInterest(
      inscriptionId,
      (req.user as User).id,
    );
  }

  @Patch('update-is-free')
  @ApiBearerAuth()
  @UseGuards(PermissionsGuard)
  @SetMetadata(PermissionsGuard.name, Permissions.gerenciarProcessoSeletivo)
  async updateIsFree(
    @Body() dto: { idStudentCourse: string; isFree: boolean },
    @Req() req: Request,
  ): Promise<void> {
    await this.service.garantirDoCursinho((req.user as User).id, {
      estudanteId: dto.idStudentCourse,
    });
    await this.service.updateIsFreeInfo(dto.idStudentCourse, dto.isFree);
  }

  @Patch('update-select-enrolled')
  @ApiBearerAuth()
  @UseGuards(PermissionsGuard)
  @SetMetadata(PermissionsGuard.name, Permissions.gerenciarProcessoSeletivo)
  async updateEnrolledInfo(
    @Body() dto: { idStudentCourse: string; enrolled: boolean },
    @Req() req: Request,
  ): Promise<void> {
    await this.service.garantirDoCursinho((req.user as User).id, {
      estudanteId: dto.idStudentCourse,
    });
    await this.service.updateSelectEnrolled(dto.idStudentCourse, dto.enrolled);
  }

  @Post('schedule-enrolled')
  @ApiBearerAuth()
  @UseGuards(PermissionsGuard)
  @HttpCode(200) // Define explicitamente o código de status
  @SetMetadata(PermissionsGuard.name, Permissions.gerenciarProcessoSeletivo)
  async scheduleEnrolled(
    @Body() dto: ScheduleEnrolledDtoInput,
    @Req() req: Request,
  ): Promise<void> {
    // Uma checagem só, no PS: os convocados saem todos dele.
    await this.service.garantirDoCursinho((req.user as User).id, {
      processoId: dto.inscriptionId,
    });
    await this.service.scheduleEnrolled(dto);
  }

  @Patch('reset-student')
  @ApiBearerAuth()
  @UseGuards(PermissionsGuard)
  @SetMetadata(PermissionsGuard.name, Permissions.gerenciarProcessoSeletivo)
  @HttpCode(200) // Define explicitamente o código de status
  async resetStudent(
    @Body()
    { studentId }: { studentId: string },
    @Req() req: Request,
  ): Promise<void> {
    await this.service.garantirDoCursinho((req.user as User).id, {
      estudanteId: studentId,
    });
    await this.service.resetStudent(studentId);
  }

  @Patch('reject-student')
  @ApiBearerAuth()
  @UseGuards(PermissionsGuard)
  @SetMetadata(PermissionsGuard.name, Permissions.gerenciarProcessoSeletivo)
  @HttpCode(200) // Define explicitamente o código de status
  async rejectStudent(
    @Body() { studentId, reason }: { studentId: string; reason: string },
    @Req() req: Request,
  ): Promise<void> {
    await this.service.garantirDoCursinho((req.user as User).id, {
      estudanteId: studentId,
    });
    await this.service.rejectStudent(studentId, reason);
  }

  @Patch('class')
  @ApiBearerAuth()
  @UseGuards(PermissionsGuard)
  @SetMetadata(PermissionsGuard.name, Permissions.gerenciarTurmas)
  async updateClass(
    @Body() dto: UpdateClassDTOInput,
    @Req() req: Request,
  ): Promise<void> {
    // ⚠️ A turma também: sem ela, o cursinho move o próprio aluno para uma
    // turma de outro.
    await this.service.garantirDoCursinho((req.user as User).id, {
      estudanteId: dto.studentId,
      turmaId: dto.classId,
    });
    await this.service.updateClass(dto.studentId, dto.classId);
  }

  @Get('enrolled')
  @ApiBearerAuth()
  @UseGuards(PermissionsGuard)
  @SetMetadata(PermissionsGuard.name, Permissions.visualizarEstudantes)
  async getEnrolled(
    @Query() query: GetEnrolleds,
    @Req() req: Request,
  ): Promise<GetEnrolledDtoOutput> {
    // Evita erros de parsing de JSON

    return await this.service.getEnrolled({
      page: query.page,
      limit: query.limit,
      userId: (req.user as User).id,
      filter: query.filter,
      sort: query.sort,
      inscriptionCourseId: query.inscriptionId,
      year: query.year,
      applicationStatus: query.applicationStatus,
      search: query.search,
    });
  }

  @Get('enrolled/export')
  @ApiBearerAuth()
  @UseGuards(PermissionsGuard)
  // Exportar exige mais que ver a tela: a planilha leva contato e documento
  // para fora, num arquivo que circula muito mais facil.
  @SetMetadata(PermissionsGuard.name, Permissions.gerenciarEstudantes)
  @Throttle({
    default: {
      ttl: THROTTLE_CONFIG.EXPORT_STUDENTS.ttl,
      limit: THROTTLE_CONFIG.EXPORT_STUDENTS.limit,
    },
  })
  @ApiResponse({
    status: 200,
    description: 'exporta a listagem de matriculados em xlsx',
  })
  async exportEnrolled(
    @Query() query: GetEnrolleds,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    return await this.service.exportEnrolledToExcel(
      {
        userId: (req.user as User).id,
        filter: query.filter,
        sort: query.sort,
        inscriptionCourseId: query.inscriptionId,
        year: query.year,
        applicationStatus: query.applicationStatus,
        search: query.search,
        // sem `columns`, o servico cai na selecao padrao — que sao as mesmas
        // colunas fixas de antes deste recurso
        columns: query.columns
          ? query.columns
              .split(',')
              .map((coluna) => coluna.trim())
              .filter(Boolean)
          : undefined,
      },
      res,
    );
  }

  @Get('enrolled/export/columns')
  @ApiBearerAuth()
  @UseGuards(PermissionsGuard)
  @SetMetadata(PermissionsGuard.name, Permissions.gerenciarEstudantes)
  @ApiResponse({
    status: 200,
    description: 'colunas que o usuario pode exportar, conforme o papel dele',
  })
  async getExportColumns(@Req() req: Request) {
    return await this.service.getExportColumns((req.user as User).id);
  }

  @Patch('enrollment-cancelled')
  @ApiBearerAuth()
  @UseGuards(PermissionsGuard)
  @SetMetadata(PermissionsGuard.name, Permissions.gerenciarEstudantes)
  async cancelEnrolled(
    @Body() { studentId, reason }: { studentId: string; reason: string },
    @Req() req: Request,
  ): Promise<void> {
    await this.service.garantirDoCursinho((req.user as User).id, {
      estudanteId: studentId,
    });
    return await this.service.cancelEnrolled(studentId, reason);
  }

  @Patch('active-enrolled')
  @ApiBearerAuth()
  @UseGuards(PermissionsGuard)
  @SetMetadata(PermissionsGuard.name, Permissions.gerenciarEstudantes)
  async activeEnrolled(
    @Body() { studentId }: { studentId: string },
    @Req() req: Request,
  ) {
    await this.service.garantirDoCursinho((req.user as User).id, {
      estudanteId: studentId,
    });
    return await this.service.activeEnrolled(studentId);
  }

  @Patch('profile-image')
  @ApiBearerAuth()
  @UseGuards(PermissionsGuard)
  @SetMetadata(PermissionsGuard.name, Permissions.gerenciarEstudantes)
  @UseInterceptors(FileInterceptor('file'))
  async updateProfilePhotoByStudent(
    @UploadedFile() file: Express.Multer.File,
    @Req() req: Request,
  ) {
    await this.service.garantirDoCursinho((req.user as User).id, {
      estudanteId: req.body.studentId,
    });
    return await this.service.updateProfilePhotoByStudent(
      file,
      req.body.studentId,
    );
  }

  @Get('summary')
  async getSummary() {
    return await this.service.getSummary();
  }

  @Get('registration-monitoring')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  async getRegistrationMonitoring(@Req() req: Request) {
    return await this.service.getRegistrationMonitoring((req.user as User).id);
  }

  /**
   * Os detalhes de uma inscrição do próprio estudante (tickets/065-02) — o
   * "Ver detalhes" de /acompanhamento. Só `JwtAuthGuard`: quem pode ler é
   * decidido no service (o dono da inscrição, e mais ninguém).
   */
  @Get('registration-monitoring/:studentId')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @ApiResponse({
    status: 200,
    description: 'Retorna os detalhes da inscrição do próprio estudante',
  })
  async getOwnRegistrationDetails(
    @Param('studentId') studentId: string,
    @Req() req: Request,
  ): Promise<OwnRegistrationDetailsDtoOutput> {
    return await this.service.getOwnRegistrationDetails(
      studentId,
      (req.user as User).id,
    );
  }

  @Get('enrollment-certificate/:studentId')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @ApiResponse({
    status: 200,
    description: 'Declaração de matrícula gerada com sucesso',
  })
  async getEnrollmentCertificate(
    @Param('studentId') studentId: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const pdfFile = await this.service.generateEnrollmentCertificate(
      studentId,
      (req.user as User).id,
    );

    res.setHeader('Content-Type', pdfFile.mimetype);
    res.setHeader(
      'Content-Disposition',
      'attachment; filename=' + pdfFile.originalname,
    );
    res.send(pdfFile.buffer);
  }

  @Post('verify-enrollment-status')
  @HttpCode(200)
  @ApiResponse({
    status: 200,
    description:
      'Verificação pública do status de matrícula do estudante por CPF e código de matrícula',
  })
  async verifyEnrollmentStatus(
    @Body() dto: VerifyEnrollmentStatusDtoInput,
  ): Promise<VerifyEnrollmentStatusDtoOutput> {
    return await this.service.verifyEnrollmentStatus(
      dto.cpf,
      dto.enrollmentCode,
    );
  }

  @Patch('declaration-documents')
  @ApiResponse({
    status: 200,
    description: 'Upload de documentos para declaração de interesse',
  })
  @UseInterceptors(FilesInterceptor('files', 10))
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  async submitDocuments(
    @UploadedFiles() files: Express.Multer.File[],
    @Req() req: Request,
  ) {
    await this.service.submitDocuments(
      files || [],
      req.body.studentId,
      (req.user as User).id,
    );
  }

  @Patch('declaration-photo')
  @ApiResponse({
    status: 200,
    description: 'Upload de foto carteirinha para declaração de interesse',
  })
  @UseInterceptors(FileInterceptor('photo'))
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  async submitPhoto(
    @UploadedFile() photo: Express.Multer.File,
    @Req() req: Request,
  ) {
    await this.service.submitPhoto(
      photo,
      req.body.studentId,
      (req.user as User).id,
    );
  }

  @Patch('declaration-survey')
  @ApiResponse({
    status: 200,
    description: 'Envio de pesquisa para declaração de interesse',
  })
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  async submitSurvey(@Body() dto: SubmitSurveyDtoInput, @Req() req: Request) {
    await this.service.submitSurvey(
      dto.areaInterest,
      dto.selectedCourses,
      dto.studentId,
      (req.user as User).id,
    );
  }

  @Patch('declaration-confirm')
  @ApiResponse({
    status: 200,
    description: 'Confirmação final da declaração de interesse',
  })
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  async confirmDeclaration(
    @Body() dto: ConfirmDeclarationDtoInput,
    @Req() req: Request,
  ) {
    const declarationContext = {
      userAgent: (req.headers['user-agent'] as string) || undefined,
      ip:
        (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() ??
        req.socket?.remoteAddress,
    };
    await this.service.confirmDeclaration(
      dto.studentId,
      (req.user as User).id,
      declarationContext,
    );
  }

  @Patch(':id/dados-cadastrais')
  @ApiBearerAuth()
  @UseGuards(PermissionsGuard)
  @SetMetadata(PermissionsGuard.name, Permissions.gerenciarEstudantes)
  @ApiResponse({
    status: 200,
    description:
      'Corrige dados cadastrais da matrícula (tickets/068 04) e devolve os detalhes',
  })
  async corrigirDadosCadastrais(
    @Param('id') id: string,
    @Body() dto: CorrecaoCadastralDtoInput,
    @Req() req: Request,
  ): Promise<GetSubscribersDtoOutput> {
    const userId = (req.user as User).id;
    await this.service.garantirDoCursinho(userId, { estudanteId: id });
    return await this.service.corrigirDadosCadastrais(id, userId, dto);
  }

  @Get(':id/details')
  @ApiBearerAuth()
  @UseGuards(PermissionsGuard)
  @SetMetadata(PermissionsGuard.name, Permissions.visualizarEstudantes)
  @ApiResponse({
    status: 200,
    description: 'Retorna detalhes completos de um estudante',
  })
  async getStudentDetails(
    @Param('id') id: string,
    @Req() req: Request,
  ): Promise<GetSubscribersDtoOutput> {
    return await this.service.getStudentDetails(id, (req.user as User).id);
  }
}
