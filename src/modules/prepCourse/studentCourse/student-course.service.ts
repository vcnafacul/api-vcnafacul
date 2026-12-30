import {
  ConflictException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Cron, CronExpression } from '@nestjs/schedule';
import * as ExcelJS from 'exceljs';
import {
  DEFAULT_EXPORT_COLUMNS,
  EXPORT_COLUMNS,
  EXPORT_COLUMNS_BY_KEY,
  ExportColumn,
  ExportJoin,
} from './export-columns';
import { Response } from 'express';
import * as dayjs from 'dayjs';
import { Permissions } from 'src/modules/role/permissions/permissions';
import { RoleService } from 'src/modules/role/role.service';
import { Status } from 'src/modules/simulado/enum/status.enum';
import { CreateUserDtoInput } from 'src/modules/user/dto/create.dto.input';
import { CreateFlow } from 'src/modules/user/enum/create-flow';
import { UserRepository } from 'src/modules/user/user.repository';
import { UserService } from 'src/modules/user/user.service';
import { CreateSubmissionDtoInput } from 'src/modules/vcnafacul-form/submission/dto/create-submission.dto.input';
import { SubmissionService } from 'src/modules/vcnafacul-form/submission/submission.service';
import { EMAIL_CONFIG } from 'src/shared/config/email.config';
import { BaseService } from 'src/shared/modules/base/base.service';
import {
  Filter,
  GetAllInput,
  Sort,
} from 'src/shared/modules/base/interfaces/get-all.input';
import {
  cancelledStudentsByClassIdKey,
  presenceByClassIdKey,
} from '../class/class-cache-keys';
import { CacheService } from 'src/shared/modules/cache/cache.service';
import { EnvService } from 'src/shared/modules/env/env.service';
import { BlobService } from 'src/shared/services/blob/blob-service';
import { EmailService } from 'src/shared/services/email/email.service';
import { DiscordWebhook } from 'src/shared/services/webhooks/discord';
import { adjustDate } from 'src/utils/adjustDate';
import { maskCpf } from 'src/utils/maskCpf';
import { maskEmail } from 'src/utils/maskEmail';
import { maskPhone } from 'src/utils/maskPhone';
import { maskRg } from 'src/utils/maskRg';
import { parseUserAgentForDisplay } from 'src/shared/utils/parse-user-agent';
import { EntityTarget, IsNull, Not, ObjectLiteral } from 'typeorm';
import { Class } from '../class/class.entity';
import { ClassRepository } from '../class/class.repository';
import { CollaboratorRepository } from '../collaborator/collaborator.repository';
import { GetSubscribersDtoOutput } from '../InscriptionCourse/dtos/get-subscribers.dto.output';
import { InscriptionCourse } from '../InscriptionCourse/inscription-course.entity';
import { InscriptionCourseService } from '../InscriptionCourse/inscription-course.service';
import { LogPartner } from '../partnerPrepCourse/log-partner/log-partner.entity';
import { LogPartnerRepository } from '../partnerPrepCourse/log-partner/log-partner.repository';
import { PartnerPrepCourse } from '../partnerPrepCourse/partner-prep-course.entity';
import { PartnerPrepCourseService } from '../partnerPrepCourse/partner-prep-course.service';
import { DocumentStudent } from './documents/document-students.entity';
import { DocumentStudentRepository } from './documents/document-students.repository';
import { CreateLegalGuardianInput } from './dtos/create-legal-guardian.dto.input';
import { CreateStudentCourseInput } from './dtos/create-student-course.dto.input';
import { CreateStudentCourseOutput } from './dtos/create-student-course.dto.output';
import {
  GetEnrolledDtoOutput,
  StudentsDtoOutput,
} from './dtos/get-enrolled.dto.output';
import { OwnRegistrationDetailsDtoOutput } from './dtos/own-registration-details.dto.output';
import { RegistrationMonitoringDtoOutput } from './dtos/registrion-monitoring.dto.output';
import { ScheduleEnrolledDtoInput } from './dtos/schedule-enrolled.dto.input';
import { VerifyDeclaredInterestDtoOutput } from './dtos/verify-declared-interest.dto.out';
import {
  EnrollmentPeriodStatus,
  VerifyEnrollmentStatusDtoOutput,
} from './dtos/verify-enrollment-status.dto.output';
import { StatusApplication } from './enums/stastusApplication';
import { mensagemDeMatriculaAtiva } from './matricula-ativa';
import { LegalGuardian } from './legal-guardian/legal-guardian.entity';
import { LegalGuardianRepository } from './legal-guardian/legal-guardian.repository';
import { LogStudent } from './log-student/log-student.entity';
import { DESCRICAO_DA_REATIVACAO } from './log-student/descricoes-do-log';
import { PushDaInscricaoService } from './push-da-inscricao.service';
import { LogStudentRepository } from './log-student/log-student.repository';
import { StudentCourse } from './student-course.entity';
import { StudentCourseRepository } from './student-course.repository';
import { EnrollmentCertificate } from './types/enrollment-certificate';
import { RegistrationPrefillDtoOutput } from './dtos/registration-prefill.dto.output';
import { SocioeconomicAnswer } from './types/student-course-full';
import { createEnrollmentCertificate } from './utils/create-enrollment-certificate';
import { CorrecaoCadastralDtoInput } from './dtos/correcao-cadastral.dto.input';
import { AuditLog } from 'src/modules/audit-log/audit-log.entity';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { respostaComoTexto } from './utils/resposta-como-texto';
import { AggregatePeriodDtoInput } from 'src/shared/dtos/aggregate-period.dto.input';
import { AggregateStudentCoursePeriodDtoOutput } from './dtos/aggregate-student-course-period.dto.output';
import { PropositoDoToken } from 'src/shared/auth/token-de-email';
import { tem } from 'src/modules/role/permissoes-efetivas';
import { isMinor } from 'src/utils/age';

/** Quantas vezes tentar outro número de matrícula se o gerado já foi usado. */
const TENTATIVAS_DO_NUMERO = 5;

@Injectable()
export class StudentCourseService extends BaseService<StudentCourse> {
  private readonly logger = new Logger(StudentCourseService.name);
  constructor(
    private readonly repository: StudentCourseRepository,
    private readonly documentRepository: DocumentStudentRepository,
    @Inject('BlobService') private readonly blobService: BlobService,
    private readonly inscriptionCourseService: InscriptionCourseService,
    private readonly partnerPrepCourseService: PartnerPrepCourseService,
    private readonly userService: UserService,
    private readonly userRepository: UserRepository,
    private readonly legalGuardianRepository: LegalGuardianRepository,
    private readonly jwtService: JwtService,
    private readonly emailService: EmailService,
    private readonly logStudentRepository: LogStudentRepository,
    private readonly logPartnerRepository: LogPartnerRepository,
    private envService: EnvService,
    private readonly collaboratorRepository: CollaboratorRepository,
    private readonly classRepository: ClassRepository,
    private readonly discordWebhook: DiscordWebhook,
    private readonly roleService: RoleService,
    private readonly cache: CacheService,
    private readonly submissionService: SubmissionService,
    private readonly pushDaInscricao: PushDaInscricaoService,
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {
    super(repository);
  }

  async create(
    dto: CreateStudentCourseInput,
  ): Promise<CreateStudentCourseOutput> {
    const inscriptionCourse = await this.inscriptionCourseService.findOneBy({
      id: dto.inscriptionId,
    });

    if (!inscriptionCourse) {
      throw new HttpException(
        'No active inscription course for this partner prep course',
        HttpStatus.BAD_REQUEST,
      );
    }

    if (inscriptionCourse.actived !== Status.Approved) {
      throw new HttpException(
        'Processo Seletivo não está ativo',
        HttpStatus.BAD_REQUEST,
      );
    }

    this.ensureStudentNotAlreadySubscribe(inscriptionCourse, dto.userId);

    if (
      isMinor(dto.birthday) &&
      (!dto.legalGuardian ||
        !dto.legalGuardian.fullName ||
        !dto.legalGuardian.cpf ||
        !dto.legalGuardian.phone ||
        !dto.legalGuardian.family_relationship)
    ) {
      throw new HttpException(
        'The full Legal guardian information is required for minors',
        HttpStatus.BAD_REQUEST,
      );
    }

    // tickets/073 04: a inscrição só grava na matrícula. Da conta vêm o id e o
    // e-mail; nome, nascimento e endereço são os do formulário.
    const user = await this.userService.findOneBy({ id: dto.userId });
    // tickets/069: o e-mail da inscrição (e o destino da confirmação) é o da
    // conta, como o userId — o do corpo deixava inscrever com o e-mail alheio.
    dto.email = user.email;

    const studentCourse = await this.createStudentCourse(
      dto,
      inscriptionCourse.partnerPrepCourse,
      inscriptionCourse,
    );

    const submissionDto: CreateSubmissionDtoInput = {
      inscriptionId: inscriptionCourse.id,
      userId: user.id,
      studentId: studentCourse.id,
      answers: dto.socioeconomic,
    };

    await this.submissionService.createSubmission(submissionDto);

    if (isMinor(dto.birthday)) {
      await this.createLegalGuardian(dto.legalGuardian, studentCourse);
    }

    const representatives =
      await this.collaboratorRepository.findCollaboratorsByPermission(
        Permissions.gerenciarProcessoSeletivo,
        inscriptionCourse.partnerPrepCourse.id,
      );

    const log = new LogStudent();
    log.studentId = studentCourse.id;
    log.applicationStatus = StatusApplication.UnderReview;
    log.description = 'Inscrição realizada';
    await this.logStudentRepository.create(log);

    await this.sendEmailConfirmation(
      dto,
      representatives.map((rep) => rep.user.email),
      inscriptionCourse.partnerPrepCourse.geo.name,
    );

    // Sem await: a resposta da inscrição não espera o FCM (e nunca falha por ele).
    void this.pushDaInscricao.avisar(
      user.id,
      inscriptionCourse.partnerPrepCourse.geo?.name,
      studentCourse.id,
    );

    return { id: studentCourse.id } as CreateStudentCourseOutput;
  }

  async createUser(userDto: CreateUserDtoInput, inscriptionId: string) {
    const user = await this.userService.createUser(userDto);
    const token = await this.jwtService.signAsync(
      {
        user: { id: user.id, flow: CreateFlow.CREATE_STUDENT, inscriptionId },
        typ: PropositoDoToken.confirmarEmail,
      },
      { expiresIn: '2h' },
    );
    await this.emailService.sendCreateUser(user, token);
  }

  async updateProfilePhotoByStudent(
    file: Express.Multer.File,
    studentId: string,
  ) {
    const student = await this.repository.findOneBy({ id: studentId });
    if (!student) {
      throw new HttpException('Estudante não encontrado', HttpStatus.NOT_FOUND);
    }
    try {
      await this.blobService.deleteFile(
        student.photo,
        this.envService.get('BUCKET_PROFILE'),
      );
    } catch (error) {
      const log = new LogStudent();
      log.studentId = student.id;
      log.applicationStatus = student.applicationStatus;
      log.description = `Erro ao deletar foto de perfil antiga - ${error}`;
      await this.logStudentRepository.create(log);
    }
    const fileKey = await this.blobService.uploadFile(
      file,
      this.envService.get('BUCKET_PROFILE'),
    );
    student.photo = fileKey;

    const log = new LogStudent();
    log.studentId = student.id;
    log.applicationStatus = student.applicationStatus;
    log.description = 'Atualizou foto de perfil';
    await this.logStudentRepository.create(log);

    await this.repository.update(student);
    return fileKey;
  }

  /**
   * Garante que estudante, turma e/ou processo seletivo são do cursinho de
   * quem chama — senão **404** (card `isolamento-entre-cursinhos/01`).
   *
   * ⚠️ **Por que na fronteira, e não dentro de cada método.** As rotas de
   * gestão exigiam só a permissão, e a permissão é de colaborador de UM
   * cursinho: sem esta checagem ela valia em todos. Mas `confirmEnrolled`,
   * `cancelEnrolled`, `activeEnrolled` e `updateClass` também são chamados por
   * outros fluxos e pelos testes, sem usuário nenhum — mudar a assinatura
   * deles espalharia a mudança. Cada rota chama isto antes de agir, e há um
   * e2e por rota provando que chama.
   *
   * ⚠️ 404 e não 403, e a mesma mensagem para "de outro cursinho" e "não
   * existe": não confirmar que o registro existe em outro cursinho.
   */
  async garantirDoCursinho(
    userId: string,
    alvo: { estudanteId?: string; turmaId?: string; processoId?: string },
  ): Promise<void> {
    const cursinho = await this.partnerPrepCourseService.getByUserId(userId);
    // As mensagens são as que cada rota já devolvia para "não existe" — o
    // client não percebe diferença entre inexistente e de outro cursinho.
    const checagens: [
      EntityTarget<ObjectLiteral>,
      string | undefined,
      string,
    ][] = [
      [StudentCourse, alvo.estudanteId, 'Estudante não encontrado'],
      [Class, alvo.turmaId, 'Turma não encontrada'],
      [InscriptionCourse, alvo.processoId, 'Processo Seletivo nao encontrado'],
    ];
    for (const [entidade, id, mensagem] of checagens) {
      if (
        id &&
        !(await this.repository.doCursinho(entidade, id, cursinho.id))
      ) {
        throw new HttpException(mensagem, HttpStatus.NOT_FOUND);
      }
    }
  }

  /**
   * A inscrição `studentId` **do usuário logado**, ou 404.
   *
   * ⚠️ **O dono é filtro da busca, não uma checagem depois dela.** As rotas da
   * declaração de interesse tiram o `studentId` do corpo da requisição, e só
   * exigiam login: qualquer usuário logado com o id de uma inscrição convocada
   * subia a foto dela, respondia a pesquisa e **confirmava a declaração no
   * lugar dela**. Com `userId` no `where`, inscrição alheia simplesmente não é
   * encontrada — não existe checagem separada que alguém esqueça de escrever.
   *
   * ⚠️ **404, e não 403:** "não é sua" e "não existe" recebem a mesma resposta,
   * para não confirmar a existência da inscrição de outra pessoa.
   */
  private async inscricaoDoUsuario(
    studentId: string,
    usuarioId: string,
  ): Promise<StudentCourse> {
    const student = await this.repository.findOneBy({
      id: studentId,
      userId: usuarioId,
    });
    if (!student) {
      throw new HttpException('Estudante não encontrado', HttpStatus.NOT_FOUND);
    }
    return student;
  }

  async declaredInterest(
    files: Array<Express.Multer.File>,
    photo: Express.Multer.File,
    areaInterest: string[],
    selectedCourses: string[],
    studentId: string,
    usuarioId: string,
    declarationContext?: { userAgent?: string; ip?: string },
  ) {
    const student = await this.inscricaoDoUsuario(studentId, usuarioId);
    if (student.applicationStatus === StatusApplication.DeclaredInterest) {
      throw new HttpException(
        'Você já declarou interesse neste Processo Seletivo',
        HttpStatus.BAD_REQUEST,
      );
    }
    if (student.applicationStatus !== StatusApplication.CalledForEnrollment) {
      throw new HttpException(
        'Apenas estudantes convocados para matricular podem declarar interesse',
        HttpStatus.BAD_REQUEST,
      );
    }
    const exprires = new Date(Date.now() + 1000 * 60 * 60 * 24 * 90);
    await Promise.all(
      files.map(async (file) => {
        const fileKey = await this.blobService.uploadFile(
          file,
          this.envService.get('BUCKET_STUDENT_DOC'),
          exprires,
        );
        const document: DocumentStudent = new DocumentStudent();
        document.key = fileKey;
        document.exprires = exprires;
        document.name = file.originalname;
        document.studentCourse = student.id;

        await this.documentRepository.create(document);
      }),
    );
    const fileKey = await this.blobService.uploadFile(
      photo,
      this.envService.get('BUCKET_PROFILE'),
    );

    student.applicationStatus = StatusApplication.DeclaredInterest;
    student.areaInterest = JSON.stringify(areaInterest);
    student.selectedCourses = JSON.stringify(selectedCourses);
    student.photo = fileKey;

    const log = new LogStudent();
    log.studentId = student.id;
    log.applicationStatus = StatusApplication.DeclaredInterest;
    log.description = 'Declarou interesse';
    this.fillDeclarationContext(log, declarationContext);
    await this.logStudentRepository.create(log);

    await this.repository.update(student);
  }

  private fillDeclarationContext(
    log: LogStudent,
    context?: { userAgent?: string; ip?: string },
  ): void {
    if (!context) return;
    if (context.userAgent) {
      log.userAgent =
        context.userAgent.length > 500
          ? context.userAgent.slice(0, 500)
          : context.userAgent;
      const parsed = parseUserAgentForDisplay(context.userAgent);
      log.browser = parsed.browser.slice(0, 100);
      log.os = parsed.os.slice(0, 100);
      log.device = parsed.device.slice(0, 50);
    }
    if (context.ip) {
      log.ip = context.ip.length > 45 ? context.ip.slice(0, 45) : context.ip;
    }
  }

  /**
   * Documento da declaração de interesse — só do cursinho de quem pede.
   *
   * ⚠️ **O cursinho no filtro, antes do cache.** A chave vinha da URL e bastava
   * a permissão: colaborador de qualquer cursinho baixava RG e comprovantes de
   * estudante de outro. O cache fica DEPOIS da checagem — senão o arquivo
   * cacheado para o dono seria servido a quem não é.
   *
   * ⚠️ 404, e não 403: não confirmar que o documento existe em outro cursinho.
   */
  async getDocument(fileKey: string, userId: string) {
    const cursinho = await this.partnerPrepCourseService.getByUserId(userId);
    const doCursinho = await this.documentRepository.pertenceAoCursinho(
      fileKey,
      cursinho.id,
    );
    if (!doCursinho) {
      throw new HttpException('Documento não encontrado', HttpStatus.NOT_FOUND);
    }
    //cache
    const cachedFile = await this.cache.wrap<{
      buffer: string;
      contentType: string;
    }>(
      `document:${fileKey}`,
      async () => {
        return await this.blobService.getFile(
          fileKey,
          this.envService.get('BUCKET_STUDENT_DOC'),
        );
      },
      60 * 60 * 24 * 1000 * 7,
    );
    return cachedFile;
  }

  async getProfilePhoto(fileKey: string) {
    //cache
    const cachedFile = await this.cache.wrap<{
      buffer: string;
      contentType: string;
    }>(
      `profile:photo:${fileKey}`,
      async () => {
        return await this.blobService.getFile(
          fileKey,
          this.envService.get('BUCKET_PROFILE'),
        );
      },
      60 * 60 * 24 * 1000 * 7,
    );
    return cachedFile;
  }

  async getUserInfoToInscription(
    inscriptionId: string,
    userId: string,
  ): Promise<RegistrationPrefillDtoOutput> {
    const inscription =
      await this.inscriptionCourseService.getById(inscriptionId);

    if (!inscription) {
      throw new NotFoundException('Processo Seletivo não encontrado');
    }

    const isAlreadyEnrolled = inscription.students.some(
      (student) => student.userId === userId,
    );

    if (isAlreadyEnrolled) {
      throw new ConflictException(
        'Você já realizou a inscrição neste Processo Seletivo.',
      );
    }

    const conta = await this.userService.findUserById(userId);
    return RegistrationPrefillDtoOutput.de(
      conta,
      await this.repository.findLatestByUserId(userId),
    );
  }

  async updateIsFreeInfo(id: string, isFree: boolean) {
    const student = await this.repository.findOneBy({ id });
    if (!student) {
      throw new HttpException('Estudante não encontrado', HttpStatus.NOT_FOUND);
    }

    if (student.applicationStatus !== StatusApplication.UnderReview) {
      throw new HttpException(
        'Não é possível alterar informações do estudantes. Status Block',
        HttpStatus.BAD_REQUEST,
      );
    }

    student.isFree = isFree;
    student.applicationStatus = StatusApplication.UnderReview;
    await this.repository.update(student);

    const log = new LogStudent();
    log.studentId = student.id;
    log.applicationStatus = StatusApplication.UnderReview;
    log.description = isFree
      ? 'Alterou status para isento'
      : 'Alterou status para pagante';
    await this.logStudentRepository.create(log);
  }

  async updateSelectEnrolled(id: string, enrolled: boolean) {
    const student = await this.repository.findOneBy({ id });
    if (!student) {
      throw new HttpException('Estudante não encontrado', HttpStatus.NOT_FOUND);
    }
    const inscription = await this.inscriptionCourseService.findOneBy({
      id: student.inscriptionCourse.id,
    });
    if (student.applicationStatus === StatusApplication.Enrolled) {
      throw new HttpException(
        'Não é possível alterar status de convocação de estudantes matriculados',
        HttpStatus.BAD_REQUEST,
      );
    }

    if (
      student.applicationStatus !== StatusApplication.UnderReview &&
      (student.applicationStatus !== StatusApplication.CalledForEnrollment ||
        new Date() >= new Date(student.selectEnrolledAt))
    ) {
      throw new HttpException(
        'Não é possível alterar informações do estudantes. Status Block',
        HttpStatus.BAD_REQUEST,
      );
    }
    const log = new LogStudent();
    log.studentId = student.id;
    if (!enrolled) {
      student.selectEnrolled = false;
      log.description =
        'Alterou status de convocação para não convocar estudante';
    } else {
      student.selectEnrolled = true;
      log.description = 'Alterou status de convocação para convocar estudante';
    }
    student.applicationStatus = StatusApplication.UnderReview;
    log.applicationStatus = StatusApplication.UnderReview;
    student.selectEnrolledAt = null;
    student.limitEnrolledAt = null;
    if (student.waitingList) {
      student.waitingList = false;
      await this.inscriptionCourseService.removeStudentWaitingList(
        student,
        inscription,
      ); // remove student from waiting list already update the student and the inscription
    } else {
      await this.repository.update(student);
    }
    await this.logStudentRepository.create(log);
  }

  /*************  ✨ Codeium Command ⭐  *************/
  /**
 * Schedules enrolled students for a given inscription course within the specified date range.
 * 
 * @param inscriptionId - The ID of the inscription course for which students are to be scheduled.
 * @param data_start - The start date of the scheduling period.
 * @param data_end - The end date of the scheduling period.
 * 
 * This method retrieves all students who have been selected as enrolled for the specified
/******  2841cc7f-0642-4e69-8de6-526055053514  *******/
  async scheduleEnrolled({
    inscriptionId,
    data_start,
    data_end,
  }: ScheduleEnrolledDtoInput) {
    const inscription = await this.inscriptionCourseService.findOneBy({
      id: inscriptionId,
    });
    if (!inscription) {
      throw new HttpException(
        'Processo Seletivo nao encontrado',
        HttpStatus.NOT_FOUND,
      );
    }
    const students = await this.repository.findAllBy({
      page: 1,
      limit: 9999,
      where: { selectEnrolled: true, inscriptionCourse: inscription },
    });
    if (students.data.length === 0) {
      throw new HttpException(
        'Nenhum estudante selecionado',
        HttpStatus.BAD_REQUEST,
      );
    }
    const data_convocacao = new Date(data_start);
    data_convocacao.setHours(0, 0, 0, 0);

    const data_limite_convocacao = new Date(data_end);
    data_limite_convocacao.setDate(data_limite_convocacao.getDate() + 1);
    data_limite_convocacao.setHours(0, 0, 0, 0);
    await this.repository.scheduleEnrolled(
      students.data.map((student) => student.id),
      data_convocacao,
      data_limite_convocacao,
    );
    await Promise.all(
      students.data.map(async (student) => {
        const log = new LogStudent();
        log.studentId = student.id;
        log.description = `Convocado para matricular em ${data_convocacao.toLocaleDateString(
          'pt-BR',
        )} com limite de concovação para ${data_limite_convocacao.toLocaleDateString(
          'pt-BR',
        )}`;
        log.applicationStatus = StatusApplication.CalledForEnrollment;
        await this.logStudentRepository.create(log);
      }),
    );
  }

  async confirmEnrolled(id: string, classId: string) {
    const student = await this.repository.findOneBy({ id });
    if (!student) {
      throw new HttpException('Estudante não encontrado', HttpStatus.NOT_FOUND);
    }
    const class_ = await this.classRepository.findOneById(classId);
    if (!class_) {
      throw new HttpException('Turma não encontrada', HttpStatus.NOT_FOUND);
    }

    const inscriptionCourse = await this.inscriptionCourseService.getById(
      student.inscriptionCourse?.id,
    );
    if (inscriptionCourse?.isTest) {
      throw new HttpException(
        'Não é possível matricular o estudante em um processo seletivo marcado como teste',
        HttpStatus.BAD_REQUEST,
      );
    }

    // O número de matrícula leva o ano do período letivo (tickets/085). Antes de
    // gravar: sem período, o updateClass quebrava com o estudante já matriculado.
    if (!class_.coursePeriod) {
      throw new HttpException(
        'Esta turma não tem período letivo. Defina o período antes de matricular.',
        HttpStatus.BAD_REQUEST,
      );
    }
    if (class_.coursePeriod.endDate < new Date()) {
      throw new HttpException(
        'Essa turma já encerrou as atividades letivas',
        HttpStatus.BAD_REQUEST,
      );
    }
    if (student.applicationStatus !== StatusApplication.DeclaredInterest) {
      throw new HttpException(
        'Não é possível confirmar estudantes matriculados que não declarou interesse',
        HttpStatus.NOT_FOUND,
      );
    } else {
      // tickets/035: ANTES de gerar o número de matrícula — bloquear depois
      // queimaria um código.
      await this.garantirSemOutraMatriculaAtiva(student, 'matricular');
      const numero = await this.gravarMatricula(
        student,
        class_.coursePeriod.year,
      );
      await this.updateClass(id, classId);

      const log = new LogStudent();
      log.studentId = student.id;
      log.applicationStatus = StatusApplication.Enrolled;
      log.description = `Numero de Matrícula: ${numero}`;
      await this.logStudentRepository.create(log);
    }
  }

  async resetStudent(id: string) {
    const student = await this.repository.findOneBy({ id });
    if (!student) {
      throw new HttpException('Estudante não encontrado', HttpStatus.NOT_FOUND);
    }
    if (student.applicationStatus === StatusApplication.Enrolled) {
      throw new HttpException(
        'Não é possivel resetar estudante matriculado',
        HttpStatus.BAD_REQUEST,
      );
    }
    // O codigo de matricula e o fato irreversivel: e atribuido junto com o
    // status Matriculado e nunca e limpo em lugar nenhum do codigo. Checar so
    // o status deixava passar Matricula Cancelada e Matricula Encerrada,
    // produzindo um registro contraditorio — com codigo de matricula e status
    // de candidato — que aparece na listagem de estudantes e nao casa com
    // nenhuma das opcoes do filtro de status.
    //
    // As duas checagens coexistem: no fluxo real status e codigo andam juntos,
    // mas um registro marcado como Matriculado sem codigo (estado que so se
    // alcanca escrevendo direto no banco) tambem nao deve ser resetado.
    if (student.cod_enrolled) {
      throw new HttpException(
        'Não é possível resetar estudante que já possui matrícula',
        HttpStatus.BAD_REQUEST,
      );
    }
    student.applicationStatus = StatusApplication.UnderReview;
    student.selectEnrolled = false;
    student.isFree = true;
    student.selectEnrolledAt = null;
    student.limitEnrolledAt = null;
    student.documentsDone = false;
    student.photoDone = false;
    student.surveyDone = false;
    student.photo = null;

    await this.documentRepository.deleteByStudentCourseId(student.id);

    if (student.waitingList) {
      const inscription = await this.inscriptionCourseService.findOneBy({
        id: student.inscriptionCourse.id,
      });
      student.waitingList = false;
      await this.inscriptionCourseService.removeStudentWaitingList(
        student,
        inscription,
      ); // remove student from waiting list already update the student and the inscription
    }

    await this.repository.update(student);

    const log = new LogStudent();
    log.studentId = student.id;
    log.applicationStatus = StatusApplication.UnderReview;
    log.description = 'Estudante resetado';
    await this.logStudentRepository.create(log);
  }

  async rejectStudent(id: string, reason: string) {
    const student = await this.repository.findOneBy({ id });
    if (!student) {
      throw new HttpException('Estudante não encontrado', HttpStatus.NOT_FOUND);
    }
    if (student.applicationStatus === StatusApplication.Enrolled) {
      throw new HttpException(
        'Não é possivel rejeitar estudante matriculado',
        HttpStatus.BAD_REQUEST,
      );
    }
    student.applicationStatus = StatusApplication.Rejected;
    await this.repository.update(student);

    const log = new LogStudent();
    log.studentId = student.id;
    log.applicationStatus = StatusApplication.Rejected;
    log.description = reason || 'Estudante indeferido';
    await this.logStudentRepository.create(log);
  }

  async verifyDeclaredInterest(
    inscriptinId: string,
    userId: string,
  ): Promise<VerifyDeclaredInterestDtoOutput> {
    const inscriptin = await this.inscriptionCourseService.findOneBy({
      id: inscriptinId,
    });
    if (!inscriptin) {
      throw new HttpException(
        'Processo Seletivo não encontrado',
        HttpStatus.NOT_FOUND,
      );
    }
    const student = await this.repository.getStudentByUserIdAndInscriptionId(
      userId,
      inscriptin.id,
    );
    if (!student) {
      throw new HttpException('Estudante não encontrado', HttpStatus.NOT_FOUND);
    }
    let declared = false;
    if (
      student.applicationStatus === StatusApplication.DeclaredInterest ||
      student.applicationStatus === StatusApplication.Enrolled
    ) {
      declared = true;
    }
    const today = new Date();
    return {
      requestDocuments: inscriptin.requestDocuments,
      convocated:
        student.applicationStatus === StatusApplication.CalledForEnrollment,
      declared,
      expired: student.limitEnrolledAt < today,
      studentId: student.id,
      isFree: student.isFree,
      documentsDone: student.documentsDone,
      photoDone: student.photoDone,
      surveyDone: student.surveyDone,
    };
  }

  async submitDocuments(
    files: Array<Express.Multer.File>,
    studentId: string,
    usuarioId: string,
  ) {
    const student = await this.inscricaoDoUsuario(studentId, usuarioId);
    if (student.applicationStatus !== StatusApplication.CalledForEnrollment) {
      throw new HttpException(
        'Apenas estudantes convocados podem enviar documentos',
        HttpStatus.BAD_REQUEST,
      );
    }
    if (student.documentsDone) {
      throw new HttpException(
        'Documentos já foram enviados',
        HttpStatus.BAD_REQUEST,
      );
    }
    const inscription = await this.inscriptionCourseService.findOneBy({
      id: student.inscriptionCourse.id,
    });
    if (!inscription || !inscription.requestDocuments) {
      throw new HttpException(
        'Este processo seletivo não exige documentos',
        HttpStatus.BAD_REQUEST,
      );
    }

    const exprires = new Date(Date.now() + 1000 * 60 * 60 * 24 * 90);
    await Promise.all(
      files.map(async (file) => {
        const fileKey = await this.blobService.uploadFile(
          file,
          this.envService.get('BUCKET_STUDENT_DOC'),
          exprires,
        );
        const document = new DocumentStudent();
        document.key = fileKey;
        document.exprires = exprires;
        document.name = file.originalname;
        document.studentCourse = student.id;
        await this.documentRepository.create(document);
      }),
    );

    student.documentsDone = true;
    await this.repository.update(student);

    const log = new LogStudent();
    log.studentId = student.id;
    log.applicationStatus = StatusApplication.CalledForEnrollment;
    log.description = 'Enviou documentos';
    await this.logStudentRepository.create(log);
  }

  async submitPhoto(
    photo: Express.Multer.File,
    studentId: string,
    usuarioId: string,
  ) {
    const student = await this.inscricaoDoUsuario(studentId, usuarioId);
    if (student.applicationStatus !== StatusApplication.CalledForEnrollment) {
      throw new HttpException(
        'Apenas estudantes convocados podem enviar foto',
        HttpStatus.BAD_REQUEST,
      );
    }
    if (student.photoDone) {
      throw new HttpException('Foto já foi enviada', HttpStatus.BAD_REQUEST);
    }
    const inscription = await this.inscriptionCourseService.findOneBy({
      id: student.inscriptionCourse.id,
    });
    if (inscription?.requestDocuments && !student.documentsDone) {
      throw new HttpException(
        'É necessário enviar os documentos antes da foto',
        HttpStatus.BAD_REQUEST,
      );
    }

    const fileKey = await this.blobService.uploadFile(
      photo,
      this.envService.get('BUCKET_PROFILE'),
    );
    student.photo = fileKey;
    student.photoDone = true;
    await this.repository.update(student);

    const log = new LogStudent();
    log.studentId = student.id;
    log.applicationStatus = StatusApplication.CalledForEnrollment;
    log.description = 'Enviou foto carteirinha';
    await this.logStudentRepository.create(log);
  }

  async submitSurvey(
    areaInterest: string[],
    selectedCourses: string[],
    studentId: string,
    usuarioId: string,
  ) {
    const student = await this.inscricaoDoUsuario(studentId, usuarioId);
    if (student.applicationStatus !== StatusApplication.CalledForEnrollment) {
      throw new HttpException(
        'Apenas estudantes convocados podem responder pesquisa',
        HttpStatus.BAD_REQUEST,
      );
    }
    if (student.surveyDone) {
      throw new HttpException(
        'Pesquisa já foi respondida',
        HttpStatus.BAD_REQUEST,
      );
    }
    if (!student.photoDone) {
      throw new HttpException(
        'É necessário enviar a foto antes da pesquisa',
        HttpStatus.BAD_REQUEST,
      );
    }

    student.areaInterest = JSON.stringify(areaInterest);
    student.selectedCourses = JSON.stringify(selectedCourses);
    student.surveyDone = true;
    await this.repository.update(student);

    const log = new LogStudent();
    log.studentId = student.id;
    log.applicationStatus = StatusApplication.CalledForEnrollment;
    log.description = 'Respondeu pesquisa';
    await this.logStudentRepository.create(log);
  }

  async confirmDeclaration(
    studentId: string,
    usuarioId: string,
    declarationContext?: { userAgent?: string; ip?: string },
  ) {
    const student = await this.inscricaoDoUsuario(studentId, usuarioId);
    if (!student) {
      throw new HttpException('Estudante não encontrado', HttpStatus.NOT_FOUND);
    }
    if (student.applicationStatus !== StatusApplication.CalledForEnrollment) {
      throw new HttpException(
        'Apenas estudantes convocados podem confirmar declaração',
        HttpStatus.BAD_REQUEST,
      );
    }

    const inscription = await this.inscriptionCourseService.findOneBy({
      id: student.inscriptionCourse.id,
    });
    const requiresDocs = inscription?.requestDocuments ?? false;

    if (!student.photoDone || !student.surveyDone) {
      throw new HttpException(
        'É necessário completar todas as etapas antes de confirmar',
        HttpStatus.BAD_REQUEST,
      );
    }
    if (requiresDocs && !student.documentsDone) {
      throw new HttpException(
        'É necessário enviar os documentos antes de confirmar',
        HttpStatus.BAD_REQUEST,
      );
    }

    student.applicationStatus = StatusApplication.DeclaredInterest;
    await this.repository.update(student);

    const log = new LogStudent();
    log.studentId = student.id;
    log.applicationStatus = StatusApplication.DeclaredInterest;
    log.description = 'Declarou interesse';
    this.fillDeclarationContext(log, declarationContext);
    await this.logStudentRepository.create(log);
  }

  async sendEmailDeclaredInterestById(id: string) {
    const students = await this.repository.findOneToSendEmail(id);
    if (!students) {
      throw new HttpException('Estudante não encontrado', HttpStatus.NOT_FOUND);
    }
    if (students.applicationStatus !== StatusApplication.CalledForEnrollment) {
      throw new HttpException(
        'Estudante nao foi convocado',
        HttpStatus.BAD_REQUEST,
      );
    }
    if (
      students.selectEnrolledAt === null ||
      (students.limitEnrolledAt === null &&
        students.selectEnrolledAt > new Date()) ||
      students.limitEnrolledAt < new Date()
    ) {
      throw new HttpException(
        'O período de convocação não confere com o período permitido para envio do email',
        HttpStatus.BAD_REQUEST,
      );
    }
    const lastLog = students.logs
      .filter((log) => log.description === 'Email de convocação enviado')
      .sort(
        (a, b) =>
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
      )[0];
    const logDate: Date | undefined = lastLog?.createdAt
      ? new Date(lastLog?.createdAt)
      : undefined;
    const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);

    const sended_email_recently: boolean =
      logDate != undefined && logDate.getTime() > oneHourAgo.getTime();
    if (sended_email_recently) {
      throw new HttpException(
        'Email enviado recentemente',
        HttpStatus.BAD_REQUEST,
      );
    }

    const student_name = `${students.firstName} ${students.lastName}`;

    await this.emailService.sendDeclaredInterest(
      student_name,
      students.user.email,
      students.partnerPrepCourse.geo.name,
      students.limitEnrolledAt,
      students.inscriptionCourse.id,
    );

    const log = new LogStudent();
    log.studentId = students.id;
    log.applicationStatus = StatusApplication.CalledForEnrollment;
    log.description = 'Email de convocação enviado';
    await this.logStudentRepository.create(log);
  }

  @Cron(CronExpression.EVERY_DAY_AT_MIDNIGHT, {
    timeZone: 'America/Sao_Paulo',
  })
  async sendEmailDeclaredInterest() {
    try {
      const today = new Date();
      today.setHours(0, 0, 0, 0);

      const students = await this.repository.findAllCompletedBy({
        selectEnrolledAt: today,
        applicationStatus: StatusApplication.CalledForEnrollment,
      });

      const grouped = new Map<string, Map<string, StudentCourse[]>>();

      // Agrupar por inscriptionCourse.id e deadline (normalizado)
      for (const student of students) {
        const courseId = student.inscriptionCourse.id;

        const deadline = new Date(student.limitEnrolledAt);
        deadline.setHours(0, 0, 0, 0); // normalizar a hora
        const deadlineKey = deadline.toISOString(); // usar como chave

        if (!grouped.has(courseId)) {
          grouped.set(courseId, new Map());
        }

        const courseGroup = grouped.get(courseId)!;

        if (!courseGroup.has(deadlineKey)) {
          courseGroup.set(deadlineKey, []);
        }

        courseGroup.get(deadlineKey)!.push(student);
      }

      const chunkSize = EMAIL_CONFIG.MAX_BCC_PER_EMAIL;

      // Mapear quantos estudantes convocados por cursinho parceiro
      const partnerConvocationCount = new Map<
        string,
        { partnerId: string; count: number }
      >();

      for (const [courseId, deadlineGroup] of grouped.entries()) {
        for (const [deadlineKey, courseStudents] of deadlineGroup.entries()) {
          const deadline = new Date(deadlineKey);
          for (let i = 0; i < courseStudents.length; i += chunkSize) {
            const chunk = courseStudents.slice(i, i + chunkSize);

            const bccList = chunk.map((s) => s.user.email);
            const courseName = chunk[0].partnerPrepCourse.geo.name;
            const partnerId = chunk[0].partnerPrepCourse.id;

            try {
              await this.emailService.sendDeclaredInterestBulk(
                bccList,
                courseName,
                deadline,
                courseId,
              );

              await Promise.all(
                chunk.map((student) => {
                  const log = new LogStudent();
                  log.studentId = student.id;
                  log.applicationStatus = StatusApplication.CalledForEnrollment;
                  log.description = 'Email de convocação enviado (em lote)';
                  return this.logStudentRepository.create(log);
                }),
              );

              // Contabilizar convocações por cursinho
              if (partnerConvocationCount.has(partnerId)) {
                const current = partnerConvocationCount.get(partnerId)!;
                current.count += chunk.length;
              } else {
                partnerConvocationCount.set(partnerId, {
                  partnerId,
                  count: chunk.length,
                });
              }
              this.logger.log(
                `Email de convocação enviado para ${bccList.length} estudantes do curso ${courseName}`,
              );
            } catch (error) {
              this.discordWebhook.sendMessage(
                `Erro ao enviar email para inscrição ${courseId}, deadline ${deadlineKey}, chunk: ${bccList.join(
                  ', ',
                )}.\nErro: ${error.message}`,
              );
            }

            // Delay maior entre chunks para evitar rate limiting
            await new Promise((res) =>
              setTimeout(res, EMAIL_CONFIG.DELAY_BETWEEN_CHUNKS_MS),
            );
          }
        }
      }

      // Criar logs para cada cursinho parceiro com o total de convocações
      for (const { partnerId, count } of partnerConvocationCount.values()) {
        const logPartner = new LogPartner();
        logPartner.partnerId = partnerId;
        logPartner.description = `Convocação enviada para ${count} estudante${count > 1 ? 's' : ''}`;
        await this.logPartnerRepository.create(logPartner);
      }
    } catch (error) {
      this.discordWebhook.sendMessage(
        `Erro grave ao enviar emails de convocação: ${error.message}`,
      );
    }
  }

  @Cron(CronExpression.EVERY_DAY_AT_MIDNIGHT, {
    timeZone: 'America/Sao_Paulo',
  })
  async verifyLostEnrolled() {
    try {
      const students = await this.repository.getNotConfirmedEnrolled();

      if (students.length === 0) return; // Evita processamento desnecessário

      await this.repository.notConfirmedEnrolled();

      const chunkSize = 50;
      for (let i = 0; i < students.length; i += chunkSize) {
        const chunk = students.slice(i, i + chunkSize);

        const results = await Promise.allSettled(
          chunk.map(async (student) => {
            try {
              const log = new LogStudent();
              log.studentId = student.id;
              log.applicationStatus = StatusApplication.MissedDeadline;
              log.description = 'Matrícula perdida';
              await this.logStudentRepository.create(log);
            } catch (error) {
              throw { studentId: student.id, error: error.message };
            }
          }),
        );

        const failedLogs = results
          .filter((result) => result.status === 'rejected')
          .map((result) => (result as PromiseRejectedResult).reason);

        if (failedLogs.length > 0) {
          await this.discordWebhook.sendMessage(
            `Erro ao registrar matrícula perdida para: ${failedLogs
              .map((s) => `ID: ${s.studentId}`)
              .join(', ')}`,
          );
        }
      }
    } catch (error) {
      this.discordWebhook.sendMessage(
        `Erro grave ao processar matrículas perdidas: ${error.message}`,
      );
    }
  }

  async updateClass(studentId: string, classId: string) {
    const student = await this.repository.findOneBy({ id: studentId });
    if (!student) {
      throw new HttpException('Estudante não encontrado', HttpStatus.NOT_FOUND);
    }
    const class_ = await this.classRepository.findOneById(classId);
    if (!class_) {
      throw new HttpException('Turma não encontrada', HttpStatus.NOT_FOUND);
    }
    if (class_.coursePeriod.endDate < new Date()) {
      throw new HttpException('Turma já encerrada', HttpStatus.BAD_REQUEST);
    }
    // Cancelado ou encerrado mudava de turma sem aparecer nela (nem na
    // chamada) e inflava os "Inscritos" (tickets-documentacao, card 15).
    if (student.applicationStatus !== StatusApplication.Enrolled) {
      throw new HttpException(
        'Só é possível alterar a turma de um estudante matriculado',
        HttpStatus.BAD_REQUEST,
      );
    }
    // Lida antes da atribuicao: so invalidar o destino deixaria a turma de
    // origem exibindo um aluno que ja saiu.
    const turmaDeOrigemId = student.class?.id;
    student.class = class_;
    await this.repository.update(student);
    await this.invalidateClassCache(turmaDeOrigemId, class_.id);

    const log = new LogStudent();
    log.studentId = student.id;
    log.applicationStatus = student.applicationStatus;
    log.description = `Atribuído à Turma: ${class_.name} (${class_.coursePeriod?.year || 'N/A'})`;
    await this.logStudentRepository.create(log);
  }

  /**
   * Escopo da listagem de matriculados: cursinho do requisitante + processo
   * seletivo + status. Compartilhado com a exportacao — se cada fluxo montasse
   * o seu, a planilha deixaria de bater com a tela.
   */
  private async buildEnrolledWhere({
    userId,
    inscriptionCourseId,
    applicationStatus,
  }: {
    userId: string;
    inscriptionCourseId?: string;
    applicationStatus?: StatusApplication;
  }) {
    const partnerPrepCourse =
      await this.partnerPrepCourseService.getByUserId(userId);

    if (!partnerPrepCourse) {
      throw new HttpException(
        'Cursinho Parceiro não encontrado',
        HttpStatus.NOT_FOUND,
      );
    }

    const where: Record<string, unknown> = {
      partnerPrepCourse,
      cod_enrolled: Not(IsNull()),
    };

    if (inscriptionCourseId) {
      const inscriptionCourse = await this.inscriptionCourseService.findOneBy({
        id: inscriptionCourseId,
      });
      if (!inscriptionCourse) {
        throw new HttpException(
          'Processo Seletivo não encontrado',
          HttpStatus.NOT_FOUND,
        );
      }
      where.inscriptionCourse = inscriptionCourse;
    }

    if (applicationStatus) {
      where.applicationStatus = applicationStatus;
    }

    return { partnerPrepCourse, where };
  }

  async getEnrolled({
    page,
    limit,
    userId,
    filter,
    sort,
    inscriptionCourseId,
    year,
    applicationStatus,
    search,
  }: GetAllInput & {
    userId: string;
    filter?: Filter;
    sort: Sort;
    inscriptionCourseId?: string;
    year?: number;
    applicationStatus?: StatusApplication;
    search?: string;
  }): Promise<GetEnrolledDtoOutput> {
    const { partnerPrepCourse, where } = await this.buildEnrolledWhere({
      userId,
      inscriptionCourseId,
      applicationStatus,
    });

    // Antes da consulta: a busca só olha o email de quem o vê sem máscara.
    const user = await this.userService.findUserById(userId);
    // tickets/066: vale se algum perfil dá a permissão.
    const manager = tem(user.roles, Permissions.gerenciarEstudantes);
    const admin = tem(user.roles, Permissions.gerenciarProcessoSeletivo);
    this.conferirFiltro(filter, { manager, admin });

    const result = await this.repository.findAllBy({
      where,
      limit,
      page,
      orderBy: sort,
      filters: filter ? [filter] : [],
      year,
      search: search ? { termo: search, incluirEmail: !!manager } : undefined,
    });

    return {
      name: partnerPrepCourse.geo.name,
      partnerId: partnerPrepCourse.id,
      students: {
        data: result.data.map(
          (student) =>
            ({
              id: student.id,
              name:
                student.useSocialName && student.socialName
                  ? `${student.socialName?.split(' ')[0]} ${student.lastName}`
                  : `${student.firstName} ${student.lastName}`,

              email: manager
                ? student.user.email
                : maskEmail(student.user.email),
              whatsapp: manager
                ? student.whatsapp
                : maskPhone(student.whatsapp),
              urgencyPhone: student.urgencyPhone,
              cpf: admin ? student.cpf : maskCpf(student.cpf),
              applicationStatus: student.applicationStatus,
              cod_enrolled: student.cod_enrolled,
              birthday: student.birthday,
              photo: student.photo,
              class: {
                id: student.class?.id,
                name: student.class?.name,
                year: student.class?.coursePeriod?.year || 0,
                endDate: student.class?.coursePeriod?.endDate,
              },
              inscriptionCourse: {
                id: student.inscriptionCourse?.id,
                name: student.inscriptionCourse?.name,
              },
            }) as unknown as StudentsDtoOutput,
        ),
        totalItems: result.totalItems,
        page: page,
        limit: limit,
      },
    };
  }

  /** Lote da leitura em blocos da exportacao. */
  private static readonly EXPORT_BATCH_SIZE = 500;

  /**
   * Exporta a listagem de matriculados em XLSX, respeitando os mesmos filtros
   * e ordenacao da tela.
   *
   * Le em lotes e escreve direto no workbook, em vez de carregar tudo em
   * memoria. Os lookups de cursinho, usuario e papel ficam fora do laco: em
   * exportacao paginada pelo front eles se repetiriam a cada requisicao.
   */
  /**
   * Colunas que o usuario pode escolher, ja filtradas pelo papel dele.
   *
   * O modal do front consome isto em vez de manter a propria lista: duas
   * listas divergiriam sem erro de compilacao, e a de permissao tem que valer
   * no servidor de qualquer forma.
   */
  async getExportColumns(userId: string) {
    const { manager, admin } = await this.resolveExportPermissions(userId);

    return EXPORT_COLUMNS.filter((column) =>
      this.podeOferecer(column, { manager, admin }),
    ).map((column) => ({
      key: column.key,
      label: column.label,
      group: column.group,
      // o front avisa no modal que o valor vira mascarado
      masked: !this.podeVerEmClaro(column, { manager, admin }),
      default: DEFAULT_EXPORT_COLUMNS.includes(column.key),
    }));
  }

  private async resolveExportPermissions(userId: string) {
    const user = await this.userService.findUserById(userId);
    // tickets/066: vale se algum perfil dá a permissão.
    return {
      manager: tem(user.roles, Permissions.gerenciarEstudantes),
      admin: tem(user.roles, Permissions.gerenciarProcessoSeletivo),
    };
  }

  private podeOferecer(
    column: ExportColumn,
    { manager, admin }: { manager: boolean; admin: boolean },
  ) {
    if (!column.requires) return true;
    if (column.requires === Permissions.gerenciarEstudantes) return manager;
    if (column.requires === Permissions.gerenciarProcessoSeletivo) return admin;
    return true;
  }

  private podeVerEmClaro(
    column: ExportColumn,
    { manager, admin }: { manager: boolean; admin: boolean },
  ) {
    if (!column.clearRequires) return true;
    if (column.clearRequires === Permissions.gerenciarEstudantes) {
      return manager;
    }
    if (column.clearRequires === Permissions.gerenciarProcessoSeletivo) {
      return admin;
    }
    return true;
  }

  /**
   * tickets/084: filtra por email, telefone e CPF só quem os vê completos, a
   * mesma regra da busca por texto.
   *
   * ⚠️ Lookup por chave, como no repository: `filter[field][]=cpf` chega como
   * lista e escaparia de uma comparação com `===`.
   */
  private conferirFiltro(
    filter: Filter | undefined,
    { manager, admin }: { manager: boolean; admin: boolean },
  ): void {
    if (!filter) return;
    const permitido: Record<string, boolean> = {
      email: !!manager,
      whatsapp: !!manager,
      cpf: !!admin,
    };
    if (permitido[filter.field] === false) {
      throw new HttpException(
        `Sem permissão para filtrar por ${filter.field}`,
        HttpStatus.FORBIDDEN,
      );
    }
  }

  /**
   * Exporta a listagem de matriculados em XLSX, respeitando os mesmos filtros
   * e ordenacao da tela e apenas as colunas pedidas.
   *
   * Le em lotes e escreve direto no workbook, em vez de carregar tudo em
   * memoria. Os lookups de cursinho, usuario e papel ficam fora do laco: em
   * exportacao paginada pelo front eles se repetiriam a cada requisicao.
   */
  async exportEnrolledToExcel(
    {
      userId,
      filter,
      sort,
      inscriptionCourseId,
      year,
      applicationStatus,
      columns,
      search,
    }: {
      userId: string;
      filter?: Filter;
      sort?: Sort;
      inscriptionCourseId?: string;
      year?: number;
      applicationStatus?: StatusApplication;
      columns?: string[];
      search?: string;
    },
    res: Response,
  ): Promise<void> {
    const { partnerPrepCourse, where } = await this.buildEnrolledWhere({
      userId,
      inscriptionCourseId,
      applicationStatus,
    });

    const { manager, admin } = await this.resolveExportPermissions(userId);
    this.conferirFiltro(filter, { manager, admin });
    const selecionadas = this.resolveExportColumns(columns, { manager, admin });

    const joins = new Set<ExportJoin>(
      selecionadas.flatMap((column) => (column.join ? [column.join] : [])),
    );

    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Estudantes');
    sheet.addRow(selecionadas.map((column) => column.label));
    sheet.getRow(1).font = { bold: true };

    let offset = 0;
    for (;;) {
      const batch = await this.repository.findEnrolledBatchForExport({
        where,
        orderBy: sort,
        filters: filter ? [filter] : [],
        year,
        // A planilha tem de bater com a tela, busca inclusa.
        search: search ? { termo: search, incluirEmail: !!manager } : undefined,
        offset,
        limit: StudentCourseService.EXPORT_BATCH_SIZE,
        joins,
      });

      if (batch.length === 0) break;

      batch.forEach((student) => {
        sheet.addRow(
          selecionadas.map((column) =>
            this.valorDaColuna(column, student, { manager, admin }),
          ),
        );
      });

      if (batch.length < StudentCourseService.EXPORT_BATCH_SIZE) break;
      offset += StudentCourseService.EXPORT_BATCH_SIZE;
    }

    const partes = [
      'estudantes',
      partnerPrepCourse.geo?.name,
      year ? String(year) : null,
      new Date().toISOString().slice(0, 10),
    ].filter(Boolean);
    const fileName = `${partes
      .join('-')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9-]+/g, '-')
      .toLowerCase()}.xlsx`;

    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${encodeURIComponent(fileName)}"`,
    );

    await workbook.xlsx.write(res);
    res.end();
  }

  /**
   * Traduz o `columns` da requisicao em colunas do catalogo, preservando a
   * ordem do catalogo — e nao a ordem em que o usuario clicou, que produziria
   * planilhas com layouts diferentes a cada download.
   */
  private resolveExportColumns(
    columns: string[] | undefined,
    permissoes: { manager: boolean; admin: boolean },
  ): ExportColumn[] {
    const pedidas = columns?.length ? columns : DEFAULT_EXPORT_COLUMNS;

    const desconhecidas = pedidas.filter(
      (key) => !EXPORT_COLUMNS_BY_KEY.has(key),
    );
    if (desconhecidas.length) {
      throw new HttpException(
        `Coluna não suportada: ${desconhecidas.join(', ')}`,
        HttpStatus.BAD_REQUEST,
      );
    }

    const semPermissao = pedidas
      .map((key) => EXPORT_COLUMNS_BY_KEY.get(key))
      .filter((column) => !this.podeOferecer(column, permissoes));
    if (semPermissao.length) {
      throw new HttpException(
        `Sem permissão para exportar: ${semPermissao
          .map((column) => column.label)
          .join(', ')}`,
        HttpStatus.FORBIDDEN,
      );
    }

    const escolhidas = new Set(pedidas);
    return EXPORT_COLUMNS.filter((column) => escolhidas.has(column.key));
  }

  private valorDaColuna(
    column: ExportColumn,
    student: StudentCourse,
    permissoes: { manager: boolean; admin: boolean },
  ): string | number | Date {
    const claro = this.podeVerEmClaro(column, permissoes);
    const user = student.user;

    switch (column.key) {
      case 'cod_enrolled':
        return student.cod_enrolled ?? '';
      // tickets/068: nome e nascimento vêm da matrícula, não do perfil global.
      case 'name':
        return student.useSocialName && student.socialName
          ? `${student.socialName?.split(' ')[0]} ${student.lastName}`
          : `${student.firstName} ${student.lastName}`;
      case 'socialName':
        return student.socialName ?? '';
      case 'birthday':
        return student.birthday
          ? new Date(student.birthday).toLocaleDateString('pt-BR')
          : '';
      case 'age':
        return StudentCourseService.calcularIdade(student.birthday);

      // As mesmas regras de mascara da listagem. Divergir aqui trocaria uma
      // melhoria de conveniencia por vazamento de dado pessoal — em arquivo,
      // que circula muito mais facil que uma tela.
      case 'email':
        return claro ? user.email : maskEmail(user.email);
      case 'whatsapp':
        return claro ? (student.whatsapp ?? '') : maskPhone(student.whatsapp);
      case 'urgencyPhone':
        return claro
          ? (student.urgencyPhone ?? '')
          : maskPhone(student.urgencyPhone);
      case 'cpf':
        return claro ? student.cpf : maskCpf(student.cpf);
      case 'rg':
        return claro ? (student.rg ?? '') : maskRg(student.rg);
      case 'uf':
        return student.uf ?? '';

      case 'street':
        return student.street ?? '';
      case 'number':
        return student.number ?? '';
      case 'complement':
        return student.complement ?? '';
      case 'neighborhood':
        return student.neighborhood ?? '';
      case 'postalCode':
        return student.postalCode ?? '';
      case 'city':
        return student.city ?? '';
      case 'state':
        return student.state ?? '';

      case 'schoolYear':
        return student.class?.coursePeriod?.year ?? '';
      case 'inscriptionCourse':
        return student.inscriptionCourse?.name ?? '';
      case 'class':
        return student.class?.name ?? '';
      case 'applicationStatus':
        return student.applicationStatus;
      case 'createdAt':
        return student.createdAt
          ? new Date(student.createdAt).toLocaleDateString('pt-BR')
          : '';
      case 'isFree':
        return student.isFree ? 'Sim' : 'Não';
      case 'waitingList':
        return student.waitingList ? 'Sim' : 'Não';
      case 'selectEnrolledAt':
        return student.selectEnrolledAt
          ? new Date(student.selectEnrolledAt).toLocaleDateString('pt-BR')
          : '';
      case 'limitEnrolledAt':
        return student.limitEnrolledAt
          ? new Date(student.limitEnrolledAt).toLocaleDateString('pt-BR')
          : '';
      case 'cancelledAt': {
        const log = StudentCourseService.ultimoCancelamento(student);
        return log ? new Date(log.createdAt).toLocaleDateString('pt-BR') : '';
      }
      case 'cancelJustification':
        return (
          StudentCourseService.ultimoCancelamento(student)?.description ?? ''
        );

      case 'documentsDone':
        return student.documentsDone ? 'Sim' : 'Não';
      case 'photoDone':
        return student.photoDone ? 'Sim' : 'Não';
      case 'surveyDone':
        return student.surveyDone ? 'Sim' : 'Não';
      case 'lastAccess':
        return user.lastAccess
          ? new Date(user.lastAccess).toLocaleDateString('pt-BR')
          : '';

      case 'guardianName':
        return student.legalGuardian?.fullName ?? '';
      case 'guardianRelationship':
        return student.legalGuardian?.family_relationship ?? '';
      case 'guardianPhone':
        return claro
          ? (student.legalGuardian?.phone ?? '')
          : maskPhone(student.legalGuardian?.phone);

      case 'areaInterest':
        return StudentCourseService.listaJson(student.areaInterest);
      case 'selectedCourses':
        return StudentCourseService.listaJson(student.selectedCourses);

      default:
        return '';
    }
  }

  /**
   * O fluxo permite cancelar → reativar → cancelar, entao pode haver mais de
   * um log. A ordenacao e feita aqui, e nao no SQL, para nao depender da ordem
   * em que o TypeORM hidrata a colecao.
   */
  private static ultimoCancelamento(student: StudentCourse) {
    return [...(student.logs ?? [])]
      .filter(
        (log) =>
          log.applicationStatus === StatusApplication.EnrollmentCancelled,
      )
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
  }

  private static listaJson(valor?: string): string {
    if (!valor) return '';
    try {
      const parsed = JSON.parse(valor);
      return Array.isArray(parsed) ? parsed.join(', ') : String(parsed ?? '');
    } catch {
      // o campo e `text` livre: se nao for JSON, vale mais devolver cru do que
      // derrubar a exportacao inteira
      return valor;
    }
  }

  private static calcularIdade(birthday?: Date | string): number | string {
    if (!birthday) return '';
    const nascimento = new Date(birthday);
    const hoje = new Date();
    let idade = hoje.getFullYear() - nascimento.getFullYear();
    const mes = hoje.getMonth() - nascimento.getMonth();
    if (mes < 0 || (mes === 0 && hoje.getDate() < nascimento.getDate())) {
      idade--;
    }
    return idade;
  }

  async cancelEnrolled(studentId: string, reason: string) {
    const student = await this.repository.findOneBy({ id: studentId });
    if (!student) {
      throw new HttpException('Estudante não encontrado', HttpStatus.NOT_FOUND);
    }
    if (student.applicationStatus !== StatusApplication.Enrolled) {
      throw new HttpException(
        'Só é possível cancelar uma matrícula ativa',
        HttpStatus.BAD_REQUEST,
      );
    }
    student.applicationStatus = StatusApplication.EnrollmentCancelled;
    await this.repository.update(student);
    await this.invalidateClassCache(student.class?.id);

    const log = new LogStudent();
    log.studentId = student.id;
    log.applicationStatus = StatusApplication.EnrollmentCancelled;
    log.description = reason || 'Matrícula cancelada';
    await this.logStudentRepository.create(log);
  }

  async activeEnrolled(studentId: string) {
    const student = await this.repository.findOneBy({ id: studentId });
    if (!student) {
      throw new HttpException('Estudante não encontrado', HttpStatus.NOT_FOUND);
    }
    if (student.applicationStatus !== StatusApplication.EnrollmentCancelled) {
      throw new HttpException(
        'Só é possível reativar uma matrícula cancelada',
        HttpStatus.BAD_REQUEST,
      );
    }
    // tickets/035: enquanto estava cancelada, o aluno pode ter sido
    // matriculado em outro lugar.
    await this.garantirSemOutraMatriculaAtiva(student, 'reativar a matrícula');
    student.applicationStatus = StatusApplication.Enrolled;
    await this.repository.update(student);
    await this.invalidateClassCache(student.class?.id);

    const log = new LogStudent();
    log.studentId = student.id;
    log.applicationStatus = StatusApplication.Enrolled;
    log.description = DESCRICAO_DA_REATIVACAO;
    await this.logStudentRepository.create(log);
  }

  /**
   * Um usuário tem no máximo UMA matrícula ativa, somando todos os cursinhos
   * (tickets/035). Inscrever-se em outro processo continua livre; o bloqueio é
   * aqui, nos dois caminhos que gravam `Matriculado`: `confirmEnrolled` e
   * `activeEnrolled`.
   */
  private async garantirSemOutraMatriculaAtiva(
    student: StudentCourse,
    acao: 'matricular' | 'reativar a matrícula',
  ) {
    const outra = await this.repository.buscarOutraMatriculaAtiva(
      student.userId,
      student.id,
    );
    if (!outra) return;

    const periodo = outra.class?.coursePeriod;
    throw new HttpException(
      mensagemDeMatriculaAtiva(acao, {
        cursinho: outra.partnerPrepCourse?.geo?.name ?? null,
        periodo: periodo
          ? {
              nome: periodo.name,
              ano: periodo.year,
              inicio: periodo.startDate,
              fim: periodo.endDate,
            }
          : null,
      }),
      HttpStatus.BAD_REQUEST,
    );
  }

  /**
   * Derruba as duas chaves da tela de Turma: a dos estudantes ativos (com as
   * metricas de presenca) e a dos cancelados. As duas guardam listas de
   * estudantes, e cancelar, reativar ou transferir uma matricula move o
   * estudante de uma para a outra — sem isso a tela serve dados defasados ate
   * o TTL, e o aluno some de uma visao sem aparecer na outra.
   *
   * Aceita ids indefinidos porque o estudante pode nao ter turma.
   */
  private async invalidateClassCache(...classIds: (string | undefined)[]) {
    const ids = new Set(classIds.filter((id): id is string => !!id));
    await Promise.all(
      [...ids].flatMap((id) => [
        this.cache.del(presenceByClassIdKey(id)),
        this.cache.del(cancelledStudentsByClassIdKey(id)),
      ]),
    );
  }

  /**
   * Matricula com o próximo número do ano e o devolve. Quem já tem número (foi
   * matriculado antes) continua com o mesmo. Duas confirmações ao mesmo tempo
   * leem o mesmo "maior" e o índice único recusa a segunda: ela pega o número
   * seguinte e tenta de novo (tickets/085). Qualquer outro erro sobe.
   */
  private async gravarMatricula(
    student: StudentCourse,
    ano: number,
  ): Promise<string> {
    for (let i = 0; i < TENTATIVAS_DO_NUMERO; i++) {
      const numero =
        student.cod_enrolled || (await this.generateEnrolledCode(ano));
      try {
        if (await this.repository.matricularComNumero(student.id, numero)) {
          return numero;
        }
      } catch (erro) {
        const { code, sqlMessage } = erro as {
          code?: string;
          sqlMessage?: string;
        };
        const numeroRepetido =
          code === 'ER_DUP_ENTRY' && sqlMessage?.includes(`'${numero}'`);
        if (!numeroRepetido) throw erro;
        // Quem ficou com o número pode ser esta mesma pessoa, em outro cursinho.
        await this.garantirSemOutraMatriculaAtiva(student, 'matricular');
        continue;
      }
      throw new HttpException(
        'Este estudante já foi matriculado. Atualize a página.',
        HttpStatus.BAD_REQUEST,
      );
    }
    throw new HttpException(
      'Não foi possível gerar o número de matrícula. Tente novamente.',
      HttpStatus.CONFLICT,
    );
  }

  /**
   * Ano do período letivo + 4 dígitos: 20270001, 20270002... A sequência é uma
   * por ano, somando todos os cursinhos (tickets/085). Olhar só a faixa do ano
   * é o que deixa matricular em 2026 e 2027 ao mesmo tempo.
   */
  private async generateEnrolledCode(ano: number): Promise<string> {
    const primeiro = ano * 10000 + 1;
    const ultimo = ano * 10000 + 9999;
    const maior = await this.repository.getLastEnrollmentNumber(
      primeiro,
      ultimo,
    );
    if (maior === ultimo) {
      throw new HttpException(
        `O limite de matrículas de ${ano} foi atingido. Fale com a administração do projeto.`,
        HttpStatus.BAD_REQUEST,
      );
    }
    return String(maior === null ? primeiro : maior + 1);
  }

  private ensureStudentNotAlreadySubscribe(
    inscriptionCourse: InscriptionCourse,
    userId: string,
  ) {
    if (
      inscriptionCourse.students?.some((student) => student.userId === userId)
    ) {
      throw new HttpException(
        'Student already subscribe in this inscription course',
        HttpStatus.BAD_REQUEST,
      );
    }
  }

  private async createStudentCourse(
    dto: CreateStudentCourseInput,
    partnerPrepCourse: PartnerPrepCourse,
    inscriptionCourse: InscriptionCourse,
  ): Promise<StudentCourse> {
    const studentCourse: StudentCourse = Object.assign(new StudentCourse(), {
      userId: dto.userId,
      firstName: dto.firstName,
      lastName: dto.lastName,
      birthday: dto.birthday,
      socialName: dto.socialName || null,
      useSocialName: !!dto.socialName,
      rg: dto.rg,
      uf: dto.uf || '',
      cpf: dto.cpf,
      email: dto.email,
      whatsapp: dto.whatsapp,
      urgencyPhone: dto.urgencyPhone,
      street: dto.street,
      number: dto.number,
      complement: dto.complement,
      neighborhood: dto.neighborhood,
      postalCode: dto.postalCode,
      city: dto.city,
      state: dto.state,
      partnerPrepCourse: partnerPrepCourse,
      socioeconomic: JSON.stringify(dto.socioeconomic),
    });

    studentCourse.inscriptionCourse = inscriptionCourse;

    return this.repository.create(studentCourse);
  }

  private async createLegalGuardian(
    guardianDto: CreateLegalGuardianInput,
    studentCourse: StudentCourse,
  ) {
    const legalGuardian = Object.assign(new LegalGuardian(), {
      fullName: guardianDto.fullName,
      rg: guardianDto.rg,
      uf: guardianDto.uf,
      cpf: guardianDto.cpf,
      phone: guardianDto.phone,
      studentCourse: studentCourse,
      family_relationship: guardianDto.family_relationship,
    });

    await this.legalGuardianRepository.create(legalGuardian);
  }

  private getUniqueQuestions = (socioeconomic: SocioeconomicAnswer[]) => {
    const questions = new Set();

    socioeconomic.forEach((socioItem) => {
      questions.add(socioItem.question);
    });

    return Array.from(questions) as string[]; // Converte o Set para array
  };

  private flattenData = (student: CreateStudentCourseInput) => {
    const flattenedItem: any = { ...student };

    const birthday = dayjs(flattenedItem.birthday).format('DD/MM/YYYY');

    // Remover o campo "socioeconomic" original se não quiser mantê-lo
    delete flattenedItem.socioeconomic;
    delete flattenedItem.partnerPrepCourse;
    delete flattenedItem.userId;
    flattenedItem['Nome'] = flattenedItem.firstName;
    delete flattenedItem.firstName;
    flattenedItem['Sobrenome'] = flattenedItem.lastName;
    delete flattenedItem.lastName;
    flattenedItem['Nome Social'] = flattenedItem.socialName;
    delete flattenedItem.socialName;
    flattenedItem['Data de Nascimento'] = birthday;
    delete flattenedItem.birthday;
    flattenedItem['RG'] = flattenedItem.rg;
    delete flattenedItem.rg;
    flattenedItem['UF'] = flattenedItem.uf;
    delete flattenedItem.uf;
    flattenedItem['CPF'] = flattenedItem.cpf;
    delete flattenedItem.cpf;
    flattenedItem['E-mail'] = flattenedItem.email;
    delete flattenedItem.email;
    flattenedItem['WhatsApp'] = flattenedItem.whatsapp;
    delete flattenedItem.whatsapp;
    flattenedItem['Telefone de Emergência'] = flattenedItem.urgencyPhone;
    delete flattenedItem.urgencyPhone;
    flattenedItem['Rua'] = flattenedItem.street;
    delete flattenedItem.street;
    flattenedItem['Número'] = flattenedItem.number;
    delete flattenedItem.number;
    flattenedItem['Complemento'] = flattenedItem.complement;
    delete flattenedItem.complement;
    flattenedItem['CEP'] = flattenedItem.postalCode;
    delete flattenedItem.postalCode;
    flattenedItem['Cidade'] = flattenedItem.city;
    delete flattenedItem.city;
    flattenedItem['Estado'] = flattenedItem.state;
    delete flattenedItem.state;
    flattenedItem['Bairro'] = flattenedItem.neighborhood;
    delete flattenedItem.neighborhood;
    flattenedItem['Nome do Responsável'] =
      flattenedItem.legalGuardian?.fullName;
    flattenedItem['RG do Responsável'] = flattenedItem.legalGuardian?.rg;
    flattenedItem['UF do Responsável'] = flattenedItem.legalGuardian?.uf;
    flattenedItem['CPF do Responsável'] = flattenedItem.legalGuardian?.cpf;
    flattenedItem['Telefone do Responsável'] =
      flattenedItem.legalGuardian?.phone;
    flattenedItem['Parentesco'] =
      flattenedItem.legalGuardian?.family_relationship;
    delete flattenedItem.legalGuardian;

    const questions = this.getUniqueQuestions(student.socioeconomic);

    // Preenche as respostas socioeconômicas
    questions.forEach((question) => {
      // Encontra a resposta para a pergunta atual
      const socioItem = student.socioeconomic.find(
        (item) => item.question === question,
      );

      // Se a pergunta tiver uma resposta, coloca-a na coluna, senão deixa vazio
      if (!socioItem) flattenedItem[question] = '';
      else {
        const answer = respostaComoTexto(socioItem);
        flattenedItem[question] = flattenedItem[question]
          ? `${flattenedItem[question]}, ${answer}`
          : answer;
      }
    });

    return flattenedItem as object;
  };

  private async sendEmailConfirmation(
    student: CreateStudentCourseInput,
    emailRepresentant: string[],
    nome_cursinho: string,
  ) {
    const studentFull = this.flattenData(student);
    await this.emailService.sendConfirmationStudentRegister(
      student.email,
      studentFull,
      nome_cursinho,
    );
  }

  async getSummary() {
    return await this.cache.wrap('student:summary', async () => ({
      totalStudents: await this.repository.getTotalEntity(),
      studentEnrolled: await this.repository.getTotalEnrolled(),
      totalStudentsNonTest: await this.repository.getTotalNonTest(),
      studentEnrolledNonTest: await this.repository.getTotalEnrolledNonTest(),
    }));
  }

  async getRegistrationMonitoring(
    userId: string,
  ): Promise<RegistrationMonitoringDtoOutput[]> {
    const students = await this.repository.getRegistrationMonitoring(userId);
    return students.map((student) => {
      return {
        id: student.inscriptionCourse.id,
        studentId: student.id,
        partnerCourseName: student.partnerPrepCourse.geo.name,
        inscriptionName: student.inscriptionCourse.name,
        inscriptionId: student.inscriptionCourse.id,
        status: student.applicationStatus,
        logs: student.logs,
        createdAt: student.createdAt,
      };
    });
  }

  async generateEnrollmentCertificate(studentId: string, userId: string) {
    const student = await this.repository.findOneForCertificate(studentId);

    if (!student) {
      throw new HttpException('Estudante não encontrado', HttpStatus.NOT_FOUND);
    }

    // Verifica se o estudante requisitante é o mesmo do certificado
    // ou se é um colaborador do mesmo cursinho com permissão de gerenciar estudantes
    if (student.userId !== userId) {
      const collaborator =
        await this.collaboratorRepository.findActiveByUserIdWithPrep(userId);
      const user = await this.userRepository.findOneBy({ id: userId });

      const isCollaboratorWithPermission =
        collaborator &&
        tem(user?.roles, Permissions.gerenciarEstudantes) &&
        collaborator.partnerPrepCourse?.id === student.partnerPrepCourse?.id;

      if (!isCollaboratorWithPermission) {
        throw new HttpException(
          'Você não tem permissão para acessar esta declaração',
          HttpStatus.FORBIDDEN,
        );
      }
    }

    // Verifica se o estudante está matriculado
    if (student.applicationStatus !== StatusApplication.Enrolled) {
      throw new HttpException(
        'Apenas estudantes matriculados podem solicitar a declaração',
        HttpStatus.BAD_REQUEST,
      );
    }

    // Verifica se o estudante tem uma turma atribuída
    if (!student.class || !student.class.coursePeriod) {
      throw new HttpException(
        'Estudante não possui turma atribuída',
        HttpStatus.BAD_REQUEST,
      );
    }

    // Busca os logos do cursinho parceiro e do VcNaFacul
    let logoPartner = '';
    let logoVcNaFacul = '';

    try {
      if (student.partnerPrepCourse.logo) {
        const logoFile = await this.getPartnerLogo(
          student.partnerPrepCourse.logo,
        );
        logoPartner = logoFile.buffer;
      }
    } catch (error) {
      this.logger.warn(
        `Erro ao buscar logo do cursinho parceiro: ${error.message}`,
      );
    }

    try {
      // Logo do VcNaFacul (fixo no bucket)
      const vcnafaculLogoFile = await this.getVcNaFaculLogo();
      logoVcNaFacul = vcnafaculLogoFile.buffer;
    } catch (error) {
      this.logger.warn(`Erro ao buscar logo do VcNaFacul: ${error.message}`);
    }

    // Prepara os dados para o certificado
    const studentName =
      student.useSocialName && student.socialName
        ? `${student.socialName} ${student.lastName}`
        : `${student.firstName} ${student.lastName}`;

    const enrollmentData: EnrollmentCertificate = {
      logo: logoPartner,
      logoVcNaFacul: logoVcNaFacul,
      geo: {
        name: student.partnerPrepCourse.geo.name,
        email: student.partnerPrepCourse.geo.email,
        cep: student.partnerPrepCourse.geo.cep,
        state: student.partnerPrepCourse.geo.state,
        city: student.partnerPrepCourse.geo.city,
        neighborhood: student.partnerPrepCourse.geo.neighborhood,
        street: student.partnerPrepCourse.geo.street,
        number: student.partnerPrepCourse.geo.number,
        complement: student.partnerPrepCourse.geo.complement || '',
      },
      student: {
        name: studentName,
        cpf: student.cpf,
      },
      enrollmentCode: student.cod_enrolled,
      coursePeriod: {
        startDate: student.class.coursePeriod.startDate,
        endDate: student.class.coursePeriod.endDate,
      },
    };

    // Obtém a URL do frontend para o QR Code
    // Se não estiver configurado, usa uma URL padrão
    const frontendUrl = this.envService.get('FRONT_URL');

    // Gera o PDF
    const pdfFile = await createEnrollmentCertificate(
      enrollmentData,
      frontendUrl,
    );

    return pdfFile;
  }

  private async getVcNaFaculLogo() {
    const vcnafaculLogoFile = await this.cache.wrap<
      | {
          buffer: string;
          contentType: string;
        }
      | any
    >(
      'vcnafacul:logo',
      async () =>
        await this.blobService.getFile(
          'logo-vcnafacul.png',
          this.envService.get('BUCKET_DOC'),
        ),
    );
    return vcnafaculLogoFile;
  }

  private async getPartnerLogo(partnerId: string) {
    const partnerLogoFile = await this.cache.wrap<
      | {
          buffer: string;
          contentType: string;
        }
      | any
    >(
      `partner:logo:${partnerId}`,
      async () =>
        await this.blobService.getFile(
          partnerId,
          this.envService.get('BUCKET_PARTNERSHIP_DOC'),
        ),
    );
    return partnerLogoFile;
  }

  /**
   * Detalhes completos do estudante.
   *
   * Responde 404 (e nao 403) quando o estudante e de outro cursinho, para nao
   * confirmar que o registro existe. As mascaras seguem as mesmas regras do
   * `getEnrolled`: contatos por `gerenciarEstudantes`, documentos por
   * `gerenciarProcessoSeletivo`.
   */
  /**
   * Correção cadastral do estudante pelo cursinho (tickets/068 04).
   *
   * Corrige na **matrícula** (não no `User`, que é global): nome, sobrenome,
   * nascimento, nome social, `useSocialName`, CPF e nome/CPF do responsável.
   * Tudo numa transação: matrícula, responsável, `log_student` (tipo
   * `Alteração Cadastral`, com a justificativa) e `audit_logs` (quem, e o
   * antes/depois só dos campos que mudaram). O status da matrícula não muda.
   *
   * ⚠️ O CPF é gravado no formato do banco (`000.000.000-00`): é por ele que o
   * QR code da declaração confere a matrícula (`verifyEnrollmentStatus`).
   */
  async corrigirDadosCadastrais(
    studentId: string,
    colaboradorUserId: string,
    dto: CorrecaoCadastralDtoInput,
  ): Promise<GetSubscribersDtoOutput> {
    const student = await this.repository.findOneWithFullDetails(studentId);
    if (!student) {
      throw new HttpException('Estudante não encontrado', HttpStatus.NOT_FOUND);
    }

    const campos: Record<string, { antes: unknown; depois: unknown }> = {};
    const patch: Partial<StudentCourse> = {};
    const muda = <K extends keyof StudentCourse>(
      campo: K,
      depois: StudentCourse[K] | undefined,
      comparar: (v: unknown) => unknown = (v) => v ?? null,
    ) => {
      if (depois === undefined) return;
      if (comparar(student[campo]) === comparar(depois)) return;
      campos[campo as string] = {
        antes: comparar(student[campo]),
        depois: comparar(depois),
      };
      patch[campo] = depois;
    };

    muda('firstName', dto.firstName?.trim());
    muda('lastName', dto.lastName?.trim());
    muda('socialName', dto.socialName?.trim() || undefined);
    muda('useSocialName', dto.useSocialName);
    muda('cpf', dto.cpf ? formatarCpf(dto.cpf) : undefined, (v) =>
      v ? formatarCpf(String(v)) : null,
    );
    if (dto.birthday !== undefined) {
      // Meio-dia UTC: o mesmo dia em todos os fusos do Brasil (UTC-2 a UTC-5),
      // tanto nas telas (que mostram no fuso do navegador) quanto lido pelas
      // partes UTC. À meia-noite UTC o dia anterior aparecia em São Paulo; à
      // meia-noite de São Paulo, nos fusos a oeste (AM, MT, MS, RO, RR, AC).
      const nascimento = new Date(`${dto.birthday}T12:00:00Z`);
      if (Number.isNaN(nascimento.getTime())) {
        throw new HttpException(
          'Data de nascimento inválida',
          HttpStatus.BAD_REQUEST,
        );
      }
      if (nascimento.getTime() >= Date.now()) {
        throw new HttpException(
          'A data de nascimento precisa estar no passado',
          HttpStatus.BAD_REQUEST,
        );
      }
      muda('birthday', nascimento, (v) =>
        v ? new Date(v as string).toISOString().slice(0, 10) : null,
      );
    }

    const usaSocial = patch.useSocialName ?? student.useSocialName;
    const social = patch.socialName ?? student.socialName;
    if (usaSocial && !social) {
      throw new HttpException(
        'Para usar o nome social, preencha o nome social',
        HttpStatus.BAD_REQUEST,
      );
    }

    // Responsável legal: corrige o que existe; cria só se o estudante passa a
    // ser menor; nunca apaga (deixar de ser menor não remove o responsável).
    const responsavel = student.legalGuardian;
    const guardianPatch: Partial<LegalGuardian> = {};
    let novoResponsavel: Partial<LegalGuardian> | null = null;
    // Exige/cria o responsável só quando a data NOVA torna o estudante menor
    // (o card); um menor que já está sem responsável continua corrigível.
    const passaASerMenor =
      patch.birthday !== undefined &&
      !isMinor(student.birthday) &&
      isMinor(patch.birthday);
    if (responsavel) {
      const nome = dto.legalGuardian?.fullName?.trim();
      if (nome !== undefined && nome !== responsavel.fullName) {
        campos['legalGuardian.fullName'] = {
          antes: responsavel.fullName,
          depois: nome,
        };
        guardianPatch.fullName = nome;
      }
      const cpf = dto.legalGuardian?.cpf
        ? formatarCpf(dto.legalGuardian.cpf)
        : undefined;
      if (cpf !== undefined && cpf !== formatarCpf(responsavel.cpf)) {
        campos['legalGuardian.cpf'] = {
          antes: formatarCpf(responsavel.cpf),
          depois: cpf,
        };
        guardianPatch.cpf = cpf;
      }
    } else if (passaASerMenor) {
      const g = dto.legalGuardian;
      if (!g?.fullName || !g.cpf || !g.phone || !g.family_relationship) {
        throw new HttpException(
          'The full Legal guardian information is required for minors',
          HttpStatus.BAD_REQUEST,
        );
      }
      novoResponsavel = {
        fullName: g.fullName.trim(),
        cpf: formatarCpf(g.cpf),
        phone: g.phone,
        family_relationship: g.family_relationship,
      };
      campos['legalGuardian.fullName'] = {
        antes: null,
        depois: novoResponsavel.fullName,
      };
      campos['legalGuardian.cpf'] = {
        antes: null,
        depois: novoResponsavel.cpf,
      };
    }

    if (Object.keys(campos).length === 0) {
      throw new HttpException('Nenhuma alteração', HttpStatus.BAD_REQUEST);
    }

    await this.dataSource.transaction(async (m) => {
      if (Object.keys(patch).length) {
        await m.update(StudentCourse, { id: student.id }, patch);
      }
      if (responsavel && Object.keys(guardianPatch).length) {
        await m.update(LegalGuardian, { id: responsavel.id }, guardianPatch);
      }
      if (novoResponsavel) {
        await m.save(
          Object.assign(new LegalGuardian(), novoResponsavel, {
            studentCourse: { id: student.id },
          }),
        );
      }
      await m.save(
        Object.assign(new LogStudent(), {
          studentId: student.id,
          applicationStatus: StatusApplication.AlteracaoCadastral,
          description: dto.justificativa,
        }),
      );
      await m.save(
        Object.assign(new AuditLog(), {
          entityType: 'StudentCourse',
          entityId: student.id,
          updatedBy: colaboradorUserId,
          changes: JSON.stringify({ justificativa: dto.justificativa, campos }),
        }),
      );
    });

    // A tela da turma guarda nome, nascimento e logs em cache.
    await this.invalidateClassCache(student.class?.id);

    // tickets/068 06: avisa o estudante sem segurar a resposta — a correção
    // já está gravada; SMTP lento ou fora não pode parecer falha dela.
    void this.avisarAlteracaoCadastral(
      student,
      patch,
      campos,
      dto.justificativa,
      colaboradorUserId,
    ).catch((error) =>
      this.logger.error(
        `E-mail de alteração cadastral não enviado (matrícula ${student.id}): ${
          (error as Error).message
        }`,
      ),
    );

    return this.getStudentDetails(student.id, colaboradorUserId);
  }

  /** E-mail ao estudante sobre a correção (tickets/068 06), sem o colaborador. */
  private async avisarAlteracaoCadastral(
    student: StudentCourse,
    patch: Partial<StudentCourse>,
    campos: Record<string, { antes: unknown; depois: unknown }>,
    justificativa: string,
    colaboradorUserId: string,
  ): Promise<void> {
    const cursinho =
      await this.partnerPrepCourseService.getByUserId(colaboradorUserId);
    const usaSocial = patch.useSocialName ?? student.useSocialName;
    const social = patch.socialName ?? student.socialName;
    await this.emailService.sendAlteracaoCadastral({
      email: student.user.email,
      nome:
        usaSocial && social ? social : (patch.firstName ?? student.firstName),
      nomeCursinho: cursinho.geo?.name ?? 'cursinho',
      campos,
      justificativa,
    });
  }

  async getStudentDetails(
    studentId: string,
    userId: string,
  ): Promise<GetSubscribersDtoOutput> {
    const naoEncontrado = new HttpException(
      'Estudante não encontrado',
      HttpStatus.NOT_FOUND,
    );

    const partnerPrepCourse =
      await this.partnerPrepCourseService.getByUserId(userId);

    const student = await this.repository.findOneWithFullDetails(studentId);
    if (!student) {
      throw naoEncontrado;
    }
    if (student.partnerPrepCourse?.id !== partnerPrepCourse.id) {
      throw naoEncontrado;
    }

    const user = await this.userService.findUserById(userId);
    // tickets/066: vale se algum perfil dá a permissão.
    const manager = tem(user.roles, Permissions.gerenciarEstudantes);
    const admin = tem(user.roles, Permissions.gerenciarProcessoSeletivo);

    // tickets/068 04: correções cadastrais, com o CPF (do estudante e do
    // responsável, antes e depois) mascarado pela mesma regra do `cpf` abaixo.
    const correcoes = await this.repository.alteracoesCadastrais(student.id);
    const quemCorrigiu = await this.collaboratorRepository.nomesNoCursinho(
      [...new Set(correcoes.map((a) => a.porId).filter(Boolean))],
      partnerPrepCourse.id,
    );
    const alteracoes = correcoes.map((a) => ({
      data: a.data,
      por: quemCorrigiu.get(a.porId) ?? null,
      justificativa: a.justificativa,
      campos: Object.fromEntries(
        Object.entries(a.campos).map(([campo, { antes, depois }]) => {
          const ehCpf = campo === 'cpf' || campo === 'legalGuardian.cpf';
          const mascara = (v: unknown) =>
            ehCpf && v && !admin ? maskCpf(String(v)) : v;
          return [campo, { antes: mascara(antes), depois: mascara(depois) }];
        }),
      ),
    }));

    return Object.assign(new GetSubscribersDtoOutput(), {
      id: student.id,
      alteracoes_cadastrais: alteracoes,
      // Só o que a aba Logs mostra: sem IP e navegador do estudante.
      logs: (student.logs ?? []).map((l) => ({
        id: l.id,
        createdAt: l.createdAt,
        applicationStatus: l.applicationStatus,
        description: l.description,
      })),
      cadastrado_em: student.createdAt,
      isento: student.isFree ? 'Sim' : 'Não',
      convocar: student.selectEnrolled ? 'Sim' : 'Não',
      data_convocacao: student.selectEnrolledAt,
      data_limite_convocacao: student.limitEnrolledAt
        ? adjustDate(student.limitEnrolledAt, -1)
        : null,
      lista_de_espera: student.waitingList ? 'Sim' : 'Não',
      status: student.applicationStatus,
      email: manager ? student.user.email : maskEmail(student.user.email),
      cpf: admin ? student.cpf : maskCpf(student.cpf),
      rg: admin ? student.rg : maskRg(student.rg),
      uf: student.uf,
      telefone_emergencia: manager
        ? student.urgencyPhone
        : maskPhone(student.urgencyPhone),
      socioeconomic: student.socioeconomic,
      whatsapp: manager ? student.whatsapp : maskPhone(student.whatsapp),
      nome: student.firstName,
      sobrenome: student.lastName,
      nome_social: student.socialName,
      usar_nome_social: student.useSocialName,
      data_nascimento: student.birthday,
      bairro: student.neighborhood,
      rua: student.street,
      numero: student.number,
      complemento: student.complement,
      CEP: student.postalCode,
      cidade: student.city,
      estado: student.state,
      nome_guardiao_legal: student.legalGuardian?.fullName || '',
      telefone_guardiao_legal: student.legalGuardian?.phone || '',
      rg_guardiao_legal: maskRg(student.legalGuardian?.rg) || '',
      uf_guardiao_legal: student.legalGuardian?.uf || '',
      cpf_guardiao_legal: maskCpf(student.legalGuardian?.cpf) || '',
      parentesco_guardiao_legal:
        student.legalGuardian?.family_relationship || '',
      photo: student.photo,
      areas_de_interesse: student.areaInterest,
      cursos_selecionados: student.selectedCourses,
    });
  }

  /**
   * A inscrição vista pelo próprio estudante (tickets/065-02).
   *
   * ⚠️ Só o dono lê. Qualquer outro usuário — inclusive colaborador do mesmo
   * cursinho, que tem o `getStudentDetails` — recebe 404, para não confirmar
   * que o id existe. Os dados são os que ele mesmo informou, por isso sem
   * máscara; CPF e RG do responsável seguem mascarados, como no resto da api.
   */
  async getOwnRegistrationDetails(
    studentId: string,
    userId: string,
  ): Promise<OwnRegistrationDetailsDtoOutput> {
    const student = await this.repository.findOneWithFullDetails(studentId);
    if (!student || student.userId !== userId) {
      throw new HttpException('Inscrição não encontrada', HttpStatus.NOT_FOUND);
    }

    return Object.assign(new OwnRegistrationDetailsDtoOutput(), {
      id: student.id,
      cadastrado_em: student.createdAt,
      status: student.applicationStatus,
      email: student.user.email,
      cpf: student.cpf,
      uf: student.uf,
      telefone_emergencia: student.urgencyPhone,
      socioeconomic: student.socioeconomic,
      whatsapp: student.whatsapp,
      nome: student.firstName,
      sobrenome: student.lastName,
      nome_social: student.socialName,
      usar_nome_social: student.useSocialName,
      data_nascimento: student.birthday,
      bairro: student.neighborhood,
      rua: student.street,
      numero: student.number,
      complemento: student.complement,
      CEP: student.postalCode,
      cidade: student.city,
      estado: student.state,
      nome_guardiao_legal: student.legalGuardian?.fullName || '',
      telefone_guardiao_legal: student.legalGuardian?.phone || '',
      rg_guardiao_legal: maskRg(student.legalGuardian?.rg) || '',
      uf_guardiao_legal: student.legalGuardian?.uf || '',
      cpf_guardiao_legal: maskCpf(student.legalGuardian?.cpf) || '',
      parentesco_guardiao_legal:
        student.legalGuardian?.family_relationship || '',
    });
  }

  async verifyEnrollmentStatus(
    cpf: string,
    enrollmentCode: string,
  ): Promise<VerifyEnrollmentStatusDtoOutput> {
    // Remove caracteres não numéricos do CPF e formata para o padrão do banco (xxx.xxx.xxx-xx)
    const cleanCpf = cpf.replace(/\D/g, '');
    const formattedCpf = cleanCpf.replace(
      /(\d{3})(\d{3})(\d{3})(\d{2})/,
      '$1.$2.$3-$4',
    );

    const student = await this.repository.findOneByCpfAndEnrollmentCode(
      formattedCpf,
      enrollmentCode,
    );

    if (!student) {
      return {
        isEnrolled: false,
        message:
          'Não foi encontrado estudante com o CPF e código de matrícula informados.',
      };
    }

    // Verifica se o estudante está matriculado
    if (student.applicationStatus !== StatusApplication.Enrolled) {
      return {
        isEnrolled: false,
        message: 'O aluno não está matriculado no cursinho.',
      };
    }

    // Verifica se o estudante tem uma turma atribuída
    if (!student.class || !student.class.coursePeriod) {
      return {
        isEnrolled: false,
        message:
          'O estudante está matriculado, mas ainda não possui turma atribuída.',
      };
    }

    const today = new Date();
    today.setHours(0, 0, 0, 0); // Zera as horas para comparar apenas a data

    const startDate = new Date(student.class.coursePeriod.startDate);
    startDate.setHours(0, 0, 0, 0);

    const endDate = new Date(student.class.coursePeriod.endDate);
    endDate.setHours(0, 0, 0, 0);

    const courseName = student.partnerPrepCourse.geo.name;

    // Formata as datas
    const startDateFormatted = startDate.toLocaleDateString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });
    const endDateFormatted = endDate.toLocaleDateString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });

    let message: string;
    let periodStatus: EnrollmentPeriodStatus;

    // Verifica o status do período letivo
    if (today < startDate) {
      // Período ainda não começou
      periodStatus = EnrollmentPeriodStatus.NOT_STARTED;
      message = `O estudante iniciará no ${courseName} na data ${startDateFormatted}. Período letivo: ${startDateFormatted} a ${endDateFormatted}.`;
    } else if (today >= startDate && today <= endDate) {
      // Período em andamento
      periodStatus = EnrollmentPeriodStatus.IN_PROGRESS;
      message = `O estudante é aluno do ${courseName} no período em questão (${startDateFormatted} a ${endDateFormatted}).`;
    } else {
      // Período finalizado
      periodStatus = EnrollmentPeriodStatus.FINISHED;
      message = `O estudante não é mais aluno do ${courseName}, pois o período letivo já finalizou em ${endDateFormatted}.`;
    }

    return {
      isEnrolled: true,
      message,
      periodStatus,
      courseInfo: {
        name: courseName,
        startDate: student.class.coursePeriod.startDate,
        endDate: student.class.coursePeriod.endDate,
      },
    };
  }

  async aggregateStudentCourseByPeriod({
    groupBy,
  }: AggregatePeriodDtoInput): Promise<
    AggregateStudentCoursePeriodDtoOutput[]
  > {
    return await this.cache.wrap<AggregateStudentCoursePeriodDtoOutput[]>(
      `aggregateStudentCourseByPeriod:${groupBy}`,
      async () => await this.repository.aggregateStudentCourseByPeriod(groupBy),
    );
  }
}

/** CPF no formato gravado no banco (`000.000.000-00`), venha como vier. */
function formatarCpf(cpf: string): string {
  return cpf
    .replace(/\D/g, '')
    .replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4');
}
