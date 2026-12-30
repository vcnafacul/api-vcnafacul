import { faker } from '@faker-js/faker';
import { StudentCourseAddress1798404169567 } from 'src/db/migrations/1798404169567-student_course_address';
import { DocumentStudent } from 'src/modules/prepCourse/studentCourse/documents/document-students.entity';
import { DocumentStudentRepository } from 'src/modules/prepCourse/studentCourse/documents/document-students.repository';
import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { PropositoDoToken } from 'src/shared/auth/token-de-email';
import { Test, TestingModule } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import { AppModule } from 'src/app.module';
import { RoleSeedService } from 'src/db/seeds/1-role.seed';
import { RoleUpdateAdminSeedService } from 'src/db/seeds/2-role-update-admin.seed';
import { GeoService } from 'src/modules/geo/geo.service';
import { LogGeoRepository } from 'src/modules/geo/log-geo/log-geo.repository';
import { ClassService } from 'src/modules/prepCourse/class/class.service';
import { CoursePeriodService } from 'src/modules/prepCourse/coursePeriod/course-period.service';
import { InscriptionCourseService } from 'src/modules/prepCourse/InscriptionCourse/inscription-course.service';
import { LogPartnerRepository } from 'src/modules/prepCourse/partnerPrepCourse/log-partner/log-partner.repository';
import { PartnerPrepCourseService } from 'src/modules/prepCourse/partnerPrepCourse/partner-prep-course.service';
import { StatusApplication } from 'src/modules/prepCourse/studentCourse/enums/stastusApplication';
import { LogStudent } from 'src/modules/prepCourse/studentCourse/log-student/log-student.entity';
import { LogStudentRepository } from 'src/modules/prepCourse/studentCourse/log-student/log-student.repository';
import { StudentCourseRepository } from 'src/modules/prepCourse/studentCourse/student-course.repository';
import { StudentCourseService } from 'src/modules/prepCourse/studentCourse/student-course.service';
import { RoleService } from 'src/modules/role/role.service';
import { UserRepository } from 'src/modules/user/user.repository';
import { UserService } from 'src/modules/user/user.service';
import { FormService } from 'src/modules/vcnafacul-form/form/form.service';
import { SubmissionService } from 'src/modules/vcnafacul-form/submission/submission.service';
import { CacheService } from 'src/shared/modules/cache/cache.service';
import { presenceByClassIdKey } from 'src/modules/prepCourse/class/class-cache-keys';
import { BlobService } from 'src/shared/services/blob/blob-service';
import { EmailService } from 'src/shared/services/email/email.service';
import { DiscordWebhook } from 'src/shared/services/webhooks/discord';
import { CreateRoleDtoInput } from 'src/modules/role/dto/create-role.dto';
import * as ExcelJS from 'exceljs';
import { DataSource, QueryRunner } from 'typeorm';
import * as request from 'supertest';
import CreateClassDtoInputFaker from './faker/create-class.dto.input.faker';
import { CreateCoursePeriodDtoInputFaker } from './faker/create-course-period.dto.input.faker';
import { CreateGeoDTOInputFaker } from './faker/create-geo.dto.input.faker';
import { CreateInscriptionCourseDTOInputFaker } from './faker/create-inscription-course.dto.faker';
import {
  createStudentCourseDTOInputFaker,
  generateRandomCPF,
} from './faker/create-student-course.dto.input.faker';
import { CreateUserDtoInputFaker } from './faker/create-user.dto.input.faker';
import createFakeDocxBase64 from './utils/createFakeDocxBase64';
import { copiarDadosPessoais } from 'scripts/matricula-copiar-dados-pessoais';
import * as certificado from 'src/modules/prepCourse/studentCourse/utils/create-enrollment-certificate';
import { createNestAppTest } from './utils/createNestAppTest';
import { atualizarComPerfil } from './utils/gravacao-dupla';
import { criarCursinhoComRepresentante } from './utils/cursinho';

// Mock the EmailService globally
jest.mock('src/shared/services/email/email.service');
jest.mock('src/shared/services/blob/blob-service.ts');
jest.mock('src/shared/services/webhooks/discord.ts');

describe('StudentCourse (e2e)', () => {
  let app: INestApplication;
  let userService: UserService;
  let userRepository: UserRepository;
  let emailService: EmailService;
  let roleSeedService: RoleSeedService;
  let roleUpdateAdminSeedService: RoleUpdateAdminSeedService;
  let studentCourseService: StudentCourseService;
  let studentCourseRepository: StudentCourseRepository;
  let dataSource: DataSource;
  let partnerPrepCourseService: PartnerPrepCourseService;
  let geoService: GeoService;
  let inscriptionCourseService: InscriptionCourseService;
  let jwtService: JwtService;
  let roleService: RoleService;
  let blobService: BlobService;
  let logStudentRepository: LogStudentRepository;
  let classService: ClassService;
  let coursePeriodService: CoursePeriodService;
  let submissionService: SubmissionService;
  let cacheService: CacheService;
  let logPartnerRepository: LogPartnerRepository;
  let logGeoRepository: LogGeoRepository;

  const discordWebhookMock = {
    sendMessage: jest.fn(),
  };

  const formServiceMock = {
    hasActiveForm: jest.fn().mockResolvedValue(true),
    createFormFull: jest.fn().mockResolvedValue('hashKeyFile'),
    getFormFullByInscriptionId: jest.fn().mockResolvedValue('hashKeyFile'),
    createPartnerForm: jest.fn().mockResolvedValue(undefined),
  };

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
      providers: [EmailService, ConfigService],
    })
      .overrideProvider(DiscordWebhook)
      .useValue(discordWebhookMock)
      .overrideProvider(FormService)
      .useValue(formServiceMock)
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .compile();

    app = createNestAppTest(moduleFixture);
    userService = moduleFixture.get<UserService>(UserService);
    userRepository = moduleFixture.get<UserRepository>(UserRepository);
    emailService = moduleFixture.get<EmailService>(EmailService);
    roleSeedService = moduleFixture.get<RoleSeedService>(RoleSeedService);
    roleUpdateAdminSeedService = moduleFixture.get<RoleUpdateAdminSeedService>(
      RoleUpdateAdminSeedService,
    );
    studentCourseService =
      moduleFixture.get<StudentCourseService>(StudentCourseService);
    studentCourseRepository = moduleFixture.get<StudentCourseRepository>(
      StudentCourseRepository,
    );
    dataSource = moduleFixture.get<DataSource>(DataSource);
    partnerPrepCourseService = moduleFixture.get<PartnerPrepCourseService>(
      PartnerPrepCourseService,
    );
    geoService = moduleFixture.get<GeoService>(GeoService);
    inscriptionCourseService = moduleFixture.get<InscriptionCourseService>(
      InscriptionCourseService,
    );
    jwtService = moduleFixture.get<JwtService>(JwtService);
    roleService = moduleFixture.get<RoleService>(RoleService);
    blobService = moduleFixture.get<BlobService>('BlobService');
    logStudentRepository =
      moduleFixture.get<LogStudentRepository>(LogStudentRepository);
    classService = moduleFixture.get<ClassService>(ClassService);
    coursePeriodService =
      moduleFixture.get<CoursePeriodService>(CoursePeriodService);
    cacheService = moduleFixture.get<CacheService>(CacheService);
    submissionService = moduleFixture.get<SubmissionService>(SubmissionService);

    logPartnerRepository =
      moduleFixture.get<LogPartnerRepository>(LogPartnerRepository);
    logGeoRepository = moduleFixture.get<LogGeoRepository>(LogGeoRepository);

    jest
      .spyOn(logPartnerRepository, 'create')
      .mockImplementation(async () => ({}) as any);

    jest
      .spyOn(logGeoRepository, 'create')
      .mockImplementation(async () => ({}) as any);

    jest
      .spyOn(emailService, 'sendCreateUser')
      .mockImplementation(async () => {});

    jest
      .spyOn(emailService, 'sendDeclaredInterest')
      .mockImplementation(async () => {});

    jest
      .spyOn(emailService, 'sendDeclaredInterestBulk')
      .mockImplementation(async () => {});

    jest
      .spyOn(emailService, 'sendConfirmationStudentRegister')
      .mockImplementation(async () => {});

    // a instância que o StudentCourseService usa (o módulo tem a dele)
    jest
      .spyOn(studentCourseService['emailService'], 'sendAlteracaoCadastral')
      .mockImplementation(async () => {});

    jest.spyOn(blobService, 'deleteFile').mockImplementation(async () => {
      throw new Error();
    });
    jest
      .spyOn(blobService, 'uploadFile')
      .mockImplementation(async () => 'hashKeyFile');

    jest
      .spyOn(blobService, 'getFile')
      .mockImplementation(async (fileKey: string) => {
        if (fileKey === 'termo_template.docx') {
          return {
            buffer: createFakeDocxBase64(),
          };
        }
        return Buffer.from('conteúdo fake de um arquivo');
      });

    jest
      .spyOn(studentCourseService['discordWebhook'], 'sendMessage')
      .mockImplementation(async () => {});

    jest
      .spyOn(submissionService, 'createSubmission')
      .mockImplementation(async () => 'hashKeyFile');

    //mock buffer
    jest.spyOn(cacheService, 'set').mockImplementation(async () => {});

    await app.init();

    await roleSeedService.seed();
    await roleUpdateAdminSeedService.seed();
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  async function createUserRepresentative() {
    const userRepresentativeDto = CreateUserDtoInputFaker();
    await userService.create(userRepresentativeDto);
    const userRepresentative = await userRepository.findOneBy({
      email: userRepresentativeDto.email,
    });
    const admin = await roleService.findOneBy({ name: 'admin' });
    await atualizarComPerfil(userRepository, userRepresentative, admin);

    return userRepresentative;
  }

  async function createPartnerPrepCourse() {
    const geo = await geoService.create(CreateGeoDTOInputFaker());
    const representative = await createUserRepresentative();

    const partnerPrepCourse = await criarCursinhoComRepresentante(
      app,
      geo.id,
      representative.id,
    );
    partnerPrepCourse.geo = {
      id: geo.id,
      name: geo.name,
      category: geo.category,
      street: geo.street,
      number: geo.number,
      complement: geo.complement,
      neighborhood: geo.neighborhood,
      state: geo.state,
      city: geo.city,
    };

    const inscriptionCourseDto = CreateInscriptionCourseDTOInputFaker();
    const inscription = await inscriptionCourseService.create(
      inscriptionCourseDto,
      representative.id,
    );
    const token = await jwtService.signAsync(
      { user: { id: representative.id } },
      { expiresIn: '2h' },
    );
    return {
      representative,
      partnerPrepCourse,
      inscription,
      token,
    };
  }

  async function createStudent(inscriptionId: string) {
    const userStudentDto = await CreateUserDtoInputFaker();
    await userService.create(userStudentDto);
    const userStudent = await userRepository.findOneBy({
      email: userStudentDto.email,
    });
    const studentDto = createStudentCourseDTOInputFaker(
      userStudent.id,
      inscriptionId,
    );

    return await studentCourseService.create(studentDto);
  }

  async function createClass(userId: string, className?: string) {
    // Primeiro, obter o partnerPrepCourse do usuário
    const partnerPrepCourse =
      await partnerPrepCourseService.getByUserId(userId);
    if (!partnerPrepCourse) {
      throw new Error('Partner prep course not found for user');
    }

    // Criar um período letivo
    const coursePeriodDto = CreateCoursePeriodDtoInputFaker();
    const coursePeriod = await coursePeriodService.create(
      coursePeriodDto,
      userId,
    );

    // Criar a turma com o período letivo
    const classDto = CreateClassDtoInputFaker(className);
    classDto.coursePeriodId = coursePeriod.id;

    return await classService.create(classDto, userId);
  }

  async function confirmEnrollmentWithClass(
    studentId: string,
    representativeId: string,
  ) {
    // Cria a turma
    const classEntity = await createClass(representativeId);

    // Confirma a matrícula com o ID da turma
    await studentCourseService.confirmEnrolled(studentId, classEntity.id);

    return classEntity;
  }

  it('should create a new StudentCourse', async () => {
    const { representative } = await createPartnerPrepCourse();

    const inscriptionCourseDto = CreateInscriptionCourseDTOInputFaker();
    const inscription = await inscriptionCourseService.create(
      inscriptionCourseDto,
      representative.id,
    );

    const userDto = CreateUserDtoInputFaker();
    await userService.create(userDto);
    const user = await userRepository.findOneBy({ email: userDto.email });

    const dto = createStudentCourseDTOInputFaker(user.id, inscription.id);
    dto.rg = '45.678.123-4';

    const token = await jwtService.signAsync(
      { user: { id: user.id } },
      { expiresIn: '2h' },
    );

    return request(app.getHttpServer())
      .post('/student-course')
      .send(dto)
      .set({
        Authorization: `Bearer ${token}`,
      })
      .expect(201)
      .expect((res) => {
        expect(res.body.id).not.toBeNull();
        // 068/02: nome, e-mail e nascimento não vão mais ao form.
        const enviado = (
          submissionService.createSubmission as jest.Mock
        ).mock.calls.at(-1)[0];
        expect(enviado).toEqual({
          inscriptionId: inscription.id,
          userId: user.id,
          studentId: res.body.id,
          answers: dto.socioeconomic,
        });
      });
  }, 30000);

  it('066/05a: conta nova (sem perfil) se inscreve, vê "Minhas inscrições" e ganha visualizarMinhasInscricoes', async () => {
    const { representative } = await createPartnerPrepCourse();
    const inscription = await inscriptionCourseService.create(
      CreateInscriptionCourseDTOInputFaker(),
      representative.id,
    );
    const userDto = CreateUserDtoInputFaker();
    await userService.create(userDto);
    const user = await userRepository.findOneBy({ email: userDto.email });
    expect(user.roles).toEqual([]);
    const token = await jwtService.signAsync(
      { user: { id: user.id } },
      { expiresIn: '2h' },
    );

    const dto = createStudentCourseDTOInputFaker(user.id, inscription.id);
    dto.rg = '45.678.123-4';
    const { body: criado } = await request(app.getHttpServer())
      .post('/student-course')
      .send(dto)
      .set({ Authorization: `Bearer ${token}` })
      .expect(201);

    const { body: minhas } = await request(app.getHttpServer())
      .get('/student-course/registration-monitoring')
      .set({ Authorization: `Bearer ${token}` })
      .expect(200);
    expect(JSON.stringify(minhas)).toContain(criado.id);

    const sessao = await userService.emitirSessao(
      await userRepository.findOneBy({ id: user.id }),
    );
    expect(jwtService.decode(sessao.access_token)).toMatchObject({
      roles: ['visualizarMinhasInscricoes'],
    });
  }, 30000);

  // tickets/068 03a — a matrícula guarda os dados da carteirinha e da declaração.
  const dadosDaMatricula = async (id: string) =>
    (
      await dataSource.query(
        `SELECT first_name, last_name, birthday, social_name, use_social_name
           FROM student_course WHERE id = ?`,
        [id],
      )
    )[0];

  const inscreverEstudante = async (alterar: Record<string, unknown> = {}) => {
    const { representative } = await createPartnerPrepCourse();
    const inscription = await inscriptionCourseService.create(
      CreateInscriptionCourseDTOInputFaker(),
      representative.id,
    );
    const userDto = CreateUserDtoInputFaker();
    await userService.create(userDto);
    const user = await userRepository.findOneBy({ email: userDto.email });
    const dto = {
      ...createStudentCourseDTOInputFaker(user.id, inscription.id),
      ...alterar,
    };
    const token = await jwtService.signAsync(
      { user: { id: user.id } },
      { expiresIn: '2h' },
    );
    const res = await request(app.getHttpServer())
      .post('/student-course')
      .send(dto)
      .set({ Authorization: `Bearer ${token}` })
      .expect(201);
    return { dto, studentId: res.body.id as string, userId: user.id, user };
  };

  it('inscrição grava nome, nascimento e nome social na matrícula (068/03a)', async () => {
    const { dto, studentId } = await inscreverEstudante();

    const m = await dadosDaMatricula(studentId);
    expect(m.first_name).toBe(dto.firstName);
    expect(m.last_name).toBe(dto.lastName);
    expect(new Date(m.birthday).toISOString().slice(0, 10)).toBe(
      new Date(dto.birthday).toISOString().slice(0, 10),
    );
    expect(m.social_name).toBe(dto.socialName);
    // veio nome social na inscrição → usa (mesma regra do usuário)
    expect(Number(m.use_social_name)).toBe(1);
  }, 30000);

  it('inscrição sem nome social: a matrícula não usa nome social (068/03a)', async () => {
    const { studentId } = await inscreverEstudante({ socialName: undefined });

    const m = await dadosDaMatricula(studentId);
    expect(m.social_name).toBeNull();
    expect(Number(m.use_social_name)).toBe(0);
  }, 30000);

  it('colaborador que se inscreve com outro nome: não muda o colaborador nem a conta (074/06, 073/04)', async () => {
    const { representative } = await createPartnerPrepCourse();
    const { inscription } = await createPartnerPrepCourse();
    const dto = createStudentCourseDTOInputFaker(
      representative.id,
      inscription.id,
    );
    Object.assign(dto, {
      firstName: 'Novo',
      lastName: 'Nome',
      socialName: 'Nina',
    });

    await studentCourseService.create(dto);

    const [linha] = await dataSource.query(
      `SELECT c.first_name, c.last_name, c.social_name, c.use_social_name,
              u.firstName AS nome_da_conta
         FROM collaborators c JOIN users u ON u.id = c.user_id
        WHERE u.id = ?`,
      [representative.id],
    );
    expect(linha).toMatchObject({
      first_name: representative.nickname,
      last_name: 'Silva',
      social_name: null,
      use_social_name: 0,
      nome_da_conta: null,
    });
  }, 30000);

  it('script de cópia não acha nada com o NOT NULL ligado (068/03b)', async () => {
    // 03a copiou; o 03b proíbe matrícula sem nome e nascimento. O script fica
    // para um banco local que ainda não rodou a cópia antes da migration.
    await inscreverEstudante();
    await expect(
      dataSource.query(
        `UPDATE student_course SET first_name = NULL ORDER BY created_at DESC LIMIT 1`,
      ),
    ).rejects.toThrow();

    const r = await copiarDadosPessoais(dataSource, { aplicar: true, lote: 2 });
    expect(r).toEqual({
      pendentesAntes: 0,
      semUsuario: 0,
      copiadas: 0,
      pendentesDepois: 0,
    });
  }, 30000);

  it('cpf invalid', async () => {
    const userDto = CreateUserDtoInputFaker();
    await userService.create(userDto);
    const user = await userRepository.findOneBy({ email: userDto.email });

    const dto = createStudentCourseDTOInputFaker(user.id);
    dto.cpf = '12345678901';

    const token = await jwtService.signAsync(
      { user: { id: user.id } },
      { expiresIn: '2h' },
    );

    return request(app.getHttpServer())
      .post('/student-course')
      .send(dto)
      .set({
        Authorization: `Bearer ${token}`,
      })
      .expect(400)
      .expect((res) => {
        expect(res.body.id).not.toBeNull();
      });
  }, 30000);

  it('uf invalid', async () => {
    const userDto = CreateUserDtoInputFaker();
    await userService.create(userDto);
    const user = await userRepository.findOneBy({ email: userDto.email });

    const dto = createStudentCourseDTOInputFaker(user.id);
    dto.uf = 'XX';

    const token = await jwtService.signAsync(
      { user: { id: user.id } },
      { expiresIn: '2h' },
    );

    return request(app.getHttpServer())
      .post('/student-course')
      .send(dto)
      .set({
        Authorization: `Bearer ${token}`,
      })
      .expect(400)
      .expect((res) => {
        expect(res.body.id).not.toBeNull();
      });
  }, 30000);

  it('student should enroll in two different prep courses', async () => {
    const repPart1 = await createPartnerPrepCourse();
    const repPart2 = await createPartnerPrepCourse();

    const inscriptionCourseDto1 = CreateInscriptionCourseDTOInputFaker();
    const inscription1 = await inscriptionCourseService.create(
      inscriptionCourseDto1,
      repPart1.representative.id,
    );

    const inscriptionCourseDto2 = CreateInscriptionCourseDTOInputFaker();
    const inscription2 = await inscriptionCourseService.create(
      inscriptionCourseDto2,
      repPart2.representative.id,
    );

    const userDto = CreateUserDtoInputFaker();
    await userService.create(userDto);
    const user = await userRepository.findOneBy({ email: userDto.email });

    const token = await jwtService.signAsync(
      { user: { id: user.id } },
      { expiresIn: '2h' },
    );

    const student = createStudentCourseDTOInputFaker(user.id, inscription1.id);
    student.rg = '45.678.123-4';

    await request(app.getHttpServer())
      .post('/student-course')
      .send(student)
      .set({
        Authorization: `Bearer ${token}`,
      })
      .expect(201)
      .expect((res) => {
        expect(res.body.id).not.toBeNull();
      });

    student.inscriptionId = inscription2.id;

    return request(app.getHttpServer())
      .post('/student-course')
      .send(student)
      .set({
        Authorization: `Bearer ${token}`,
      })
      .expect((res) => {
        expect(res.body.id).not.toBeNull();
      })
      .expect(201);
  }, 30000);

  it('should create a new StudentCourse with legal guardian for minors', async () => {
    const { representative } = await createPartnerPrepCourse();

    const inscriptionCourseDto = CreateInscriptionCourseDTOInputFaker();
    const inscription = await inscriptionCourseService.create(
      inscriptionCourseDto,
      representative.id,
    );

    const userDto = CreateUserDtoInputFaker();
    await userService.create(userDto);
    const user = await userRepository.findOneBy({ email: userDto.email });

    const dto = createStudentCourseDTOInputFaker(user.id, inscription.id);

    const today = new Date();
    const birthDate = new Date(today.setFullYear(today.getFullYear() - 17));
    dto.birthday = birthDate;

    const token = await jwtService.signAsync(
      { user: { id: user.id } },
      { expiresIn: '2h' },
    );

    return request(app.getHttpServer())
      .post('/student-course')
      .send(dto)
      .set({
        Authorization: `Bearer ${token}`,
      })
      .expect(201)
      .expect((res) => {
        expect(res.body.id).not.toBeNull();
      });
  }, 30000);

  it('should return 400 if a minor does not have a legal guardian', async () => {
    const { representative } = await createPartnerPrepCourse();

    const inscriptionCourseDto = CreateInscriptionCourseDTOInputFaker();
    const inscription = await inscriptionCourseService.create(
      inscriptionCourseDto,
      representative.id,
    );

    const userDto = CreateUserDtoInputFaker();
    await userService.create(userDto);
    const user = await userRepository.findOneBy({ email: userDto.email });

    const dto = createStudentCourseDTOInputFaker(user.id, inscription.id);
    const today = new Date();
    const birthDate = new Date(today.setFullYear(today.getFullYear() - 17));
    dto.birthday = birthDate;
    dto.legalGuardian = null;

    const token = await jwtService.signAsync(
      { user: { id: user.id } },
      { expiresIn: '2h' },
    );

    return request(app.getHttpServer())
      .post('/student-course')
      .send(dto)
      .set({
        Authorization: `Bearer ${token}`,
      })
      .expect(400)
      .expect((res) => {
        expect(res.body.message).toContain(
          'The full Legal guardian information is required for minors',
        );
      });
  }, 30000);

  describe('inscrição é sempre de quem está logado (069)', () => {
    const preparar = async () => {
      const { representative } = await createPartnerPrepCourse();
      const inscription = await inscriptionCourseService.create(
        CreateInscriptionCourseDTOInputFaker(),
        representative.id,
      );
      const novoUsuario = async () => {
        const dto = CreateUserDtoInputFaker();
        await userService.create(dto);
        return userRepository.findOneBy({ email: dto.email });
      };
      return {
        inscription,
        ana: await novoUsuario(),
        bruno: await novoUsuario(),
      };
    };
    const inscricoesDe = (userId: string) =>
      dataSource.query('SELECT id FROM student_course WHERE user_id = ?', [
        userId,
      ]);

    it('⚠️ token da Ana com o userId do Bruno no corpo: a inscrição é da Ana e o Bruno fica intacto', async () => {
      const { inscription, ana, bruno } = await preparar();
      const dto = createStudentCourseDTOInputFaker(bruno.id, inscription.id);
      dto.firstName = 'Nome Trocado';
      const tokenDaAna = await jwtService.signAsync({ user: { id: ana.id } });

      const res = await request(app.getHttpServer())
        .post('/student-course')
        .send(dto)
        .set({ Authorization: `Bearer ${tokenDaAna}` })
        .expect(201);

      expect(await inscricoesDe(bruno.id)).toEqual([]);
      expect(await inscricoesDe(ana.id)).toEqual([{ id: res.body.id }]);
      const brunoDepois = await userRepository.findOneBy({ id: bruno.id });
      expect(brunoDepois.firstName).toBe(bruno.firstName);
      expect(brunoDepois.lastName).toBe(bruno.lastName);
    }, 30000);

    it('⚠️ e-mail de outro no corpo: a inscrição e a confirmação usam o e-mail da conta', async () => {
      const { inscription, ana, bruno } = await preparar();
      const dto = createStudentCourseDTOInputFaker(ana.id, inscription.id);
      dto.email = bruno.email;
      const enviar = jest
        .spyOn(
          studentCourseService['emailService'],
          'sendConfirmationStudentRegister',
        )
        .mockResolvedValue(undefined);

      const res = await request(app.getHttpServer())
        .post('/student-course')
        .send(dto)
        .set({
          Authorization: `Bearer ${await jwtService.signAsync({ user: { id: ana.id } })}`,
        })
        .expect(201);

      const [linha] = await dataSource.query(
        'SELECT email FROM student_course WHERE id = ?',
        [res.body.id],
      );
      expect(linha.email).toBe(ana.email);
      expect(enviar).toHaveBeenCalled();
      expect(enviar.mock.calls.at(-1)[0]).toBe(ana.email);
      enviar.mockRestore();
    }, 30000);

    it('sem userId no corpo: inscreve o usuário do token', async () => {
      const { inscription, ana } = await preparar();
      const dto = createStudentCourseDTOInputFaker(ana.id, inscription.id);
      delete dto.userId;

      const res = await request(app.getHttpServer())
        .post('/student-course')
        .send(dto)
        .set({
          Authorization: `Bearer ${await jwtService.signAsync({ user: { id: ana.id } })}`,
        })
        .expect(201);

      expect(await inscricoesDe(ana.id)).toEqual([{ id: res.body.id }]);
    }, 30000);
  });

  it('has student enrolled without inscription?', async () => {
    const geo = await geoService.create(CreateGeoDTOInputFaker());
    const representativeDTO = CreateUserDtoInputFaker();
    await userService.create(representativeDTO);
    const representative = await userRepository.findOneBy({
      email: representativeDTO.email,
    });

    await criarCursinhoComRepresentante(app, geo.id, representative.id);

    const userDto = CreateUserDtoInputFaker();
    await userService.create(userDto);
    const user = await userRepository.findOneBy({ email: userDto.email });

    const token = await jwtService.signAsync(
      { user: { id: user.id } },
      { expiresIn: '2h' },
    );

    return request(app.getHttpServer())
      .get('/student-course/get-user-info/' + 'has-inscription')
      .set({
        Authorization: `Bearer ${token}`,
      })
      .expect(404)
      .expect((res) => {
        expect(res.body.message).toContain('Processo Seletivo não encontrado');
      });
  }, 30000);

  it('should return user info', async () => {
    const geo = await geoService.create(CreateGeoDTOInputFaker());
    const representativeDTO = CreateUserDtoInputFaker();
    await userService.create(representativeDTO);
    const representative = await userRepository.findOneBy({
      email: representativeDTO.email,
    });

    await criarCursinhoComRepresentante(app, geo.id, representative.id);

    const inscriptionCourseDto = CreateInscriptionCourseDTOInputFaker();
    const inscription = await inscriptionCourseService.create(
      inscriptionCourseDto,
      representative.id,
    );

    const userDto = CreateUserDtoInputFaker();
    await userService.create(userDto);
    const user = await userRepository.findOneBy({ email: userDto.email });

    const token = await jwtService.signAsync(
      { user: { id: user.id } },
      { expiresIn: '2h' },
    );

    return request(app.getHttpServer())
      .get('/student-course/get-user-info/' + inscription.id)
      .set({
        Authorization: `Bearer ${token}`,
      })
      .expect(200)
      .expect((res) => {
        expect(res.body.email).toEqual(user.email);
      });
  }, 30000);

  it('already has student enrolled', async () => {
    const geo = await geoService.create(CreateGeoDTOInputFaker());
    const representativeDTO = CreateUserDtoInputFaker();
    await userService.create(representativeDTO);
    const representative = await userRepository.findOneBy({
      email: representativeDTO.email,
    });

    await criarCursinhoComRepresentante(app, geo.id, representative.id);

    const inscriptionCourseDto = CreateInscriptionCourseDTOInputFaker();
    const inscriptin = await inscriptionCourseService.create(
      inscriptionCourseDto,
      representative.id,
    );

    const userDto = CreateUserDtoInputFaker();
    await userService.create(userDto);
    const user = await userRepository.findOneBy({ email: userDto.email });

    const token = await jwtService.signAsync(
      { user: { id: user.id } },
      { expiresIn: '2h' },
    );

    const dto = createStudentCourseDTOInputFaker(user.id, inscriptin.id);

    await studentCourseService.create(dto);

    return request(app.getHttpServer())
      .get('/student-course/get-user-info/' + inscriptin.id)
      .set({
        Authorization: `Bearer ${token}`,
      })
      .expect(409)
      .expect((res) => {
        expect(res.body.message).toContain(
          'Você já realizou a inscrição neste Processo Seletivo.',
        );
      });
  }, 30000);

  it('should create a user', async () => {
    const userDto = CreateUserDtoInputFaker();

    return request(app.getHttpServer())
      .post('/student-course/user/inscriptionId')
      .send(userDto)
      .expect(201)
      .expect((res) => {
        expect(res.body.id).not.toBeNull();
      });
  }, 30000);

  it('should confirm enrollment', async () => {
    const { inscription, token, representative } =
      await createPartnerPrepCourse();

    const { id } = await createStudent(inscription.id);

    const student = await studentCourseService.findOneBy({ id });
    student.applicationStatus = StatusApplication.DeclaredInterest;
    await studentCourseRepository.update(student);

    const classEntity = await createClass(representative.id);

    await request(app.getHttpServer())
      .patch(`/student-course/confirm-enrolled/${id}/class/${classEntity.id}`)
      .set({
        Authorization: `Bearer ${token}`,
      })
      .expect(200)
      .expect((res) => {
        expect(res.body.id).not.toBeNull();
      });
    const updated = await studentCourseService.findOneBy({ id });
    expect(updated.applicationStatus).toBe(StatusApplication.Enrolled);
  });

  // tickets/085 — o número é o ano do período letivo da turma + a sequência
  // daquele ano, compartilhada por todos os cursinhos.
  describe('número de matrícula', () => {
    const ANO = new Date().getFullYear();

    // Os anos 2090 a 2092 são só destes testes: começam vazios mesmo num banco
    // reaproveitado.
    beforeAll(() =>
      dataSource.query(
        "UPDATE student_course SET cod_enrolled = NULL WHERE cod_enrolled REGEXP '^209[0-2]'",
      ),
    );

    /** Turma de um período que começa em `ano` e ainda não terminou. */
    async function turmaDoAno(representativeId: string, ano: number) {
      const periodo = await coursePeriodService.create(
        {
          ...CreateCoursePeriodDtoInputFaker(),
          startDate: new Date(Date.UTC(ano, 5, 15, 12)),
          endDate: new Date(Date.UTC(Math.max(ano, ANO) + 1, 5, 15, 12)),
        },
        representativeId,
      );
      const dto = CreateClassDtoInputFaker();
      dto.coursePeriodId = periodo.id;
      return await classService.create(dto, representativeId);
    }

    async function cursinho() {
      const { inscription, token, representative } =
        await createPartnerPrepCourse();
      return { inscription, token, representative };
    }
    type Cursinho = Awaited<ReturnType<typeof cursinho>>;

    async function candidato({ inscription }: Cursinho) {
      const { id } = await createStudent(inscription.id);
      const student = await studentCourseService.findOneBy({ id });
      student.applicationStatus = StatusApplication.DeclaredInterest;
      await studentCourseRepository.update(student);
      return id;
    }

    const confirmar = (c: Cursinho, id: string, turmaId: string) =>
      request(app.getHttpServer())
        .patch(`/student-course/confirm-enrolled/${id}/class/${turmaId}`)
        .set({ Authorization: `Bearer ${c.token}` });

    const buscar = (id: string) => studentCourseService.findOneBy({ id });

    async function matricular(c: Cursinho, turmaId: string) {
      const id = await candidato(c);
      await confirmar(c, id, turmaId).expect(200);
      return { id, numero: Number((await buscar(id)).cod_enrolled) };
    }

    const gravarCodigo = (id: string, codigo: string | null) =>
      dataSource.query(
        'UPDATE student_course SET cod_enrolled = ? WHERE id = ?',
        [codigo, id],
      );

    it('⚠️ uma sequência por ano do período, somando os cursinhos', async () => {
      const [a, b] = [await cursinho(), await cursinho()];
      const a26 = await turmaDoAno(a.representative.id, ANO);
      const a27 = await turmaDoAno(a.representative.id, 2090);
      const b27 = await turmaDoAno(b.representative.id, 2090);

      // o ano 2090 não existe no banco: começa do 0001
      expect((await matricular(a, a27.id)).numero).toBe(20900001);
      const atual = (await matricular(a, a26.id)).numero;
      expect(Math.floor(atual / 10000)).toBe(ANO);
      expect((await matricular(b, b27.id)).numero).toBe(20900002);
      // 2090 é o maior do banco, e não interfere no ano atual
      expect((await matricular(a, a26.id)).numero).toBe(atual + 1);
      expect((await matricular(a, a27.id)).numero).toBe(20900003);
    }, 60000);

    // Em homol, códigos "SEED-013" ficavam como "o último" e toda matrícula
    // recomeçava em AAAA0001, que já existia: 500 em todos os cursinhos.
    it('⚠️ código fora do padrão no banco não trava nem muda a sequência', async () => {
      const c = await cursinho();
      const turma = await turmaDoAno(c.representative.id, ANO);
      let { numero } = await matricular(c, turma.id);
      const intruso = await candidato(c);
      const sufixo = faker.string.alphanumeric(8);

      for (const codigo of [`SEED-${sufixo}`, `${ANO}X${sufixo}`]) {
        await gravarCodigo(intruso, codigo);
        numero += 1;
        expect((await matricular(c, turma.id)).numero).toBe(numero);
      }
      await gravarCodigo(intruso, null);
    }, 60000);

    it('⚠️ confirmações ao mesmo tempo: números diferentes e seguidos', async () => {
      const [a, b] = [await cursinho(), await cursinho()];
      const turmaA = await turmaDoAno(a.representative.id, 2092);
      const turmaB = await turmaDoAno(b.representative.id, 2092);
      const pedidos = [
        { c: a, id: await candidato(a), turma: turmaA },
        { c: b, id: await candidato(b), turma: turmaB },
        { c: a, id: await candidato(a), turma: turmaA },
      ];

      const respostas = await Promise.all(
        pedidos.map(({ c, id, turma }) => confirmar(c, id, turma.id)),
      );

      expect(respostas.map((r) => r.status)).toEqual([200, 200, 200]);
      const gravados = await Promise.all(pedidos.map(({ id }) => buscar(id)));
      expect(gravados.map((s) => Number(s.cod_enrolled)).sort()).toEqual([
        20920001, 20920002, 20920003,
      ]);
    }, 60000);

    it('⚠️ mesmo estudante confirmado duas vezes: um número e um registro só', async () => {
      const c = await cursinho();
      const turma = await turmaDoAno(c.representative.id, ANO);
      const id = await candidato(c);
      const semNumero = await buscar(id);
      await studentCourseService.confirmEnrolled(id, turma.id);
      const primeiro = (await buscar(id)).cod_enrolled;

      // a segunda leu o estudante antes de a primeira gravar (na instância que o
      // service usa: o módulo tem a dele)
      jest
        .spyOn(studentCourseService['repository'], 'findOneBy')
        .mockResolvedValueOnce(semNumero);
      await expect(
        studentCourseService.confirmEnrolled(id, turma.id),
      ).rejects.toThrow('já foi matriculado');

      expect((await buscar(id)).cod_enrolled).toBe(primeiro);
      const logs = await dataSource.query(
        "SELECT id FROM log_student WHERE student_id = ? AND description LIKE 'Numero de Matrícula%'",
        [id],
      );
      expect(logs).toHaveLength(1);
    }, 60000);

    it('⚠️ quem já tem número é matriculado com o mesmo', async () => {
      const c = await cursinho();
      const turma = await turmaDoAno(c.representative.id, ANO);
      const id = await candidato(c);
      await gravarCodigo(id, '20900042');

      const resposta = await confirmar(c, id, turma.id);

      expect(resposta.status).toBe(200);
      const depois = await buscar(id);
      expect(depois.cod_enrolled).toBe('20900042');
      expect(depois.applicationStatus).toBe(StatusApplication.Enrolled);
    }, 60000);

    // Com a coluna em número, o banco leria "20260001abc" como 20260001.
    it('⚠️ verificação de matrícula só aceita o número exato', async () => {
      const c = await cursinho();
      const turma = await turmaDoAno(c.representative.id, ANO);
      const { id, numero } = await matricular(c, turma.id);
      const { cpf } = await buscar(id);
      const verificar = async (enrollmentCode: string) =>
        (await studentCourseService.verifyEnrollmentStatus(cpf, enrollmentCode))
          .message;

      const naoAchou = 'Não foi encontrado estudante';
      expect(await verificar(String(numero))).not.toContain(naoAchou);
      expect(await verificar(`${numero}abc`)).toContain(naoAchou);
      expect(await verificar(`${numero}.0`)).toContain(naoAchou);
    }, 60000);

    it('trocar para uma turma de outro ano não muda o número', async () => {
      const c = await cursinho();
      const turma = await turmaDoAno(c.representative.id, ANO);
      const outra = await turmaDoAno(c.representative.id, 2090);
      const { id, numero } = await matricular(c, turma.id);

      await studentCourseService.updateClass(id, outra.id);

      const depois = await buscar(id);
      expect(depois.class.id).toBe(outra.id);
      expect(Number(depois.cod_enrolled)).toBe(numero);
    }, 60000);

    it('⚠️ turma sem período letivo → 400 e nada é gravado', async () => {
      const c = await cursinho();
      const turma = await turmaDoAno(c.representative.id, ANO);
      await dataSource.query(
        'UPDATE classes SET course_period_id = NULL WHERE id = ?',
        [turma.id],
      );
      const id = await candidato(c);

      const res = await confirmar(c, id, turma.id).expect(400);

      expect(res.body.message).toContain('não tem período letivo');
      const depois = await buscar(id);
      expect(depois.applicationStatus).toBe(StatusApplication.DeclaredInterest);
      expect(depois.cod_enrolled).toBeNull();
    }, 60000);

    it('⚠️ ano com 9999 matrículas → 400, sem invadir o ano seguinte', async () => {
      const c = await cursinho();
      const turma = await turmaDoAno(c.representative.id, 2091);
      await gravarCodigo(await candidato(c), '20919999');
      const id = await candidato(c);

      const res = await confirmar(c, id, turma.id).expect(400);

      expect(res.body.message).toContain('limite de matrículas de 2091');
      expect((await buscar(id)).cod_enrolled).toBeNull();
    }, 60000);
  });

  it('should upload profile photo student', async () => {
    const { inscription, token } = await createPartnerPrepCourse();

    const { id } = await createStudent(inscription.id);
    const student = await studentCourseService.findOneBy({ id });
    expect(student.photo).toBeNull();

    await request(app.getHttpServer())
      .patch(`/student-course/profile-image`)
      .send({
        studentId: id,
      })
      .set({
        Authorization: `Bearer ${token}`,
      })
      .attach('profilePhoto', null)
      .expect(200);

    const updated = await studentCourseService.findOneBy({ id });
    expect(updated.photo).toBe('hashKeyFile');
  });

  it('declarar interesse - estudante não existe', async () => {
    const userStudentDto = await CreateUserDtoInputFaker();
    await userService.create(userStudentDto);
    const userStudent = await userRepository.findOneBy({
      email: userStudentDto.email,
    });

    const token = await jwtService.signAsync(
      { user: { id: userStudent.id } },
      { expiresIn: '2h' },
    );

    // Simular arquivos falsos de teste
    const fakeFileBuffer = Buffer.from('conteúdo fake de um arquivo pdf');
    const fakePhotoBuffer = Buffer.from('imagem fake');

    const fakeStudentId = 'hashid-not-exist';

    await request(app.getHttpServer())
      .patch(`/student-course/declared-interest`)
      .set({ Authorization: `Bearer ${token}` })
      .field('studentId', fakeStudentId)
      .field('areaInterest', 'Educação') // pode repetir se quiser múltiplos
      .field('selectedCourses', 'História')
      .attach('files', fakeFileBuffer, 'fake.pdf')
      .attach('photo', fakePhotoBuffer, 'fake.jpg')
      .expect(404)
      .expect((res) => {
        expect(res.body).toHaveProperty('message');
        expect(res.body.message).toBe('Estudante não encontrado');
      });
  });

  it('declarar interesse - estudante já declarou interesse', async () => {
    const { representative } = await createPartnerPrepCourse();

    const inscriptionCourseDto = CreateInscriptionCourseDTOInputFaker();
    const inscription = await inscriptionCourseService.create(
      inscriptionCourseDto,
      representative.id,
    );

    const { id: studentId } = await createStudent(inscription.id);

    const student = await studentCourseService.findOneBy({ id: studentId });

    student.applicationStatus = StatusApplication.DeclaredInterest;
    await studentCourseRepository.update(student);

    const token = await jwtService.signAsync(
      { user: { id: student.userId } },
      { expiresIn: '2h' },
    );

    // Simular arquivos falsos de teste
    const fakeFileBuffer = Buffer.from('conteúdo fake de um arquivo pdf');
    const fakePhotoBuffer = Buffer.from('imagem fake');

    await request(app.getHttpServer())
      .patch(`/student-course/declared-interest`)
      .set({ Authorization: `Bearer ${token}` })
      .field('studentId', student.id)
      .field('areaInterest', 'Educação') // pode repetir se quiser múltiplos
      .field('selectedCourses', 'História')
      .attach('files', fakeFileBuffer, 'fake.pdf')
      .attach('photo', fakePhotoBuffer, 'fake.jpg')
      .expect(400)
      .expect((res) => {
        expect(res.body).toHaveProperty('message');
        expect(res.body.message).toBe(
          'Você já declarou interesse neste Processo Seletivo',
        );
      });
  });

  it('declarar interesse - estudante não convocado', async () => {
    const { representative } = await createPartnerPrepCourse();

    const inscriptionCourseDto = CreateInscriptionCourseDTOInputFaker();
    const inscription = await inscriptionCourseService.create(
      inscriptionCourseDto,
      representative.id,
    );

    const { id: studentId } = await createStudent(inscription.id);

    const student = await studentCourseService.findOneBy({ id: studentId });

    student.applicationStatus = StatusApplication.UnderReview;
    await studentCourseRepository.update(student);

    const token = await jwtService.signAsync(
      { user: { id: student.userId } },
      { expiresIn: '2h' },
    );

    // Simular arquivos falsos de teste
    const fakeFileBuffer = Buffer.from('conteúdo fake de um arquivo pdf');
    const fakePhotoBuffer = Buffer.from('imagem fake');

    await request(app.getHttpServer())
      .patch(`/student-course/declared-interest`)
      .set({ Authorization: `Bearer ${token}` })
      .field('studentId', student.id)
      .field('areaInterest', 'Educação') // pode repetir se quiser múltiplos
      .field('selectedCourses', 'História')
      .attach('files', fakeFileBuffer, 'fake.pdf')
      .attach('photo', fakePhotoBuffer, 'fake.jpg')
      .expect(400)
      .expect((res) => {
        expect(res.body).toHaveProperty('message');
        expect(res.body.message).toBe(
          'Apenas estudantes convocados para matricular podem declarar interesse',
        );
      });
  });

  it('declarar interesse - estudante deve declarar interesse', async () => {
    const { representative } = await createPartnerPrepCourse();

    const inscriptionCourseDto = CreateInscriptionCourseDTOInputFaker();
    const inscription = await inscriptionCourseService.create(
      inscriptionCourseDto,
      representative.id,
    );

    const { id: studentId } = await createStudent(inscription.id);

    const student = await studentCourseService.findOneBy({ id: studentId });

    student.applicationStatus = StatusApplication.CalledForEnrollment;
    await studentCourseRepository.update(student);

    const token = await jwtService.signAsync(
      { user: { id: student.userId } },
      { expiresIn: '2h' },
    );

    // Simular arquivos falsos de teste
    const fakeFileBuffer = Buffer.from('conteúdo fake de um arquivo pdf');
    const fakePhotoBuffer = Buffer.from('imagem fake');

    await request(app.getHttpServer())
      .patch(`/student-course/declared-interest`)
      .set({ Authorization: `Bearer ${token}` })
      .field('studentId', student.id)
      .field('areaInterest', 'Educação') // pode repetir se quiser múltiplos
      .field('selectedCourses', 'História')
      .attach('files', fakeFileBuffer, 'fake.pdf')
      .attach('photo', fakePhotoBuffer, 'fake.jpg')
      .expect(200);

    const updated = await studentCourseService.findOneBy({ id: studentId });

    expect(updated.applicationStatus).toBe(StatusApplication.DeclaredInterest);
    expect(updated.photo).toBe('hashKeyFile');
  });

  it('atualizar isfree do estudante que não existe', async () => {
    const { representative } = await createPartnerPrepCourse();

    const token = await jwtService.signAsync(
      { user: { id: representative.id } },
      { expiresIn: '2h' },
    );

    const dto = {
      idStudentCourse: 'hash-not-exist',
      isFree: false,
    };

    await request(app.getHttpServer())
      .patch(`/student-course/update-is-free`)
      .send(dto)
      .set({ Authorization: `Bearer ${token}` })
      .expect(404)
      .expect((res) => {
        expect(res.body).toHaveProperty('message');
        expect(res.body.message).toBe('Estudante não encontrado');
      });
  });

  it('só deveria atualizar se o status do estudante for em analise', async () => {
    const { representative } = await createPartnerPrepCourse();

    const inscriptionCourseDto = CreateInscriptionCourseDTOInputFaker();
    const inscription = await inscriptionCourseService.create(
      inscriptionCourseDto,
      representative.id,
    );

    const { id: studentId } = await createStudent(inscription.id);

    const student = await studentCourseService.findOneBy({ id: studentId });
    student.applicationStatus = StatusApplication.CalledForEnrollment;
    await studentCourseRepository.update(student);

    const token = await jwtService.signAsync(
      { user: { id: representative.id } },
      { expiresIn: '2h' },
    );

    const dto = {
      idStudentCourse: student.id,
      isFree: false,
    };

    await request(app.getHttpServer())
      .patch(`/student-course/update-is-free`)
      .send(dto)
      .set({ Authorization: `Bearer ${token}` })
      .expect(400)
      .expect((res) => {
        expect(res.body).toHaveProperty('message');
        expect(res.body.message).toBe(
          'Não é possível alterar informações do estudantes. Status Block',
        );
      });
  });

  it('deveria atualizar se o status do estudante', async () => {
    const { representative } = await createPartnerPrepCourse();

    const inscriptionCourseDto = CreateInscriptionCourseDTOInputFaker();
    const inscription = await inscriptionCourseService.create(
      inscriptionCourseDto,
      representative.id,
    );

    const { id: studentId } = await createStudent(inscription.id);

    const student = await studentCourseService.findOneBy({ id: studentId });

    const token = await jwtService.signAsync(
      { user: { id: representative.id } },
      { expiresIn: '2h' },
    );

    const dto = {
      idStudentCourse: student.id,
      isFree: false,
    };

    await request(app.getHttpServer())
      .patch(`/student-course/update-is-free`)
      .send(dto)
      .set({ Authorization: `Bearer ${token}` })
      .expect(200);

    const updated = await studentCourseService.findOneBy({ id: studentId });

    expect(updated.isFree).toBe(false);
    expect(updated.applicationStatus).toBe(StatusApplication.UnderReview);
  });

  it('selecionar para lista de convocação, estudante não existe', async () => {
    const { representative } = await createPartnerPrepCourse();

    const token = await jwtService.signAsync(
      { user: { id: representative.id } },
      { expiresIn: '2h' },
    );

    const dto = {
      idStudentCourse: 'hash-not-exist',
      enrolled: true,
    };

    await request(app.getHttpServer())
      .patch(`/student-course/update-select-enrolled`)
      .send(dto)
      .set({ Authorization: `Bearer ${token}` })
      .expect(404)
      .expect((res) => {
        expect(res.body).toHaveProperty('message');
        expect(res.body.message).toBe('Estudante não encontrado');
      });
  });

  it('selecionar para lista de convocação, estudante já matriculado', async () => {
    const { representative } = await createPartnerPrepCourse();

    const inscriptionCourseDto = CreateInscriptionCourseDTOInputFaker();
    const inscription = await inscriptionCourseService.create(
      inscriptionCourseDto,
      representative.id,
    );

    const { id: studentId } = await createStudent(inscription.id);
    const student = await studentCourseService.findOneBy({ id: studentId });
    student.applicationStatus = StatusApplication.Enrolled;
    await studentCourseRepository.update(student);

    const token = await jwtService.signAsync(
      { user: { id: representative.id } },
      { expiresIn: '2h' },
    );

    const dto = {
      idStudentCourse: student.id,
      enrolled: true,
    };

    await request(app.getHttpServer())
      .patch(`/student-course/update-select-enrolled`)
      .send(dto)
      .set({ Authorization: `Bearer ${token}` })
      .expect(400)
      .expect((res) => {
        expect(res.body).toHaveProperty('message');
        expect(res.body.message).toBe(
          'Não é possível alterar status de convocação de estudantes matriculados',
        );
      });
  });

  it('selecionar para lista de convocação, estudante não convocado ou em analise', async () => {
    const { representative } = await createPartnerPrepCourse();

    const inscriptionCourseDto = CreateInscriptionCourseDTOInputFaker();
    const inscription = await inscriptionCourseService.create(
      inscriptionCourseDto,
      representative.id,
    );

    const { id: studentId } = await createStudent(inscription.id);
    const student = await studentCourseService.findOneBy({ id: studentId });
    student.applicationStatus = StatusApplication.MissedDeadline;
    await studentCourseRepository.update(student);

    const token = await jwtService.signAsync(
      { user: { id: representative.id } },
      { expiresIn: '2h' },
    );

    const dto = {
      idStudentCourse: student.id,
      enrolled: true,
    };

    await request(app.getHttpServer())
      .patch(`/student-course/update-select-enrolled`)
      .send(dto)
      .set({ Authorization: `Bearer ${token}` })
      .expect(400)
      .expect((res) => {
        expect(res.body).toHaveProperty('message');
        expect(res.body.message).toBe(
          'Não é possível alterar informações do estudantes. Status Block',
        );
      });
  });

  it('selecionar para lista de convocação', async () => {
    const { representative } = await createPartnerPrepCourse();

    const inscriptionCourseDto = CreateInscriptionCourseDTOInputFaker();
    const inscription = await inscriptionCourseService.create(
      inscriptionCourseDto,
      representative.id,
    );

    const { id: studentId } = await createStudent(inscription.id);
    const student = await studentCourseService.findOneBy({ id: studentId });
    expect(student.selectEnrolled).toBe(false);

    const token = await jwtService.signAsync(
      { user: { id: representative.id } },
      { expiresIn: '2h' },
    );

    const dto = {
      idStudentCourse: student.id,
      enrolled: true,
    };

    await request(app.getHttpServer())
      .patch(`/student-course/update-select-enrolled`)
      .send(dto)
      .set({ Authorization: `Bearer ${token}` })
      .expect(200);

    const updated = await studentCourseService.findOneBy({ id: studentId });
    expect(updated.selectEnrolled).toBe(true);

    const dto2 = {
      idStudentCourse: student.id,
      enrolled: false,
    };

    await request(app.getHttpServer())
      .patch(`/student-course/update-select-enrolled`)
      .send(dto2)
      .set({ Authorization: `Bearer ${token}` })
      .expect(200);

    const updated2 = await studentCourseService.findOneBy({ id: studentId });
    expect(updated2.selectEnrolled).toBe(false);
  });

  it('selecionar para lista de convocação, remove estudante lista de espera', async () => {
    const { representative } = await createPartnerPrepCourse();

    const inscriptionCourseDto = CreateInscriptionCourseDTOInputFaker();
    const inscription = await inscriptionCourseService.create(
      inscriptionCourseDto,
      representative.id,
    );

    const { id: studentId } = await createStudent(inscription.id);
    const student = await studentCourseService.findOneBy({ id: studentId });
    expect(student.selectEnrolled).toBe(false);

    await inscriptionCourseService.updateWaitingList(
      inscription.id,
      student.id,
      true,
    );

    const updated = await studentCourseService.findOneBy({ id: studentId });
    expect(updated.waitingList).toBe(true);

    const token = await jwtService.signAsync(
      { user: { id: representative.id } },
      { expiresIn: '2h' },
    );

    const dto = {
      idStudentCourse: student.id,
      enrolled: true,
    };

    await request(app.getHttpServer())
      .patch(`/student-course/update-select-enrolled`)
      .send(dto)
      .set({ Authorization: `Bearer ${token}` })
      .expect(200);

    const updated2 = await studentCourseService.findOneBy({ id: studentId });
    expect(updated2.waitingList).toBe(false);
  });

  it('agendando convocação de matrícula, inscrição não encontrada', async () => {
    const { representative } = await createPartnerPrepCourse();

    const token = await jwtService.signAsync(
      { user: { id: representative.id } },
      { expiresIn: '2h' },
    );

    const dto = {
      data_start: new Date(),
      data_end: new Date(),
      inscriptionId: 'hash-not-exist',
    };

    await request(app.getHttpServer())
      .post(`/student-course/schedule-enrolled`)
      .send(dto)
      .set({ Authorization: `Bearer ${token}` })
      .expect(404)
      .expect((res) => {
        expect(res.body).toHaveProperty('message');
        expect(res.body.message).toBe('Processo Seletivo nao encontrado');
      });
  });

  it('agendando convocação de matrícula, sem estudantes', async () => {
    const { representative } = await createPartnerPrepCourse();

    const inscriptionCourseDto = CreateInscriptionCourseDTOInputFaker();
    const inscription = await inscriptionCourseService.create(
      inscriptionCourseDto,
      representative.id,
    );

    const token = await jwtService.signAsync(
      { user: { id: representative.id } },
      { expiresIn: '2h' },
    );

    const startDate = new Date();
    const endDate = new Date();

    const dto = {
      data_start: startDate,
      data_end: endDate,
      inscriptionId: inscription.id,
    };

    await request(app.getHttpServer())
      .post(`/student-course/schedule-enrolled`)
      .send(dto)
      .set({ Authorization: `Bearer ${token}` })
      .expect(400)
      .expect((res) => {
        expect(res.body).toHaveProperty('message');
        expect(res.body.message).toBe('Nenhum estudante selecionado');
      });
  });

  it('agendando convocação de matrícula', async () => {
    const { representative } = await createPartnerPrepCourse();

    const inscriptionCourseDto = CreateInscriptionCourseDTOInputFaker();
    const inscription = await inscriptionCourseService.create(
      inscriptionCourseDto,
      representative.id,
    );

    const { id: studentId } = await createStudent(inscription.id);
    const student = await studentCourseService.findOneBy({ id: studentId });
    student.selectEnrolled = true;
    await studentCourseRepository.update(student);

    const { id } = await createStudent(inscription.id);
    const student2 = await studentCourseService.findOneBy({ id });
    student2.selectEnrolled = true;
    await studentCourseRepository.update(student2);

    const token = await jwtService.signAsync(
      { user: { id: representative.id } },
      { expiresIn: '2h' },
    );

    const startDate = new Date();
    startDate.setDate(startDate.getDate() + 1);
    const endDate = new Date();
    endDate.setDate(endDate.getDate() + 2);

    const dto = {
      data_start: startDate,
      data_end: endDate,
      inscriptionId: inscription.id,
    };

    await request(app.getHttpServer())
      .post(`/student-course/schedule-enrolled`)
      .send(dto)
      .set({ Authorization: `Bearer ${token}` })
      .expect(200);

    startDate.setHours(0, 0, 0, 0);
    endDate.setHours(23, 59, 59, 999);

    const updated = await studentCourseService.findOneBy({ id: studentId });
    expect(
      updated.selectEnrolledAt.getTime() - startDate.getTime(),
    ).toBeLessThanOrEqual(1000);
    expect(
      updated.limitEnrolledAt.getTime() - endDate.getTime(),
    ).toBeLessThanOrEqual(1000);
    expect(updated.selectEnrolled).toBe(false);
    expect(updated.applicationStatus).toBe(
      StatusApplication.CalledForEnrollment,
    );

    const updated2 = await studentCourseService.findOneBy({ id });
    expect(
      updated2.selectEnrolledAt.getTime() - startDate.getTime(),
    ).toBeLessThanOrEqual(1000);
    expect(
      updated2.limitEnrolledAt.getTime() - endDate.getTime(),
    ).toBeLessThanOrEqual(1000);
    expect(updated2.selectEnrolled).toBe(false);
    expect(updated2.applicationStatus).toBe(
      StatusApplication.CalledForEnrollment,
    );
  });

  it('reset de estudante, estudante nao encontrado', async () => {
    const { representative } = await createPartnerPrepCourse();

    const token = await jwtService.signAsync(
      { user: { id: representative.id } },
      { expiresIn: '2h' },
    );

    const dto = {
      studentId: 'hash-not-exist',
    };

    await request(app.getHttpServer())
      .patch(`/student-course/reset-student`)
      .send(dto)
      .set({ Authorization: `Bearer ${token}` })
      .expect(404)
      .expect((res) => {
        expect(res.body).toHaveProperty('message');
        expect(res.body.message).toBe('Estudante não encontrado');
      });
  });

  it('reset de estudante já matriculado', async () => {
    const { representative } = await createPartnerPrepCourse();

    const inscriptionCourseDto = CreateInscriptionCourseDTOInputFaker();
    const inscription = await inscriptionCourseService.create(
      inscriptionCourseDto,
      representative.id,
    );

    const { id: studentId } = await createStudent(inscription.id);
    const student = await studentCourseService.findOneBy({ id: studentId });
    student.applicationStatus = StatusApplication.Enrolled;
    await studentCourseRepository.update(student);

    const token = await jwtService.signAsync(
      { user: { id: representative.id } },
      { expiresIn: '2h' },
    );

    const dto = {
      studentId,
    };

    await request(app.getHttpServer())
      .patch(`/student-course/reset-student`)
      .send(dto)
      .set({ Authorization: `Bearer ${token}` })
      .expect(400)
      .expect((res) => {
        expect(res.body).toHaveProperty('message');
        expect(res.body.message).toBe(
          'Não é possivel resetar estudante matriculado',
        );
      });
  });

  it('reset de estudante', async () => {
    const { representative } = await createPartnerPrepCourse();

    const inscriptionCourseDto = CreateInscriptionCourseDTOInputFaker();
    const inscription = await inscriptionCourseService.create(
      inscriptionCourseDto,
      representative.id,
    );

    const { id: studentId } = await createStudent(inscription.id);
    const student = await studentCourseService.findOneBy({ id: studentId });
    student.applicationStatus = StatusApplication.CalledForEnrollment;
    student.selectEnrolled = true;
    student.isFree = false;
    student.selectEnrolledAt = new Date();
    student.selectEnrolledAt.setDate(student.selectEnrolledAt.getDate() + 1);
    student.limitEnrolledAt = new Date();
    student.limitEnrolledAt.setDate(student.limitEnrolledAt.getDate() + 2);
    await studentCourseRepository.update(student);

    await inscriptionCourseService.updateWaitingList(
      inscription.id,
      studentId,
      true,
    );

    const updatedWaiting = await studentCourseService.findOneBy({
      id: studentId,
    });
    expect(updatedWaiting.waitingList).toBe(true);

    const token = await jwtService.signAsync(
      { user: { id: representative.id } },
      { expiresIn: '2h' },
    );

    const dto = {
      studentId,
    };

    await request(app.getHttpServer())
      .patch(`/student-course/reset-student`)
      .send(dto)
      .set({ Authorization: `Bearer ${token}` })
      .expect(200);

    const updated = await studentCourseService.findOneBy({ id: studentId });
    expect(updated.applicationStatus).toBe(StatusApplication.UnderReview);
    expect(updated.selectEnrolled).toBe(false);
    expect(updated.isFree).toBe(true);
    expect(updated.selectEnrolledAt).toBeNull();
    expect(updated.limitEnrolledAt).toBeNull();
    expect(updated.waitingList).toBe(false);
  });

  it('reject de estudante, estudante nao encontrado', async () => {
    const { representative } = await createPartnerPrepCourse();

    const token = await jwtService.signAsync(
      { user: { id: representative.id } },
      { expiresIn: '2h' },
    );

    const dto = {
      studentId: 'hash-not-exist',
      reason: 'motivo',
    };

    await request(app.getHttpServer())
      .patch(`/student-course/reject-student`)
      .send(dto)
      .set({ Authorization: `Bearer ${token}` })
      .expect(404)
      .expect((res) => {
        expect(res.body).toHaveProperty('message');
        expect(res.body.message).toBe('Estudante não encontrado');
      });
  });

  it('reject de estudante, já matriculado', async () => {
    const { representative } = await createPartnerPrepCourse();

    const inscriptionCourseDto = CreateInscriptionCourseDTOInputFaker();
    const inscription = await inscriptionCourseService.create(
      inscriptionCourseDto,
      representative.id,
    );

    const { id: studentId } = await createStudent(inscription.id);
    const student = await studentCourseService.findOneBy({ id: studentId });
    student.applicationStatus = StatusApplication.Enrolled;
    await studentCourseRepository.update(student);

    const token = await jwtService.signAsync(
      { user: { id: representative.id } },
      { expiresIn: '2h' },
    );

    const dto = {
      studentId,
      reason: 'motivo',
    };

    await request(app.getHttpServer())
      .patch(`/student-course/reject-student`)
      .send(dto)
      .set({ Authorization: `Bearer ${token}` })
      .expect(400)
      .expect((res) => {
        expect(res.body).toHaveProperty('message');
        expect(res.body.message).toBe(
          'Não é possivel rejeitar estudante matriculado',
        );
      });
  });

  it('reject de estudante', async () => {
    const { representative } = await createPartnerPrepCourse();

    const inscriptionCourseDto = CreateInscriptionCourseDTOInputFaker();
    const inscription = await inscriptionCourseService.create(
      inscriptionCourseDto,
      representative.id,
    );

    const { id: studentId } = await createStudent(inscription.id);

    const token = await jwtService.signAsync(
      { user: { id: representative.id } },
      { expiresIn: '2h' },
    );

    const dto = {
      studentId,
      reason: 'motivo',
    };

    await request(app.getHttpServer())
      .patch(`/student-course/reject-student`)
      .send(dto)
      .set({ Authorization: `Bearer ${token}` })
      .expect(200);

    const updated = await studentCourseService.findOneBy({ id: studentId });
    expect(updated.applicationStatus).toBe(StatusApplication.Rejected);
  });

  it('verifica declaração de interesse, inscrição não existe', async () => {
    const userStudentDto = await CreateUserDtoInputFaker();
    await userService.create(userStudentDto);
    const userStudent = await userRepository.findOneBy({
      email: userStudentDto.email,
    });

    const token = await jwtService.signAsync(
      { user: { id: userStudent.id } },
      { expiresIn: '2h' },
    );

    await request(app.getHttpServer())
      .get(`/student-course/declared-interest/hash-not-exist`)
      .set({ Authorization: `Bearer ${token}` })
      .expect(404)
      .expect((res) => {
        expect(res.body).toHaveProperty('message');
        expect(res.body.message).toBe('Processo Seletivo não encontrado');
      });
  });

  it('verificr declaração de interesse', async () => {
    const { representative } = await createPartnerPrepCourse();

    const inscriptionCourseDto = CreateInscriptionCourseDTOInputFaker();
    const inscription = await inscriptionCourseService.create(
      inscriptionCourseDto,
      representative.id,
    );

    const userStudentDto = await CreateUserDtoInputFaker();
    await userService.create(userStudentDto);
    const userStudent = await userRepository.findOneBy({
      email: userStudentDto.email,
    });

    const token = await jwtService.signAsync(
      { user: { id: userStudent.id } },
      { expiresIn: '2h' },
    );

    await request(app.getHttpServer())
      .get(`/student-course/declared-interest/${inscription.id}`)
      .set({ Authorization: `Bearer ${token}` })
      .expect(404)
      .expect((res) => {
        expect(res.body).toHaveProperty('message');
        expect(res.body.message).toBe('Estudante não encontrado');
      });
  });

  it('verificr declaração de interesse, applicationStatus === UnderReview', async () => {
    const { representative } = await createPartnerPrepCourse();

    const inscriptionCourseDto = CreateInscriptionCourseDTOInputFaker();
    const inscription = await inscriptionCourseService.create(
      inscriptionCourseDto,
      representative.id,
    );

    const { id: studentId } = await createStudent(inscription.id);
    const student = await studentCourseService.findOneBy({ id: studentId });
    const token = await jwtService.signAsync(
      { user: { id: student.userId } },
      { expiresIn: '2h' },
    );

    await request(app.getHttpServer())
      .get(`/student-course/declared-interest/${inscription.id}`)
      .set({ Authorization: `Bearer ${token}` })
      .expect(200)
      .expect((res) => {
        expect(res.body).toHaveProperty('requestDocuments');
        expect(res.body.requestDocuments).toBe(false); //default
        expect(res.body).toHaveProperty('convocated');
        expect(res.body.convocated).toBe(false);
        expect(res.body).toHaveProperty('declared');
        expect(res.body.declared).toBe(false);
        expect(res.body).toHaveProperty('expired');
        expect(res.body.expired).toBe(true);
        expect(res.body).toHaveProperty('studentId');
        expect(res.body.studentId).toBe(studentId);
        expect(res.body).toHaveProperty('isFree');
        expect(res.body.isFree).toBe(true);
      });
  });

  it('verificr declaração de interesse, applicationStatus === DeclaredInterest', async () => {
    const { representative } = await createPartnerPrepCourse();

    const inscriptionCourseDto = CreateInscriptionCourseDTOInputFaker();
    inscriptionCourseDto.requestDocuments = true;
    const inscription = await inscriptionCourseService.create(
      inscriptionCourseDto,
      representative.id,
    );

    const { id: studentId } = await createStudent(inscription.id);
    const student = await studentCourseService.findOneBy({ id: studentId });
    student.applicationStatus = StatusApplication.DeclaredInterest;
    student.limitEnrolledAt = new Date();
    student.limitEnrolledAt.setDate(student.limitEnrolledAt.getDate() + 1);
    await studentCourseRepository.update(student);

    const token = await jwtService.signAsync(
      { user: { id: student.userId } },
      { expiresIn: '2h' },
    );

    await request(app.getHttpServer())
      .get(`/student-course/declared-interest/${inscription.id}`)
      .set({ Authorization: `Bearer ${token}` })
      .expect(200)
      .expect((res) => {
        expect(res.body).toHaveProperty('requestDocuments');
        expect(res.body.requestDocuments).toBe(true); //default
        expect(res.body).toHaveProperty('convocated');
        expect(res.body.convocated).toBe(false);
        expect(res.body).toHaveProperty('declared');
        expect(res.body.declared).toBe(true);
        expect(res.body).toHaveProperty('expired');
        expect(res.body.expired).toBe(false);
        expect(res.body).toHaveProperty('studentId');
        expect(res.body.studentId).toBe(studentId);
        expect(res.body).toHaveProperty('isFree');
        expect(res.body.isFree).toBe(true);
      });
  });

  it('verificar declaração de interesse - estudante matriculado (Enrolled)', async () => {
    const { representative } = await createPartnerPrepCourse();

    const inscription = await inscriptionCourseService.create(
      CreateInscriptionCourseDTOInputFaker(),
      representative.id,
    );

    const { id: studentId } = await createStudent(inscription.id);
    const student = await studentCourseService.findOneBy({ id: studentId });

    student.applicationStatus = StatusApplication.Enrolled;
    student.limitEnrolledAt = new Date(Date.now() + 86400000); // amanhã
    await studentCourseRepository.update(student);

    const token = await jwtService.signAsync(
      { user: { id: student.userId } },
      { expiresIn: '2h' },
    );

    await request(app.getHttpServer())
      .get(`/student-course/declared-interest/${inscription.id}`)
      .set({ Authorization: `Bearer ${token}` })
      .expect(200)
      .expect((res) => {
        expect(res.body.declared).toBe(true);
        expect(res.body.convocated).toBe(false);
        expect(res.body.expired).toBe(false);
      });
  });

  it('verificar declaração de interesse - convocado (CalledForEnrollment), dentro do prazo', async () => {
    const { representative } = await createPartnerPrepCourse();

    const inscription = await inscriptionCourseService.create(
      CreateInscriptionCourseDTOInputFaker(),
      representative.id,
    );

    const { id: studentId } = await createStudent(inscription.id);
    const student = await studentCourseService.findOneBy({ id: studentId });

    student.applicationStatus = StatusApplication.CalledForEnrollment;
    student.limitEnrolledAt = new Date(Date.now() + 86400000); // amanhã
    await studentCourseRepository.update(student);

    const token = await jwtService.signAsync(
      { user: { id: student.userId } },
      { expiresIn: '2h' },
    );

    await request(app.getHttpServer())
      .get(`/student-course/declared-interest/${inscription.id}`)
      .set({ Authorization: `Bearer ${token}` })
      .expect(200)
      .expect((res) => {
        expect(res.body.declared).toBe(false);
        expect(res.body.convocated).toBe(true);
        expect(res.body.expired).toBe(false);
      });
  });

  it('verificar declaração de interesse - convocado (CalledForEnrollment), prazo expirado', async () => {
    const { representative } = await createPartnerPrepCourse();

    const inscription = await inscriptionCourseService.create(
      CreateInscriptionCourseDTOInputFaker(),
      representative.id,
    );

    const { id: studentId } = await createStudent(inscription.id);
    const student = await studentCourseService.findOneBy({ id: studentId });

    student.applicationStatus = StatusApplication.CalledForEnrollment;
    student.limitEnrolledAt = new Date(Date.now() - 86400000); // ontem
    await studentCourseRepository.update(student);

    const token = await jwtService.signAsync(
      { user: { id: student.userId } },
      { expiresIn: '2h' },
    );

    await request(app.getHttpServer())
      .get(`/student-course/declared-interest/${inscription.id}`)
      .set({ Authorization: `Bearer ${token}` })
      .expect(200)
      .expect((res) => {
        expect(res.body.declared).toBe(false);
        expect(res.body.convocated).toBe(true);
        expect(res.body.expired).toBe(true);
      });
  });

  it('envio de email de declaração de interesse por id, estudante não existe', async () => {
    const { representative } = await createPartnerPrepCourse();

    const token = await jwtService.signAsync(
      { user: { id: representative.id } },
      { expiresIn: '2h' },
    );

    await request(app.getHttpServer())
      .get(`/student-course/hash-not-exist-student/declared-interest/`)
      .set({ Authorization: `Bearer ${token}` })
      .expect(404)
      .expect((res) => {
        expect(res.body).toHaveProperty('message');
        expect(res.body.message).toBe('Estudante não encontrado');
      });
  });

  it('não deve enviar email se já foi enviado recentemente', async () => {
    const { representative } = await createPartnerPrepCourse();

    const inscription = await inscriptionCourseService.create(
      CreateInscriptionCourseDTOInputFaker(),
      representative.id,
    );

    const { id: studentId } = await createStudent(inscription.id);
    const student = await studentCourseService.findOneBy({ id: studentId });

    student.applicationStatus = StatusApplication.CalledForEnrollment;
    student.selectEnrolledAt = new Date(Date.now() - 86400000); // ontem
    student.limitEnrolledAt = new Date(Date.now() + 86400000); // amanhã
    await studentCourseRepository.update(student);

    // Cria log recente (< 1 hora atrás)
    const log = new LogStudent();
    log.studentId = studentId;
    log.description = 'Email de convocação enviado';
    log.applicationStatus = StatusApplication.CalledForEnrollment;
    log.createdAt = new Date(); // agora
    await logStudentRepository.create(log);

    const token = await jwtService.signAsync({
      user: { id: representative.id },
      expiresIn: '2h',
    });

    await request(app.getHttpServer())
      .get(`/student-course/${studentId}/declared-interest`)
      .set({ Authorization: `Bearer ${token}` })
      .expect(400)
      .expect((res) => {
        expect(res.body.message).toBe('Email enviado recentemente');
      });
  });

  it('deve enviar email se não há log recente', async () => {
    const { representative } = await createPartnerPrepCourse();

    const inscription = await inscriptionCourseService.create(
      CreateInscriptionCourseDTOInputFaker(),
      representative.id,
    );

    const { id: studentId } = await createStudent(inscription.id);
    const student = await studentCourseService.findOneBy({ id: studentId });

    student.applicationStatus = StatusApplication.CalledForEnrollment;
    student.selectEnrolledAt = new Date(Date.now() - 86400000); // ontem
    student.limitEnrolledAt = new Date(Date.now() + 86400000); // amanhã
    await studentCourseRepository.update(student);

    // log antigo (2 horas atrás)
    const oldDate = new Date(Date.now() - 2 * 60 * 60 * 1000);
    const log = new LogStudent();
    log.studentId = student.id;
    log.description = 'Email de convocação enviado';
    log.applicationStatus = StatusApplication.CalledForEnrollment;
    log.createdAt = oldDate;
    await logStudentRepository.create(log);

    const token = await jwtService.signAsync({
      user: { id: representative.id },
      expiresIn: '2h',
    });

    await request(app.getHttpServer())
      .get(`/student-course/${student.id}/declared-interest`)
      .set({ Authorization: `Bearer ${token}` })
      .expect(200);

    // opcional: verifica se o log foi criado
    const logs = await logStudentRepository.findAllBy({
      page: 1,
      limit: 9999,
      where: { studentId: student.id },
    });
    const hasNewLog = logs.data.some(
      (l) =>
        l.description === 'Email de convocação enviado' &&
        l.createdAt.getTime() > oldDate.getTime(),
    );
    expect(hasNewLog).toBe(true);
  });

  it('deve enviar emails em lote e registrar logs corretamente por curso e data limite', async () => {
    const { representative } = await createPartnerPrepCourse();

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 1);

    const course1 = await inscriptionCourseService.create(
      CreateInscriptionCourseDTOInputFaker(),
      representative.id,
    );
    const course2 = await inscriptionCourseService.create(
      CreateInscriptionCourseDTOInputFaker(),
      representative.id,
    );

    const createStudentsForCourse = async (
      course: typeof course1,
      deadline: Date,
      count: number,
    ) => {
      const createdIds: string[] = [];

      for (let i = 0; i < count; i++) {
        const { id: studentId } = await createStudent(course.id);
        const student = await studentCourseService.findOneBy({ id: studentId });

        student.applicationStatus = StatusApplication.CalledForEnrollment;
        student.limitEnrolledAt = deadline;
        student.selectEnrolledAt = today;
        await studentCourseRepository.update(student);

        createdIds.push(studentId);
      }

      return createdIds;
    };

    const studentsCourse1Today = await createStudentsForCourse(
      course1,
      today,
      3,
    );
    const studentsCourse2Tomorrow = await createStudentsForCourse(
      course2,
      tomorrow,
      2,
    );

    await studentCourseService.sendEmailDeclaredInterest();

    // Verifica se os logs foram criados corretamente
    const allStudentIds = [...studentsCourse1Today, ...studentsCourse2Tomorrow];
    const logs = await logStudentRepository.findAllBy({
      page: 1,
      limit: 9999,
    });

    for (const id of allStudentIds) {
      const log = logs.data.find(
        (l) =>
          l.studentId === id &&
          l.description === 'Email de convocação enviado (em lote)',
      );
      expect(log).toBeDefined();
    }
  }, 100000);

  it('deve registrar matrícula perdida para estudantes que não confirmaram no prazo', async () => {
    const { representative } = await createPartnerPrepCourse();

    const inscription = await inscriptionCourseService.create(
      CreateInscriptionCourseDTOInputFaker(),
      representative.id,
    );

    const { id: studentId1 } = await createStudent(inscription.id);
    const { id: studentId2 } = await createStudent(inscription.id);

    // Ambos os estudantes perderam o prazo
    const expiredDate = new Date();
    expiredDate.setDate(expiredDate.getDate() - 2);

    const student1 = await studentCourseService.findOneBy({ id: studentId1 });
    const student2 = await studentCourseService.findOneBy({ id: studentId2 });

    student1.applicationStatus = StatusApplication.CalledForEnrollment;
    student1.limitEnrolledAt = expiredDate;
    student2.applicationStatus = StatusApplication.CalledForEnrollment;
    student2.limitEnrolledAt = expiredDate;
    await studentCourseRepository.update(student1);
    await studentCourseRepository.update(student2);

    await studentCourseService.verifyLostEnrolled();

    const logs1 = await logStudentRepository.findAllBy({
      page: 1,
      limit: 9999,
      where: { studentId: studentId1 },
    });

    const logs2 = await logStudentRepository.findAllBy({
      page: 1,
      limit: 9999,
      where: { studentId: studentId2 },
    });

    const log1 = logs1.data.find(
      (log) =>
        log.studentId === studentId1 &&
        log.description === 'Matrícula perdida' &&
        log.applicationStatus === StatusApplication.MissedDeadline,
    );
    const log2 = logs2.data.find(
      (log) =>
        log.studentId === studentId2 &&
        log.description === 'Matrícula perdida' &&
        log.applicationStatus === StatusApplication.MissedDeadline,
    );

    expect(log1).toBeDefined();
    expect(log2).toBeDefined();
  }, 100000);

  it('deve enviar alerta no Discord se falhar ao registrar algum log de matrícula perdida', async () => {
    const { representative } = await createPartnerPrepCourse();

    const inscription = await inscriptionCourseService.create(
      CreateInscriptionCourseDTOInputFaker(),
      representative.id,
    );

    const { id: studentId1 } = await createStudent(inscription.id);

    const expiredDate = new Date();
    expiredDate.setDate(expiredDate.getDate() - 2);

    const student1 = await studentCourseService.findOneBy({ id: studentId1 });

    student1.applicationStatus = StatusApplication.CalledForEnrollment;
    student1.limitEnrolledAt = expiredDate;
    await studentCourseRepository.update(student1);

    const spy = jest
      .spyOn(studentCourseService['logStudentRepository'], 'create')
      .mockImplementation(async () => {
        throw new Error('Falha no log');
      });

    await studentCourseService.verifyLostEnrolled();

    expect(discordWebhookMock.sendMessage).toHaveBeenCalledWith(
      expect.stringContaining(`ID: ${studentId1}`),
    );

    // Restore mock
    spy.mockRestore();
  }, 100000);

  it('tenta atualizar turma de estudante, estudante não existe', async () => {
    const { representative } = await createPartnerPrepCourse();

    const token = await jwtService.signAsync({
      user: { id: representative.id },
      expiresIn: '2h',
    });

    const dto = {
      studentId: 'hash-not-exist',
      classId: 'hash-not-exist',
    };

    await request(app.getHttpServer())
      .patch(`/student-course/class`)
      .send(dto)
      .set({ Authorization: `Bearer ${token}` })
      .expect(404)
      .expect((res) => {
        expect(res.body).toHaveProperty('message');
        expect(res.body.message).toBe('Estudante não encontrado');
      });
  }, 100000);

  it('tenta atualizar turma de estudante, turma não existe', async () => {
    const { representative } = await createPartnerPrepCourse();

    const inscription = await inscriptionCourseService.create(
      CreateInscriptionCourseDTOInputFaker(),
      representative.id,
    );

    const { id: studentId } = await createStudent(inscription.id);

    const token = await jwtService.signAsync({
      user: { id: representative.id },
      expiresIn: '2h',
    });

    const dto = {
      studentId: studentId,
      classId: 'hash-not-exist',
    };

    await request(app.getHttpServer())
      .patch(`/student-course/class`)
      .send(dto)
      .set({ Authorization: `Bearer ${token}` })
      .expect(404)
      .expect((res) => {
        expect(res.body).toHaveProperty('message');
        expect(res.body.message).toBe('Turma não encontrada');
      });
  }, 100000);

  it('tenta atualizar turma de estudante, adiciona turma', async () => {
    const { representative } = await createPartnerPrepCourse();

    const inscription = await inscriptionCourseService.create(
      CreateInscriptionCourseDTOInputFaker(),
      representative.id,
    );

    const { id: studentId } = await createStudent(inscription.id);
    // Só matriculado muda de turma (tickets-documentacao, card 15).
    const matriculado = await studentCourseService.findOneBy({ id: studentId });
    matriculado.applicationStatus = StatusApplication.Enrolled;
    await studentCourseRepository.update(matriculado);

    const token = await jwtService.signAsync({
      user: { id: representative.id },
      expiresIn: '2h',
    });

    const classEntity = await createClass(representative.id);

    const dto = {
      studentId: studentId,
      classId: classEntity.id,
    };

    await request(app.getHttpServer())
      .patch(`/student-course/class`)
      .send(dto)
      .set({ Authorization: `Bearer ${token}` })
      .expect(200);

    const updated = await studentCourseService.findOneBy({ id: studentId });
    expect(updated.class.id).toBe(classEntity.id);
  }, 100000);

  it('deve retornar estudantes paginados', async () => {
    // 1. Cria representante e token
    const { representative } = await createPartnerPrepCourse();
    const token = await jwtService.signAsync({
      user: { id: representative.id },
    });

    // 2. Cria processo seletivo vinculado
    const inscription = await inscriptionCourseService.create(
      CreateInscriptionCourseDTOInputFaker(),
      representative.id,
    );

    // 3. Cria estudantes com código de matrícula
    for (let i = 0; i < 3; i++) {
      const { id } = await createStudent(inscription.id);
      const student = await studentCourseService.findOneBy({ id });
      student.applicationStatus = StatusApplication.DeclaredInterest;
      await studentCourseRepository.update(student);
      await confirmEnrollmentWithClass(student.id, representative.id);
    }

    // 4. Faz chamada à rota sem filtro nem ordenação
    const response = await request(app.getHttpServer())
      .get('/student-course/enrolled?inscriptionId=' + inscription.id)
      .set({ Authorization: `Bearer ${token}` })
      .expect(200);

    // 5. Valida estrutura da resposta
    expect(response.body).toHaveProperty('students.data');
    expect(Array.isArray(response.body.students.data)).toBe(true);
    expect(response.body.students.data.length).toBe(3);
    expect(response.body.students).toHaveProperty('page', 1);
    expect(response.body.students).toHaveProperty('limit', 30);
    expect(response.body.students).toHaveProperty('totalItems', 3);

    // 6. Valida campos essenciais de um estudante retornado
    const student = response.body.students.data[0];
    expect(student).toHaveProperty('id');
    expect(student).toHaveProperty('name');
    expect(student).toHaveProperty('email');
    expect(student).toHaveProperty('cod_enrolled');
    expect(student).toHaveProperty('applicationStatus');
    expect(student).toHaveProperty('class');
  }, 100000);

  it('busca por texto casa matrícula, nome exibido e email', async () => {
    const { representative } = await createPartnerPrepCourse();
    const token = await jwtService.signAsync({
      user: { id: representative.id },
    });
    const inscription = await inscriptionCourseService.create(
      CreateInscriptionCourseDTOInputFaker(),
      representative.id,
    );
    for (let i = 0; i < 3; i++) {
      const { id } = await createStudent(inscription.id);
      const student = await studentCourseService.findOneBy({ id });
      student.applicationStatus = StatusApplication.DeclaredInterest;
      await studentCourseRepository.update(student);
      await confirmEnrollmentWithClass(student.id, representative.id);
    }

    const listar = (search?: string) =>
      request(app.getHttpServer())
        .get(
          '/student-course/enrolled?inscriptionId=' +
            inscription.id +
            (search ? '&search=' + encodeURIComponent(search) : ''),
        )
        .set({ Authorization: `Bearer ${token}` })
        .expect(200);

    const todos = (await listar()).body.students.data;
    expect(todos).toHaveLength(3);
    const alvo = todos[0];

    for (const termo of [
      alvo.cod_enrolled,
      alvo.name,
      alvo.name.toUpperCase(),
    ]) {
      const { body } = await listar(termo);
      expect(body.students.data.map((s) => s.id)).toContain(alvo.id);
      expect(body.students.totalItems).toBe(body.students.data.length);
    }

    const porEmail = (await listar(alvo.email)).body.students.data;
    expect(porEmail.map((s) => s.id)).toEqual([alvo.id]);

    const nada = (await listar('zzz-ninguem-%_')).body.students;
    expect(nada.totalItems).toBe(0);
  }, 100000);

  //Filter: field, value, operator - Sort: field, sort - expected
  test.each([
    ['class', faker.company.name(), null, null, null, 1],
    ['birthday', new Date('1999-01-01'), 'after', null, null, 2],
  ])(
    'deve retornar estudantes paginados com filtro e ordenação',
    async (field, value, operator, order, sort, expected) => {
      // 1. Cria representante e token
      const { representative } = await createPartnerPrepCourse();

      const inscription = await inscriptionCourseService.create(
        CreateInscriptionCourseDTOInputFaker(),
        representative.id,
      );

      const { id: studentId } = await createStudent(inscription.id);
      const student = await studentCourseService.findOneBy({ id: studentId });
      student.applicationStatus = StatusApplication.DeclaredInterest;
      await studentCourseRepository.update(student);
      await confirmEnrollmentWithClass(student.id, representative.id);

      // tickets/068: o filtro lê o nascimento da matrícula.
      await dataSource.query(
        `UPDATE student_course SET birthday = '2000-01-01' WHERE id = ?`,
        [student.id],
      );

      if (field === 'class') {
        const classEntity = await createClass(
          representative.id,
          value as string,
        );
        await studentCourseService.updateClass(student.id, classEntity.id);
      }

      const { id: studentId2 } = await createStudent(inscription.id);
      const student2 = await studentCourseService.findOneBy({ id: studentId2 });
      student2.applicationStatus = StatusApplication.DeclaredInterest;
      await studentCourseRepository.update(student2);
      await confirmEnrollmentWithClass(student2.id, representative.id);

      await dataSource.query(
        `UPDATE student_course SET birthday = '2000-01-01' WHERE id = ?`,
        [student2.id],
      );

      const token = await jwtService.signAsync({
        user: { id: representative.id },
        expiresIn: '2h',
      });

      const filterValue =
        value instanceof Date ? value.toISOString().slice(0, 10) : value;
      let url = `/student-course/enrolled?filter[field]=${field}&filter[value]=${encodeURIComponent(filterValue)}`;
      if (operator) {
        url += `&filter[operator]=${operator}`;
      }
      if (order) {
        url += `&sort[${sort}]=${order}`;
      }
      url += `&inscriptionId=${inscription.id}`;

      const response = await request(app.getHttpServer())
        .get(url)
        .set({ Authorization: `Bearer ${token}` })
        .expect(200);

      // 5. Valida estrutura da resposta
      expect(response.body).toHaveProperty('students.data');
      expect(Array.isArray(response.body.students.data)).toBe(true);
      expect(response.body.students.data.length).toBe(expected);
    },
  );

  it('deve rejeitar filtro com campo fora da whitelist', async () => {
    const { representative } = await createPartnerPrepCourse();

    const inscription = await inscriptionCourseService.create(
      CreateInscriptionCourseDTOInputFaker(),
      representative.id,
    );

    const { id: studentId } = await createStudent(inscription.id);
    const student = await studentCourseService.findOneBy({ id: studentId });
    student.applicationStatus = StatusApplication.DeclaredInterest;
    await studentCourseRepository.update(student);
    await confirmEnrollmentWithClass(student.id, representative.id);

    const token = await jwtService.signAsync({
      user: { id: representative.id },
    });

    const payload = encodeURIComponent('id" OR "1"="1');

    await request(app.getHttpServer())
      .get(
        `/student-course/enrolled?filter[field]=${payload}&filter[value]=x&inscriptionId=${inscription.id}`,
      )
      .set({ Authorization: `Bearer ${token}` })
      .expect(400);
  }, 100000);

  it('deve tratar valor de filtro com aspas como texto literal, sem quebrar a query', async () => {
    const { representative } = await createPartnerPrepCourse();

    const inscription = await inscriptionCourseService.create(
      CreateInscriptionCourseDTOInputFaker(),
      representative.id,
    );

    const { id: studentId } = await createStudent(inscription.id);
    const student = await studentCourseService.findOneBy({ id: studentId });
    student.applicationStatus = StatusApplication.DeclaredInterest;
    await studentCourseRepository.update(student);
    await confirmEnrollmentWithClass(student.id, representative.id);

    const token = await jwtService.signAsync({
      user: { id: representative.id },
    });

    const payload = encodeURIComponent('%" OR "1"="1');

    const response = await request(app.getHttpServer())
      .get(
        `/student-course/enrolled?filter[field]=cpf&filter[value]=${payload}&inscriptionId=${inscription.id}`,
      )
      .set({ Authorization: `Bearer ${token}` })
      .expect(200);

    expect(response.body.students.data.length).toBe(0);
  }, 100000);

  it('deve filtrar por CPF corretamente (caso positivo do ramo da whitelist)', async () => {
    const { representative } = await createPartnerPrepCourse();

    const inscription = await inscriptionCourseService.create(
      CreateInscriptionCourseDTOInputFaker(),
      representative.id,
    );

    const { id: studentId } = await createStudent(inscription.id);
    const student = await studentCourseService.findOneBy({ id: studentId });
    student.applicationStatus = StatusApplication.DeclaredInterest;
    await studentCourseRepository.update(student);
    await confirmEnrollmentWithClass(student.id, representative.id);

    const { id: studentId2 } = await createStudent(inscription.id);
    const student2 = await studentCourseService.findOneBy({ id: studentId2 });
    student2.applicationStatus = StatusApplication.DeclaredInterest;
    await studentCourseRepository.update(student2);
    await confirmEnrollmentWithClass(student2.id, representative.id);

    const firstStudent = await studentCourseService.findOneBy({
      id: studentId,
    });

    const token = await jwtService.signAsync({
      user: { id: representative.id },
    });

    const payload = encodeURIComponent(firstStudent.cpf);

    const response = await request(app.getHttpServer())
      .get(
        `/student-course/enrolled?filter[field]=cpf&filter[value]=${payload}&inscriptionId=${inscription.id}`,
      )
      .set({ Authorization: `Bearer ${token}` })
      .expect(200);

    expect(response.body.students.data.length).toBe(1);
    expect(response.body.students.data[0].id).toBe(firstStudent.id);
  }, 100000);

  // ========================
  // Testes de declaração por etapa
  // ========================

  async function createCalledStudent(inscriptionId: string) {
    const { id: studentId } = await createStudent(inscriptionId);
    const student = await studentCourseService.findOneBy({ id: studentId });
    student.applicationStatus = StatusApplication.CalledForEnrollment;
    student.limitEnrolledAt = new Date(Date.now() + 1000 * 60 * 60 * 24 * 7);
    student.selectEnrolledAt = new Date();
    await studentCourseRepository.update(student);

    const token = await jwtService.signAsync(
      { user: { id: student.userId } },
      { expiresIn: '2h' },
    );

    return { student, token, studentId };
  }

  it('declaração por etapa - submitDocuments com requestDocuments=true', async () => {
    const { representative } = await createPartnerPrepCourse();

    const inscriptionDto = CreateInscriptionCourseDTOInputFaker();
    inscriptionDto.requestDocuments = true;
    const inscription = await inscriptionCourseService.create(
      inscriptionDto,
      representative.id,
    );

    const { student, token } = await createCalledStudent(inscription.id);

    const fakeFileBuffer = Buffer.from('conteúdo fake de um arquivo pdf');

    await request(app.getHttpServer())
      .patch('/student-course/declaration-documents')
      .set({ Authorization: `Bearer ${token}` })
      .field('studentId', student.id)
      .attach('files', fakeFileBuffer, 'doc.pdf')
      .expect(200);

    const updated = await studentCourseService.findOneBy({ id: student.id });
    expect(updated.documentsDone).toBe(true);
  }, 30000);

  it('declaração por etapa - submitDocuments impede reenvio', async () => {
    const { representative } = await createPartnerPrepCourse();

    const inscriptionDto = CreateInscriptionCourseDTOInputFaker();
    inscriptionDto.requestDocuments = true;
    const inscription = await inscriptionCourseService.create(
      inscriptionDto,
      representative.id,
    );

    const { student, token } = await createCalledStudent(inscription.id);
    student.documentsDone = true;
    await studentCourseRepository.update(student);

    const fakeFileBuffer = Buffer.from('conteúdo fake');

    await request(app.getHttpServer())
      .patch('/student-course/declaration-documents')
      .set({ Authorization: `Bearer ${token}` })
      .field('studentId', student.id)
      .attach('files', fakeFileBuffer, 'doc.pdf')
      .expect(400)
      .expect((res) => {
        expect(res.body.message).toBe('Documentos já foram enviados');
      });
  }, 30000);

  it('declaração por etapa - submitDocuments rejeita se requestDocuments=false', async () => {
    const { representative } = await createPartnerPrepCourse();

    const inscriptionDto = CreateInscriptionCourseDTOInputFaker();
    inscriptionDto.requestDocuments = false;
    const inscription = await inscriptionCourseService.create(
      inscriptionDto,
      representative.id,
    );

    const { student, token } = await createCalledStudent(inscription.id);

    const fakeFileBuffer = Buffer.from('conteúdo fake');

    await request(app.getHttpServer())
      .patch('/student-course/declaration-documents')
      .set({ Authorization: `Bearer ${token}` })
      .field('studentId', student.id)
      .attach('files', fakeFileBuffer, 'doc.pdf')
      .expect(400)
      .expect((res) => {
        expect(res.body.message).toBe(
          'Este processo seletivo não exige documentos',
        );
      });
  }, 30000);

  it('declaração por etapa - submitPhoto', async () => {
    const { representative } = await createPartnerPrepCourse();

    const inscription = await inscriptionCourseService.create(
      CreateInscriptionCourseDTOInputFaker(),
      representative.id,
    );

    const { student, token } = await createCalledStudent(inscription.id);

    const fakePhotoBuffer = Buffer.from('imagem fake');

    await request(app.getHttpServer())
      .patch('/student-course/declaration-photo')
      .set({ Authorization: `Bearer ${token}` })
      .field('studentId', student.id)
      .attach('photo', fakePhotoBuffer, 'photo.jpg')
      .expect(200);

    const updated = await studentCourseService.findOneBy({ id: student.id });
    expect(updated.photoDone).toBe(true);
    expect(updated.photo).toBe('hashKeyFile');
  }, 30000);

  it('declaração por etapa - submitPhoto impede reenvio', async () => {
    const { representative } = await createPartnerPrepCourse();

    const inscription = await inscriptionCourseService.create(
      CreateInscriptionCourseDTOInputFaker(),
      representative.id,
    );

    const { student, token } = await createCalledStudent(inscription.id);
    student.photoDone = true;
    await studentCourseRepository.update(student);

    const fakePhotoBuffer = Buffer.from('imagem fake');

    await request(app.getHttpServer())
      .patch('/student-course/declaration-photo')
      .set({ Authorization: `Bearer ${token}` })
      .field('studentId', student.id)
      .attach('photo', fakePhotoBuffer, 'photo.jpg')
      .expect(400)
      .expect((res) => {
        expect(res.body.message).toBe('Foto já foi enviada');
      });
  }, 30000);

  it('declaração por etapa - submitPhoto exige documentos antes se requestDocuments=true', async () => {
    const { representative } = await createPartnerPrepCourse();

    const inscriptionDto = CreateInscriptionCourseDTOInputFaker();
    inscriptionDto.requestDocuments = true;
    const inscription = await inscriptionCourseService.create(
      inscriptionDto,
      representative.id,
    );

    const { student, token } = await createCalledStudent(inscription.id);

    const fakePhotoBuffer = Buffer.from('imagem fake');

    await request(app.getHttpServer())
      .patch('/student-course/declaration-photo')
      .set({ Authorization: `Bearer ${token}` })
      .field('studentId', student.id)
      .attach('photo', fakePhotoBuffer, 'photo.jpg')
      .expect(400)
      .expect((res) => {
        expect(res.body.message).toBe(
          'É necessário enviar os documentos antes da foto',
        );
      });
  }, 30000);

  it('declaração por etapa - submitSurvey', async () => {
    const { representative } = await createPartnerPrepCourse();

    const inscription = await inscriptionCourseService.create(
      CreateInscriptionCourseDTOInputFaker(),
      representative.id,
    );

    const { student, token } = await createCalledStudent(inscription.id);
    student.photoDone = true;
    await studentCourseRepository.update(student);

    await request(app.getHttpServer())
      .patch('/student-course/declaration-survey')
      .set({ Authorization: `Bearer ${token}` })
      .send({
        studentId: student.id,
        areaInterest: ['Matematica', 'Fisica'],
        selectedCourses: ['Engenharia', 'Medicina'],
      })
      .expect(200);

    const updated = await studentCourseService.findOneBy({ id: student.id });
    expect(updated.surveyDone).toBe(true);
    expect(JSON.parse(updated.areaInterest)).toEqual(['Matematica', 'Fisica']);
  }, 30000);

  it('declaração por etapa - submitSurvey exige foto antes', async () => {
    const { representative } = await createPartnerPrepCourse();

    const inscription = await inscriptionCourseService.create(
      CreateInscriptionCourseDTOInputFaker(),
      representative.id,
    );

    const { student, token } = await createCalledStudent(inscription.id);

    await request(app.getHttpServer())
      .patch('/student-course/declaration-survey')
      .set({ Authorization: `Bearer ${token}` })
      .send({
        studentId: student.id,
        areaInterest: ['Matematica'],
        selectedCourses: ['Engenharia'],
      })
      .expect(400)
      .expect((res) => {
        expect(res.body.message).toBe(
          'É necessário enviar a foto antes da pesquisa',
        );
      });
  }, 30000);

  describe('⚠️ declaração de interesse: só o DONO da inscrição', () => {
    /*
      As cinco rotas tiram o `studentId` do corpo e exigiam só login: qualquer
      usuário logado com o id de uma inscrição convocada agia por ela —
      inclusive confirmando a declaração no lugar dela. B quer agir na
      inscrição de A: 404 (não 403, para não confirmar que ela existe) e nada
      muda no registro de A.
    */
    async function doisConvocados() {
      const { representative } = await createPartnerPrepCourse();
      const inscricao = await inscriptionCourseService.create(
        CreateInscriptionCourseDTOInputFaker(),
        representative.id,
      );
      const a = await createCalledStudent(inscricao.id);
      const b = await createCalledStudent(inscricao.id);
      return { a, tokenDeB: b.token };
    }

    async function semMudanca(studentId: string) {
      const depois = await studentCourseService.findOneBy({ id: studentId });
      expect(depois.applicationStatus).toBe(
        StatusApplication.CalledForEnrollment,
      );
      expect(depois.photoDone).toBe(false);
      expect(depois.surveyDone).toBe(false);
      expect(depois.documentsDone).toBe(false);
    }

    it('foto', async () => {
      const { a, tokenDeB } = await doisConvocados();
      await request(app.getHttpServer())
        .patch('/student-course/declaration-photo')
        .set({ Authorization: `Bearer ${tokenDeB}` })
        .field('studentId', a.student.id)
        .attach('photo', Buffer.from('imagem fake'), 'photo.jpg')
        .expect(404);
      await semMudanca(a.student.id);
    }, 30000);

    it('pesquisa', async () => {
      const { a, tokenDeB } = await doisConvocados();
      await request(app.getHttpServer())
        .patch('/student-course/declaration-survey')
        .set({ Authorization: `Bearer ${tokenDeB}` })
        .send({
          studentId: a.student.id,
          areaInterest: ['Exatas'],
          selectedCourses: ['Engenharia'],
        })
        .expect(404);
      await semMudanca(a.student.id);
    }, 30000);

    it('documentos', async () => {
      const { a, tokenDeB } = await doisConvocados();
      await request(app.getHttpServer())
        .patch('/student-course/declaration-documents')
        .set({ Authorization: `Bearer ${tokenDeB}` })
        .field('studentId', a.student.id)
        .attach('files', Buffer.from('pdf fake'), 'doc.pdf')
        .expect(404);
      await semMudanca(a.student.id);
    }, 30000);

    it('⚠️ confirmar a declaração — o pior caso: muda o status de outra pessoa', async () => {
      const { a, tokenDeB } = await doisConvocados();
      // As etapas de A prontas: sem a correção, a confirmação passaria.
      a.student.photoDone = true;
      a.student.surveyDone = true;
      await studentCourseRepository.update(a.student);

      await request(app.getHttpServer())
        .patch('/student-course/declaration-confirm')
        .set({ Authorization: `Bearer ${tokenDeB}` })
        .send({ studentId: a.student.id })
        .expect(404);

      const depois = await studentCourseService.findOneBy({ id: a.student.id });
      expect(depois.applicationStatus).toBe(
        StatusApplication.CalledForEnrollment,
      );
    }, 30000);

    it('declaração numa chamada só (fluxo antigo)', async () => {
      const { a, tokenDeB } = await doisConvocados();
      await request(app.getHttpServer())
        .patch('/student-course/declared-interest')
        .set({ Authorization: `Bearer ${tokenDeB}` })
        .field('studentId', a.student.id)
        .field('areaInterest', 'Exatas')
        .field('selectedCourses', 'Engenharia')
        .attach('photo', Buffer.from('imagem fake'), 'photo.jpg')
        .expect(404);
      await semMudanca(a.student.id);
    }, 30000);
  });

  it('declaração por etapa - confirmDeclaration completa', async () => {
    const { representative } = await createPartnerPrepCourse();

    const inscription = await inscriptionCourseService.create(
      CreateInscriptionCourseDTOInputFaker(),
      representative.id,
    );

    const { student, token } = await createCalledStudent(inscription.id);
    student.photoDone = true;
    student.surveyDone = true;
    await studentCourseRepository.update(student);

    await request(app.getHttpServer())
      .patch('/student-course/declaration-confirm')
      .set({ Authorization: `Bearer ${token}` })
      .send({ studentId: student.id })
      .expect(200);

    const updated = await studentCourseService.findOneBy({ id: student.id });
    expect(updated.applicationStatus).toBe(StatusApplication.DeclaredInterest);
  }, 30000);

  it('declaração por etapa - confirmDeclaration falha sem etapas completas', async () => {
    const { representative } = await createPartnerPrepCourse();

    const inscription = await inscriptionCourseService.create(
      CreateInscriptionCourseDTOInputFaker(),
      representative.id,
    );

    const { student, token } = await createCalledStudent(inscription.id);

    await request(app.getHttpServer())
      .patch('/student-course/declaration-confirm')
      .set({ Authorization: `Bearer ${token}` })
      .send({ studentId: student.id })
      .expect(400)
      .expect((res) => {
        expect(res.body.message).toBe(
          'É necessário completar todas as etapas antes de confirmar',
        );
      });
  }, 30000);

  it('declaração por etapa - confirmDeclaration falha sem documentos quando exigidos', async () => {
    const { representative } = await createPartnerPrepCourse();

    const inscriptionDto = CreateInscriptionCourseDTOInputFaker();
    inscriptionDto.requestDocuments = true;
    const inscription = await inscriptionCourseService.create(
      inscriptionDto,
      representative.id,
    );

    const { student, token } = await createCalledStudent(inscription.id);
    student.photoDone = true;
    student.surveyDone = true;
    await studentCourseRepository.update(student);

    await request(app.getHttpServer())
      .patch('/student-course/declaration-confirm')
      .set({ Authorization: `Bearer ${token}` })
      .send({ studentId: student.id })
      .expect(400)
      .expect((res) => {
        expect(res.body.message).toBe(
          'É necessário enviar os documentos antes de confirmar',
        );
      });
  }, 30000);

  it('declaração por etapa - verifyDeclaredInterest retorna campos de progresso', async () => {
    const { representative } = await createPartnerPrepCourse();

    const inscription = await inscriptionCourseService.create(
      CreateInscriptionCourseDTOInputFaker(),
      representative.id,
    );

    const { student, token } = await createCalledStudent(inscription.id);
    student.documentsDone = true;
    student.photoDone = true;
    await studentCourseRepository.update(student);

    await request(app.getHttpServer())
      .get(`/student-course/declared-interest/${inscription.id}`)
      .set({ Authorization: `Bearer ${token}` })
      .expect(200)
      .expect((res) => {
        expect(res.body).toHaveProperty('documentsDone', true);
        expect(res.body).toHaveProperty('photoDone', true);
        expect(res.body).toHaveProperty('surveyDone', false);
      });
  }, 30000);

  it('declaração por etapa - fluxo completo sem documentos', async () => {
    const { representative } = await createPartnerPrepCourse();

    const inscription = await inscriptionCourseService.create(
      CreateInscriptionCourseDTOInputFaker(),
      representative.id,
    );

    const { student, token } = await createCalledStudent(inscription.id);

    // Etapa 1: foto
    const fakePhotoBuffer = Buffer.from('imagem fake');
    await request(app.getHttpServer())
      .patch('/student-course/declaration-photo')
      .set({ Authorization: `Bearer ${token}` })
      .field('studentId', student.id)
      .attach('photo', fakePhotoBuffer, 'photo.jpg')
      .expect(200);

    // Etapa 2: pesquisa
    await request(app.getHttpServer())
      .patch('/student-course/declaration-survey')
      .set({ Authorization: `Bearer ${token}` })
      .send({
        studentId: student.id,
        areaInterest: ['Historia'],
        selectedCourses: ['Direito'],
      })
      .expect(200);

    // Etapa 3: confirmação
    await request(app.getHttpServer())
      .patch('/student-course/declaration-confirm')
      .set({ Authorization: `Bearer ${token}` })
      .send({ studentId: student.id })
      .expect(200);

    const updated = await studentCourseService.findOneBy({ id: student.id });
    expect(updated.applicationStatus).toBe(StatusApplication.DeclaredInterest);
    expect(updated.photoDone).toBe(true);
    expect(updated.surveyDone).toBe(true);
  }, 60000);

  it('declaração por etapa - fluxo completo com documentos', async () => {
    const { representative } = await createPartnerPrepCourse();

    const inscriptionDto = CreateInscriptionCourseDTOInputFaker();
    inscriptionDto.requestDocuments = true;
    const inscription = await inscriptionCourseService.create(
      inscriptionDto,
      representative.id,
    );

    const { student, token } = await createCalledStudent(inscription.id);

    // Etapa 1: documentos
    const fakeFileBuffer = Buffer.from('conteúdo fake de um arquivo pdf');
    await request(app.getHttpServer())
      .patch('/student-course/declaration-documents')
      .set({ Authorization: `Bearer ${token}` })
      .field('studentId', student.id)
      .attach('files', fakeFileBuffer, 'doc.pdf')
      .expect(200);

    // Etapa 2: foto
    const fakePhotoBuffer = Buffer.from('imagem fake');
    await request(app.getHttpServer())
      .patch('/student-course/declaration-photo')
      .set({ Authorization: `Bearer ${token}` })
      .field('studentId', student.id)
      .attach('photo', fakePhotoBuffer, 'photo.jpg')
      .expect(200);

    // Etapa 3: pesquisa
    await request(app.getHttpServer())
      .patch('/student-course/declaration-survey')
      .set({ Authorization: `Bearer ${token}` })
      .send({
        studentId: student.id,
        areaInterest: ['Matematica', 'Fisica'],
        selectedCourses: ['Engenharia'],
      })
      .expect(200);

    // Etapa 4: confirmação
    await request(app.getHttpServer())
      .patch('/student-course/declaration-confirm')
      .set({ Authorization: `Bearer ${token}` })
      .send({ studentId: student.id })
      .expect(200);

    const updated = await studentCourseService.findOneBy({ id: student.id });
    expect(updated.applicationStatus).toBe(StatusApplication.DeclaredInterest);
    expect(updated.documentsDone).toBe(true);
    expect(updated.photoDone).toBe(true);
    expect(updated.surveyDone).toBe(true);
  }, 60000);

  it('deve listar todos os estudantes do cursinho sem inscriptionId', async () => {
    const { representative } = await createPartnerPrepCourse();
    const token = await jwtService.signAsync({
      user: { id: representative.id },
    });

    const inscriptionA = await inscriptionCourseService.create(
      CreateInscriptionCourseDTOInputFaker(),
      representative.id,
    );
    const inscriptionB = await inscriptionCourseService.create(
      CreateInscriptionCourseDTOInputFaker(),
      representative.id,
    );

    for (const inscription of [inscriptionA, inscriptionB]) {
      const { id } = await createStudent(inscription.id);
      const student = await studentCourseService.findOneBy({ id });
      student.applicationStatus = StatusApplication.DeclaredInterest;
      await studentCourseRepository.update(student);
      await confirmEnrollmentWithClass(student.id, representative.id);
    }

    const response = await request(app.getHttpServer())
      .get('/student-course/enrolled')
      .set({ Authorization: `Bearer ${token}` })
      .expect(200);

    expect(response.body.students.totalItems).toBe(2);
    expect(response.body.students.data.length).toBe(2);
  }, 100000);

  it('deve filtrar estudantes por status de matrícula', async () => {
    const { representative } = await createPartnerPrepCourse();
    const token = await jwtService.signAsync({
      user: { id: representative.id },
    });

    const inscription = await inscriptionCourseService.create(
      CreateInscriptionCourseDTOInputFaker(),
      representative.id,
    );

    const ids: string[] = [];
    for (let i = 0; i < 3; i++) {
      const { id } = await createStudent(inscription.id);
      const student = await studentCourseService.findOneBy({ id });
      student.applicationStatus = StatusApplication.DeclaredInterest;
      await studentCourseRepository.update(student);
      await confirmEnrollmentWithClass(student.id, representative.id);
      ids.push(student.id);
    }

    const cancelled = await studentCourseService.findOneBy({ id: ids[0] });
    cancelled.applicationStatus = StatusApplication.EnrollmentCancelled;
    await studentCourseRepository.update(cancelled);

    const closed = await studentCourseService.findOneBy({ id: ids[1] });
    closed.applicationStatus = StatusApplication.EnrollmentClosed;
    await studentCourseRepository.update(closed);

    const todos = await request(app.getHttpServer())
      .get('/student-course/enrolled')
      .set({ Authorization: `Bearer ${token}` })
      .expect(200);
    expect(todos.body.students.totalItems).toBe(3);
    expect(todos.body.students.data.length).toBe(3);

    const matriculados = await request(app.getHttpServer())
      .get(
        `/student-course/enrolled?applicationStatus=${encodeURIComponent(
          StatusApplication.Enrolled,
        )}`,
      )
      .set({ Authorization: `Bearer ${token}` })
      .expect(200);
    expect(matriculados.body.students.totalItems).toBe(1);
    expect(matriculados.body.students.data.length).toBe(1);

    const canceladas = await request(app.getHttpServer())
      .get(
        `/student-course/enrolled?applicationStatus=${encodeURIComponent(
          StatusApplication.EnrollmentCancelled,
        )}`,
      )
      .set({ Authorization: `Bearer ${token}` })
      .expect(200);
    expect(canceladas.body.students.totalItems).toBe(1);
    expect(canceladas.body.students.data.length).toBe(1);

    const encerradas = await request(app.getHttpServer())
      .get(
        `/student-course/enrolled?applicationStatus=${encodeURIComponent(
          StatusApplication.EnrollmentClosed,
        )}`,
      )
      .set({ Authorization: `Bearer ${token}` })
      .expect(200);
    expect(encerradas.body.students.totalItems).toBe(1);
    expect(encerradas.body.students.data.length).toBe(1);
  }, 100000);

  it('deve rejeitar status de matrícula inválido', async () => {
    const { representative } = await createPartnerPrepCourse();
    const token = await jwtService.signAsync({
      user: { id: representative.id },
    });

    await request(app.getHttpServer())
      .get('/student-course/enrolled?applicationStatus=Inexistente')
      .set({ Authorization: `Bearer ${token}` })
      .expect(400);
  }, 100000);

  it('deve filtrar estudantes por ano letivo da turma', async () => {
    const { representative } = await createPartnerPrepCourse();
    const token = await jwtService.signAsync({
      user: { id: representative.id },
    });

    const inscription = await inscriptionCourseService.create(
      CreateInscriptionCourseDTOInputFaker(),
      representative.id,
    );

    const { id: studentId } = await createStudent(inscription.id);
    const student = await studentCourseService.findOneBy({ id: studentId });
    student.applicationStatus = StatusApplication.DeclaredInterest;
    await studentCourseRepository.update(student);
    await confirmEnrollmentWithClass(student.id, representative.id);

    const enrolled = await studentCourseService.findOneBy({ id: studentId });
    const year = enrolled.class.coursePeriod.year;

    const doAno = await request(app.getHttpServer())
      .get(`/student-course/enrolled?year=${year}`)
      .set({ Authorization: `Bearer ${token}` })
      .expect(200);
    expect(doAno.body.students.totalItems).toBe(1);

    const outroAno = await request(app.getHttpServer())
      .get(`/student-course/enrolled?year=${year + 50}`)
      .set({ Authorization: `Bearer ${token}` })
      .expect(200);
    expect(outroAno.body.students.totalItems).toBe(0);
    expect(outroAno.body.students.data.length).toBe(0);
  }, 100000);

  it('deve retornar o processo seletivo do estudante e o id do cursinho', async () => {
    const { representative, partnerPrepCourse } =
      await createPartnerPrepCourse();
    const token = await jwtService.signAsync({
      user: { id: representative.id },
    });

    const dtoInscription = CreateInscriptionCourseDTOInputFaker();
    const inscription = await inscriptionCourseService.create(
      dtoInscription,
      representative.id,
    );

    const { id: studentId } = await createStudent(inscription.id);
    const student = await studentCourseService.findOneBy({ id: studentId });
    student.applicationStatus = StatusApplication.DeclaredInterest;
    await studentCourseRepository.update(student);
    await confirmEnrollmentWithClass(student.id, representative.id);

    const response = await request(app.getHttpServer())
      .get('/student-course/enrolled')
      .set({ Authorization: `Bearer ${token}` })
      .expect(200);

    const row = response.body.students.data[0];
    expect(row.inscriptionCourse).toBeDefined();
    expect(row.inscriptionCourse.id).toBe(inscription.id);
    expect(row.inscriptionCourse.name).toBe(dtoInscription.name);
    expect(response.body.partnerId).toBe(partnerPrepCourse.id);
  }, 100000);

  it('não deve listar estudantes com deletedAt preenchido', async () => {
    const { representative } = await createPartnerPrepCourse();
    const token = await jwtService.signAsync({
      user: { id: representative.id },
    });

    const inscription = await inscriptionCourseService.create(
      CreateInscriptionCourseDTOInputFaker(),
      representative.id,
    );

    const ids: string[] = [];
    for (let i = 0; i < 2; i++) {
      const { id } = await createStudent(inscription.id);
      const student = await studentCourseService.findOneBy({ id });
      student.applicationStatus = StatusApplication.DeclaredInterest;
      await studentCourseRepository.update(student);
      await confirmEnrollmentWithClass(student.id, representative.id);
      ids.push(student.id);
    }

    const deleted = await studentCourseService.findOneBy({ id: ids[0] });
    deleted.deletedAt = new Date();
    await studentCourseRepository.update(deleted);

    const response = await request(app.getHttpServer())
      .get('/student-course/enrolled')
      .set({ Authorization: `Bearer ${token}` })
      .expect(200);

    expect(response.body.students.totalItems).toBe(1);
    expect(response.body.students.data.length).toBe(1);
    expect(response.body.students.data[0].id).toBe(ids[1]);
  }, 100000);

  it('deve retornar os anos letivos distintos do cursinho em ordem decrescente', async () => {
    const { representative } = await createPartnerPrepCourse();
    const token = await jwtService.signAsync({
      user: { id: representative.id },
    });

    const anos = [2024, 2026, 2024, 2025];
    for (const ano of anos) {
      const dto = CreateCoursePeriodDtoInputFaker();
      dto.name = `Período ${ano}`;
      dto.startDate = new Date(`${ano}-02-01`);
      dto.endDate = new Date(`${ano}-11-30`);
      await coursePeriodService.create(dto, representative.id);
    }

    const response = await request(app.getHttpServer())
      .get('/course-period/years')
      .set({ Authorization: `Bearer ${token}` })
      .expect(200);

    expect(response.body).toEqual([2026, 2025, 2024]);
  }, 100000);
  it('deve listar matriculados e discrimina por processo seletivo', async () => {
    const { representative } = await createPartnerPrepCourse();
    const token = await jwtService.signAsync({
      user: { id: representative.id },
    });

    const inscriptionA = await inscriptionCourseService.create(
      CreateInscriptionCourseDTOInputFaker(),
      representative.id,
    );
    const inscriptionB = await inscriptionCourseService.create(
      CreateInscriptionCourseDTOInputFaker(),
      representative.id,
    );

    const idsPorInscricao: Record<string, string> = {};
    for (const inscription of [inscriptionA, inscriptionB]) {
      const { id } = await createStudent(inscription.id);
      const student = await studentCourseService.findOneBy({ id });
      student.applicationStatus = StatusApplication.DeclaredInterest;
      await studentCourseRepository.update(student);
      await confirmEnrollmentWithClass(student.id, representative.id);
      idsPorInscricao[inscription.id] = student.id;
    }

    const todos = await request(app.getHttpServer())
      .get('/student-course/enrolled')
      .set({ Authorization: `Bearer ${token}` })
      .expect(200);
    expect(todos.body.students.totalItems).toBe(2);
    expect(todos.body.students.data.length).toBe(2);

    const somenteA = await request(app.getHttpServer())
      .get(`/student-course/enrolled?inscriptionId=${inscriptionA.id}`)
      .set({ Authorization: `Bearer ${token}` })
      .expect(200);
    expect(somenteA.body.students.totalItems).toBe(1);
    expect(somenteA.body.students.data.length).toBe(1);
    expect(somenteA.body.students.data[0].id).toBe(
      idsPorInscricao[inscriptionA.id],
    );
    expect(somenteA.body.students.data[0].inscriptionCourse.id).toBe(
      inscriptionA.id,
    );

    const somenteB = await request(app.getHttpServer())
      .get(`/student-course/enrolled?inscriptionId=${inscriptionB.id}`)
      .set({ Authorization: `Bearer ${token}` })
      .expect(200);
    expect(somenteB.body.students.totalItems).toBe(1);
    expect(somenteB.body.students.data.length).toBe(1);
    expect(somenteB.body.students.data[0].id).toBe(
      idsPorInscricao[inscriptionB.id],
    );
    expect(somenteB.body.students.data[0].inscriptionCourse.id).toBe(
      inscriptionB.id,
    );
  }, 100000);

  it('deve retornar 404 para processo seletivo inexistente', async () => {
    const { representative } = await createPartnerPrepCourse();
    const token = await jwtService.signAsync({
      user: { id: representative.id },
    });

    await request(app.getHttpServer())
      .get(
        '/student-course/enrolled?inscriptionId=00000000-0000-0000-0000-000000000000',
      )
      .set({ Authorization: `Bearer ${token}` })
      .expect(404)
      .expect((res) => {
        expect(res.body.message).toBe('Processo Seletivo não encontrado');
      });
  }, 100000);

  it('deve aplicar os filtros combinados de processo seletivo, ano letivo e status', async () => {
    const { representative } = await createPartnerPrepCourse();
    const token = await jwtService.signAsync({
      user: { id: representative.id },
    });

    const inscription = await inscriptionCourseService.create(
      CreateInscriptionCourseDTOInputFaker(),
      representative.id,
    );

    const ids: string[] = [];
    for (let i = 0; i < 3; i++) {
      const { id } = await createStudent(inscription.id);
      const student = await studentCourseService.findOneBy({ id });
      student.applicationStatus = StatusApplication.DeclaredInterest;
      await studentCourseRepository.update(student);
      await confirmEnrollmentWithClass(student.id, representative.id);
      ids.push(student.id);
    }

    const cancelled = await studentCourseService.findOneBy({ id: ids[0] });
    cancelled.applicationStatus = StatusApplication.EnrollmentCancelled;
    await studentCourseRepository.update(cancelled);

    const closed = await studentCourseService.findOneBy({ id: ids[1] });
    closed.applicationStatus = StatusApplication.EnrollmentClosed;
    await studentCourseRepository.update(closed);

    // ids[2] segue como Matriculado
    const matriculado = await studentCourseService.findOneBy({ id: ids[2] });
    expect(matriculado.applicationStatus).toBe(StatusApplication.Enrolled);
    const year = matriculado.class.coursePeriod.year;

    const combinado = await request(app.getHttpServer())
      .get(
        `/student-course/enrolled?inscriptionId=${inscription.id}&year=${year}` +
          `&applicationStatus=${encodeURIComponent(StatusApplication.Enrolled)}`,
      )
      .set({ Authorization: `Bearer ${token}` })
      .expect(200);
    expect(combinado.body.students.totalItems).toBe(1);
    expect(combinado.body.students.data.length).toBe(1);
    expect(combinado.body.students.data[0].id).toBe(ids[2]);
    expect(combinado.body.students.data[0].inscriptionCourse.id).toBe(
      inscription.id,
    );

    const anoErrado = await request(app.getHttpServer())
      .get(
        `/student-course/enrolled?inscriptionId=${inscription.id}&year=${year + 50}` +
          `&applicationStatus=${encodeURIComponent(StatusApplication.Enrolled)}`,
      )
      .set({ Authorization: `Bearer ${token}` })
      .expect(200);
    expect(anoErrado.body.students.totalItems).toBe(0);
    expect(anoErrado.body.students.data.length).toBe(0);
  }, 100000);

  it('não deve listar estudante sem turma quando um ano letivo é selecionado', async () => {
    const { representative } = await createPartnerPrepCourse();
    const token = await jwtService.signAsync({
      user: { id: representative.id },
    });

    const inscription = await inscriptionCourseService.create(
      CreateInscriptionCourseDTOInputFaker(),
      representative.id,
    );

    // Mesma turma para os dois primeiros, garantindo o mesmo ano letivo
    const classEntity = await createClass(representative.id);

    const comTurma: string[] = [];
    for (let i = 0; i < 2; i++) {
      const { id } = await createStudent(inscription.id);
      const student = await studentCourseService.findOneBy({ id });
      student.applicationStatus = StatusApplication.DeclaredInterest;
      await studentCourseRepository.update(student);
      await studentCourseService.confirmEnrolled(student.id, classEntity.id);
      comTurma.push(student.id);
    }

    // Terceiro estudante fica com cod_enrolled preenchido, porém sem turma
    const { id: semTurmaId } = await createStudent(inscription.id);
    const semTurma = await studentCourseService.findOneBy({ id: semTurmaId });
    semTurma.applicationStatus = StatusApplication.DeclaredInterest;
    await studentCourseRepository.update(semTurma);
    await studentCourseService.confirmEnrolled(semTurma.id, classEntity.id);

    const paraDesvincular = await studentCourseService.findOneBy({
      id: semTurmaId,
    });
    paraDesvincular.class = null;
    await studentCourseRepository.update(paraDesvincular);

    const desvinculado = await studentCourseService.findOneBy({
      id: semTurmaId,
    });
    expect(desvinculado.class).toBeNull();
    expect(desvinculado.cod_enrolled).not.toBeNull();

    const comTurmaCarregado = await studentCourseService.findOneBy({
      id: comTurma[0],
    });
    const year = comTurmaCarregado.class.coursePeriod.year;

    const semFiltro = await request(app.getHttpServer())
      .get('/student-course/enrolled')
      .set({ Authorization: `Bearer ${token}` })
      .expect(200);
    expect(semFiltro.body.students.totalItems).toBe(3);
    expect(semFiltro.body.students.data.length).toBe(3);
    expect(
      semFiltro.body.students.data.map((student) => student.id).sort(),
    ).toEqual([...comTurma, semTurmaId].sort());

    const comAno = await request(app.getHttpServer())
      .get(`/student-course/enrolled?year=${year}`)
      .set({ Authorization: `Bearer ${token}` })
      .expect(200);
    expect(comAno.body.students.totalItems).toBe(2);
    expect(comAno.body.students.data.length).toBe(2);
    expect(
      comAno.body.students.data.map((student) => student.id).sort(),
    ).toEqual([...comTurma].sort());
  }, 100000);
  async function baixarExportacao(token: string, query = '') {
    const response = await request(app.getHttpServer())
      .get(`/student-course/enrolled/export${query}`)
      .set({ Authorization: `Bearer ${token}` })
      .buffer()
      .parse((res, callback) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
        res.on('end', () => callback(null, Buffer.concat(chunks)));
      })
      .expect(200);

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(response.body);
    const sheet = workbook.worksheets[0];

    const linhas: string[][] = [];
    sheet.eachRow((row) => linhas.push(row.values as string[]));
    return { header: linhas[0], rows: linhas.slice(1) };
  }

  async function matricularEstudantes(
    representativeId: string,
    inscriptionId: string,
    quantidade: number,
  ) {
    const ids: string[] = [];
    for (let i = 0; i < quantidade; i++) {
      const { id } = await createStudent(inscriptionId);
      const student = await studentCourseService.findOneBy({ id });
      student.applicationStatus = StatusApplication.DeclaredInterest;
      await studentCourseRepository.update(student);
      await confirmEnrollmentWithClass(student.id, representativeId);
      ids.push(student.id);
    }
    return ids;
  }

  it('export deve trazer todos os estudantes filtrados, e nao so a primeira pagina', async () => {
    const { representative, inscription } = await createPartnerPrepCourse();
    const token = await jwtService.signAsync({
      user: { id: representative.id },
    });

    await matricularEstudantes(representative.id, inscription.id, 3);

    // limit=1 na listagem para deixar explicito que a exportacao ignora a
    // paginacao da tela
    const listagem = await request(app.getHttpServer())
      .get('/student-course/enrolled?page=1&limit=1')
      .set({ Authorization: `Bearer ${token}` })
      .expect(200);
    expect(listagem.body.students.data).toHaveLength(1);
    expect(listagem.body.students.totalItems).toBe(3);

    const { header, rows } = await baixarExportacao(token);
    expect(header[1]).toBe('Nº de matrícula');
    expect(rows).toHaveLength(3);
  }, 100000);

  it('export deve respeitar a mascara de email, telefone e cpf do papel', async () => {
    const { representative, inscription } = await createPartnerPrepCourse();
    await matricularEstudantes(representative.id, inscription.id, 1);

    // o representante do fixture usa o papel admin, que ve tudo em claro
    const tokenAdmin = await jwtService.signAsync({
      user: { id: representative.id },
    });
    // localiza pelo cabecalho, e nao por indice fixo: a ordem das colunas
    // passou a vir do agrupamento do catalogo e pode mudar
    const valor = (
      resultado: { header: string[]; rows: string[][] },
      rotulo: string,
    ) => resultado.rows[0][resultado.header.indexOf(rotulo)];

    const comAdmin = await baixarExportacao(tokenAdmin);
    expect(valor(comAdmin, 'Email')).not.toContain('*');
    expect(valor(comAdmin, 'CPF')).not.toContain('*');

    // Papel com gerenciarEstudantes (o minimo para exportar) mas sem
    // gerenciarProcessoSeletivo: ve contato em claro e documento mascarado.
    const papelRestrito = new CreateRoleDtoInput();
    papelRestrito.name = `export_gerenciar_${Date.now()}`;
    papelRestrito.gerenciarEstudantes = true;
    const role = await roleService.create(papelRestrito);
    await atualizarComPerfil(userRepository, representative, role);

    const tokenRestrito = await jwtService.signAsync({
      user: { id: representative.id },
    });
    const comRestrito = await baixarExportacao(tokenRestrito);

    // o vazamento aqui seria em arquivo, que circula mais facil que uma tela
    expect(valor(comRestrito, 'CPF')).toContain('*');
    expect(valor(comRestrito, 'Email')).not.toContain('*');
  }, 100000);

  it('export nao deve trazer estudante de outro cursinho', async () => {
    const cursinhoA = await createPartnerPrepCourse();
    const cursinhoB = await createPartnerPrepCourse();

    await matricularEstudantes(
      cursinhoA.representative.id,
      cursinhoA.inscription.id,
      2,
    );
    await matricularEstudantes(
      cursinhoB.representative.id,
      cursinhoB.inscription.id,
      3,
    );

    const token = await jwtService.signAsync({
      user: { id: cursinhoA.representative.id },
    });
    const { rows } = await baixarExportacao(token);
    expect(rows).toHaveLength(2);
  }, 100000);
  function resetar(token: string, studentId: string) {
    return request(app.getHttpServer())
      .patch('/student-course/reset-student')
      .send({ studentId })
      .set({ Authorization: `Bearer ${token}` });
  }

  it('reset-student deve bloquear quem ja tem codigo de matricula', async () => {
    const { representative, inscription } = await createPartnerPrepCourse();
    const token = await jwtService.signAsync({
      user: { id: representative.id },
    });
    const [studentId] = await matricularEstudantes(
      representative.id,
      inscription.id,
      1,
    );

    // matriculado: ja era bloqueado antes
    await resetar(token, studentId).expect(400);

    // cancelada e encerrada passavam pelo guard antigo e produziam um
    // registro com codigo de matricula e status de candidato
    await studentCourseService.cancelEnrolled(studentId, 'Rotina');
    await resetar(token, studentId).expect(400);

    const cancelado = await studentCourseService.findOneBy({ id: studentId });
    cancelado.applicationStatus = StatusApplication.EnrollmentClosed;
    await studentCourseRepository.update(cancelado);
    await resetar(token, studentId).expect(400);

    const final = await studentCourseService.findOneBy({ id: studentId });
    expect(final.applicationStatus).toBe(StatusApplication.EnrollmentClosed);
    expect(final.cod_enrolled).toBeTruthy();
  }, 100000);

  it('reset-student deve continuar liberado para candidato sem codigo de matricula', async () => {
    const { representative, inscription } = await createPartnerPrepCourse();
    const token = await jwtService.signAsync({
      user: { id: representative.id },
    });

    const { id } = await createStudent(inscription.id);
    const student = await studentCourseService.findOneBy({ id });
    student.applicationStatus = StatusApplication.DeclaredInterest;
    await studentCourseRepository.update(student);

    await resetar(token, id).expect(200);

    const resetado = await studentCourseService.findOneBy({ id });
    expect(resetado.applicationStatus).toBe(StatusApplication.UnderReview);
    expect(resetado.cod_enrolled).toBeFalsy();
  }, 100000);
  function ordenar(token: string, field: string, order = 'ASC') {
    return request(app.getHttpServer())
      .get(`/student-course/enrolled?sort[field]=${field}&sort[order]=${order}`)
      .set({ Authorization: `Bearer ${token}` });
  }

  it('sort[field] desconhecido deve responder 400, e nao 500', async () => {
    const { representative, inscription } = await createPartnerPrepCourse();
    const token = await jwtService.signAsync({
      user: { id: representative.id },
    });
    await matricularEstudantes(representative.id, inscription.id, 1);

    // antes: 500, porque o campo entrava cru no orderBy
    await ordenar(token, 'campo_inexistente').expect(400);
    await ordenar(token, 'actions').expect(400);
  }, 100000);

  it('todas as colunas ordenaveis do grid devem responder 200', async () => {
    const { representative, inscription } = await createPartnerPrepCourse();
    const token = await jwtService.signAsync({
      user: { id: representative.id },
    });
    await matricularEstudantes(representative.id, inscription.id, 2);

    // schoolYear, name, birthday e age davam 500 antes
    const campos = [
      'cod_enrolled',
      'class',
      'schoolYear',
      'inscriptionCourse',
      'email',
      'whatsapp',
      'cpf',
      'name',
      'applicationStatus',
      'birthday',
      'age',
    ];
    for (const campo of campos) {
      const res = await ordenar(token, campo);
      expect([campo, res.status]).toEqual([campo, 200]);
    }
  }, 100000);

  it('ordenar por turma deve usar o nome, e nao a chave estrangeira', async () => {
    const { representative, inscription } = await createPartnerPrepCourse();
    const token = await jwtService.signAsync({
      user: { id: representative.id },
    });

    // duas turmas com nomes em ordem inversa a de criacao, para que ordenar
    // pelo uuid da FK nao produza o mesmo resultado que ordenar pelo nome
    const turmaZ = await createClass(representative.id, 'Z-turma');
    const turmaA = await createClass(representative.id, 'A-turma');

    for (const turma of [turmaZ, turmaA]) {
      const { id } = await createStudent(inscription.id);
      const student = await studentCourseService.findOneBy({ id });
      student.applicationStatus = StatusApplication.DeclaredInterest;
      await studentCourseRepository.update(student);
      await studentCourseService.confirmEnrolled(student.id, turma.id);
    }

    const res = await ordenar(token, 'class', 'ASC').expect(200);
    const nomes = res.body.students.data.map(
      (e: { class: { name: string } }) => e.class.name,
    );
    expect(nomes).toEqual(['A-turma', 'Z-turma']);
  }, 100000);
  it('details deve exigir visualizarEstudantes', async () => {
    const { representative, inscription } = await createPartnerPrepCourse();
    const [studentId] = await matricularEstudantes(
      representative.id,
      inscription.id,
      1,
    );

    const papelSemNada = new CreateRoleDtoInput();
    papelSemNada.name = `details_sem_permissao_${Date.now()}`;
    await atualizarComPerfil(
      userRepository,
      representative,
      await roleService.create(papelSemNada),
    );

    const token = await jwtService.signAsync({
      user: { id: representative.id },
    });

    // antes: o endpoint tinha so JwtAuthGuard e qualquer autenticado passava
    await request(app.getHttpServer())
      .get(`/student-course/${studentId}/details`)
      .set({ Authorization: `Bearer ${token}` })
      .expect(403);
  }, 100000);

  it('details de estudante de outro cursinho deve responder 404', async () => {
    const cursinhoA = await createPartnerPrepCourse();
    const cursinhoB = await createPartnerPrepCourse();
    const [studentB] = await matricularEstudantes(
      cursinhoB.representative.id,
      cursinhoB.inscription.id,
      1,
    );

    const tokenA = await jwtService.signAsync({
      user: { id: cursinhoA.representative.id },
    });

    await request(app.getHttpServer())
      .get(`/student-course/${studentB}/details`)
      .set({ Authorization: `Bearer ${tokenA}` })
      .expect(404);
  }, 100000);

  describe('detalhes da própria inscrição (tickets/065-02)', () => {
    /*
      O card do estudante em /acompanhamento usava o `:id/details`, que desde a
      correção de segurança de setembro é só do gestor — o estudante levava 403.
      Rota própria: só o dono da inscrição lê, e mais ninguém.
    */
    const propria = (studentId: string, token?: string) => {
      const req = request(app.getHttpServer()).get(
        `/student-course/registration-monitoring/${studentId}`,
      );
      return token ? req.set({ Authorization: `Bearer ${token}` }) : req;
    };

    async function inscrever() {
      const { representative, inscription } = await createPartnerPrepCourse();
      const { id } = await createStudent(inscription.id);
      const student = await studentCourseService.findOneBy({ id });
      const token = await jwtService.signAsync({
        user: { id: student.userId },
      });
      return { id, token, representative, inscription };
    }

    it('o estudante lê a própria inscrição, com os dados dele em claro', async () => {
      const { id, token } = await inscrever();

      const res = await propria(id, token).expect(200);

      expect(res.body.id).toBe(id);
      expect(res.body.email).not.toContain('*');
      expect(res.body.cpf).not.toContain('*');
      expect(res.body.whatsapp).not.toContain('*');
      expect(res.body.nome).toBeTruthy();
      expect(res.body.cadastrado_em).toBeTruthy();
      expect(typeof res.body.socioeconomic).toBe('string');
    }, 100000);

    it('não devolve o que é só do gestor', async () => {
      const { id, token } = await inscrever();

      const res = await propria(id, token).expect(200);

      for (const campo of [
        'isento',
        'convocar',
        'data_convocacao',
        'data_limite_convocacao',
        'lista_de_espera',
        'logs',
        'documents',
        'photo',
      ]) {
        expect(res.body).not.toHaveProperty(campo);
      }
    }, 100000);

    it('⚠️ outro estudante com o id da inscrição alheia: 404', async () => {
      const { id } = await inscrever();
      const outro = await inscrever();

      await propria(id, outro.token).expect(404);
    }, 100000);

    it('⚠️ colaborador do próprio cursinho: 404 — a rota dele é o `details`', async () => {
      const { id, representative } = await inscrever();
      const tokenGestor = await jwtService.signAsync({
        user: { id: representative.id },
      });

      await propria(id, tokenGestor).expect(404);
      // o gestor continua lendo pela rota dele
      await request(app.getHttpServer())
        .get(`/student-course/${id}/details`)
        .set({ Authorization: `Bearer ${tokenGestor}` })
        .expect(200);
    }, 100000);

    it('inscrição que não existe: 404', async () => {
      const { token } = await inscrever();
      await propria('00000000-0000-0000-0000-000000000000', token).expect(404);
    }, 100000);

    it('sem login: 401', async () => {
      const { id } = await inscrever();
      await propria(id).expect(401);
    }, 100000);
  });

  describe('⚠️ isolamento entre cursinhos — leitura de dado pessoal (card 01, PR 1)', () => {
    /*
      A permissão é de colaborador de cursinho; sem escopo, ela valia em todos.
      O cursinho A tenta ler dado de estudante do B: 404, como no `details`.
    */
    it('GET student-course não existe mais — listava contatos do cursinho da QUERY', async () => {
      const cursinhoA = await createPartnerPrepCourse();
      const cursinhoB = await createPartnerPrepCourse();
      await matricularEstudantes(
        cursinhoB.representative.id,
        cursinhoB.inscription.id,
        1,
      );

      await request(app.getHttpServer())
        .get('/student-course')
        .query({
          partnerPrepCourse: cursinhoB.partnerPrepCourse.id,
          page: 1,
          limit: 10,
        })
        .set({ Authorization: `Bearer ${cursinhoA.token}` })
        .expect(404);
    }, 100000);

    async function documentoDoCursinhoB() {
      const cursinhoA = await createPartnerPrepCourse();
      const cursinhoB = await createPartnerPrepCourse();
      const [studentB] = await matricularEstudantes(
        cursinhoB.representative.id,
        cursinhoB.inscription.id,
        1,
      );
      const key = `doc-${Date.now()}-${Math.random()}`;
      const documento = new DocumentStudent();
      documento.name = 'rg.pdf';
      documento.key = key;
      documento.exprires = new Date(Date.now() + 1000 * 60 * 60 * 24);
      documento.studentCourse = studentB;
      await app.get(DocumentStudentRepository).create(documento);
      return { cursinhoA, cursinhoB, key };
    }

    it('documento de estudante de outro cursinho responde 404', async () => {
      const { cursinhoA, key } = await documentoDoCursinhoB();

      await request(app.getHttpServer())
        .get(`/student-course/document/${key}`)
        .set({ Authorization: `Bearer ${cursinhoA.token}` })
        .expect(404);
    }, 100000);

    it('o próprio cursinho continua baixando o documento', async () => {
      const { cursinhoB, key } = await documentoDoCursinhoB();

      await request(app.getHttpServer())
        .get(`/student-course/document/${key}`)
        .set({ Authorization: `Bearer ${cursinhoB.token}` })
        .expect(200);
    }, 100000);
  });

  describe('⚠️ isolamento entre cursinhos — processo seletivo (card 01, PR 2)', () => {
    /*
      Rotas de `gerenciarProcessoSeletivo` que recebiam o id do estudante,
      da turma ou do PS e agiam sem conferir o cursinho. O A tenta agir no B:
      404, e nada muda no registro do B.
    */
    async function doisCursinhos(status?: StatusApplication) {
      const cursinhoA = await createPartnerPrepCourse();
      const cursinhoB = await createPartnerPrepCourse();
      const { id } = await createStudent(cursinhoB.inscription.id);
      const estudanteB = await studentCourseService.findOneBy({ id });
      if (status) {
        estudanteB.applicationStatus = status;
        await studentCourseRepository.update(estudanteB);
      }
      return { cursinhoA, cursinhoB, estudanteB };
    }

    const releitura = (id: string) => studentCourseService.findOneBy({ id });

    it('reset-student', async () => {
      const { cursinhoA, estudanteB } = await doisCursinhos();
      estudanteB.selectEnrolled = true;
      await studentCourseRepository.update(estudanteB);

      await request(app.getHttpServer())
        .patch('/student-course/reset-student')
        .set({ Authorization: `Bearer ${cursinhoA.token}` })
        .send({ studentId: estudanteB.id })
        .expect(404);
      expect((await releitura(estudanteB.id)).selectEnrolled).toBe(true);
    }, 100000);

    it('reject-student', async () => {
      const { cursinhoA, estudanteB } = await doisCursinhos();

      await request(app.getHttpServer())
        .patch('/student-course/reject-student')
        .set({ Authorization: `Bearer ${cursinhoA.token}` })
        .send({ studentId: estudanteB.id, reason: 'x' })
        .expect(404);
      expect((await releitura(estudanteB.id)).applicationStatus).toBe(
        StatusApplication.UnderReview,
      );
    }, 100000);

    it('update-is-free', async () => {
      const { cursinhoA, estudanteB } = await doisCursinhos();
      const antes = estudanteB.isFree;

      await request(app.getHttpServer())
        .patch('/student-course/update-is-free')
        .set({ Authorization: `Bearer ${cursinhoA.token}` })
        .send({ idStudentCourse: estudanteB.id, isFree: !antes })
        .expect(404);
      expect((await releitura(estudanteB.id)).isFree).toBe(antes);
    }, 100000);

    it('update-select-enrolled', async () => {
      const { cursinhoA, estudanteB } = await doisCursinhos();

      await request(app.getHttpServer())
        .patch('/student-course/update-select-enrolled')
        .set({ Authorization: `Bearer ${cursinhoA.token}` })
        .send({ idStudentCourse: estudanteB.id, enrolled: true })
        .expect(404);
      expect((await releitura(estudanteB.id)).selectEnrolled).toBe(false);
    }, 100000);

    // Convocado dentro do prazo: é o estado em que o reenvio de fato dispara
    // o email — sem as datas, a rota recusaria com 400 por outro motivo.
    async function convocadoNoPrazo() {
      const casos = await doisCursinhos(StatusApplication.CalledForEnrollment);
      casos.estudanteB.selectEnrolledAt = new Date(Date.now() - 864e5);
      casos.estudanteB.limitEnrolledAt = new Date(Date.now() + 864e5 * 7);
      await studentCourseRepository.update(casos.estudanteB);
      return casos;
    }

    it('GET :id/declared-interest (reenvio do email de convocação)', async () => {
      const { cursinhoA, estudanteB } = await convocadoNoPrazo();

      await request(app.getHttpServer())
        .get(`/student-course/${estudanteB.id}/declared-interest`)
        .set({ Authorization: `Bearer ${cursinhoA.token}` })
        .expect(404);
    }, 100000);

    it('o próprio cursinho continua reenviando o email', async () => {
      const { cursinhoB, estudanteB } = await convocadoNoPrazo();

      await request(app.getHttpServer())
        .get(`/student-course/${estudanteB.id}/declared-interest`)
        .set({ Authorization: `Bearer ${cursinhoB.token}` })
        .expect(200);
    }, 100000);

    it('confirm-enrolled: estudante de outro cursinho', async () => {
      const { cursinhoA, estudanteB } = await doisCursinhos(
        StatusApplication.DeclaredInterest,
      );
      const turmaA = await createClass(cursinhoA.representative.id);

      await request(app.getHttpServer())
        .patch(
          `/student-course/confirm-enrolled/${estudanteB.id}/class/${turmaA.id}`,
        )
        .set({ Authorization: `Bearer ${cursinhoA.token}` })
        .expect(404);
      expect((await releitura(estudanteB.id)).applicationStatus).toBe(
        StatusApplication.DeclaredInterest,
      );
    }, 100000);

    it('⚠️ confirm-enrolled: estudante do próprio cursinho numa turma de OUTRO', async () => {
      const { cursinhoA, cursinhoB } = await doisCursinhos();
      const { id } = await createStudent(cursinhoA.inscription.id);
      const estudanteA = await studentCourseService.findOneBy({ id });
      estudanteA.applicationStatus = StatusApplication.DeclaredInterest;
      await studentCourseRepository.update(estudanteA);
      const turmaB = await createClass(cursinhoB.representative.id);

      await request(app.getHttpServer())
        .patch(
          `/student-course/confirm-enrolled/${estudanteA.id}/class/${turmaB.id}`,
        )
        .set({ Authorization: `Bearer ${cursinhoA.token}` })
        .expect(404);
      expect((await releitura(estudanteA.id)).applicationStatus).toBe(
        StatusApplication.DeclaredInterest,
      );
    }, 100000);

    it('schedule-enrolled: PS de outro cursinho — ninguém é convocado', async () => {
      const { cursinhoA, cursinhoB, estudanteB } = await doisCursinhos();
      estudanteB.selectEnrolled = true;
      await studentCourseRepository.update(estudanteB);

      await request(app.getHttpServer())
        .post('/student-course/schedule-enrolled')
        .set({ Authorization: `Bearer ${cursinhoA.token}` })
        .send({
          inscriptionId: cursinhoB.inscription.id,
          data_start: new Date().toISOString(),
          data_end: new Date(Date.now() + 864e5 * 7).toISOString(),
        })
        .expect(404);
      expect((await releitura(estudanteB.id)).applicationStatus).toBe(
        StatusApplication.UnderReview,
      );
    }, 100000);

    it('o próprio cursinho continua convocando o seu PS', async () => {
      const { cursinhoB, estudanteB } = await doisCursinhos();
      estudanteB.selectEnrolled = true;
      await studentCourseRepository.update(estudanteB);

      await request(app.getHttpServer())
        .post('/student-course/schedule-enrolled')
        .set({ Authorization: `Bearer ${cursinhoB.token}` })
        .send({
          inscriptionId: cursinhoB.inscription.id,
          data_start: new Date().toISOString(),
          data_end: new Date(Date.now() + 864e5 * 7).toISOString(),
        })
        .expect(200);
      expect((await releitura(estudanteB.id)).applicationStatus).toBe(
        StatusApplication.CalledForEnrollment,
      );
    }, 100000);
  });

  describe('⚠️ isolamento entre cursinhos — estudantes e turmas (card 01, PR 3)', () => {
    async function matriculadoNoB() {
      const cursinhoA = await createPartnerPrepCourse();
      const cursinhoB = await createPartnerPrepCourse();
      const [estudanteB] = await matricularEstudantes(
        cursinhoB.representative.id,
        cursinhoB.inscription.id,
        1,
      );
      return { cursinhoA, cursinhoB, estudanteB };
    }
    const releitura = (id: string) => studentCourseService.findOneBy({ id });

    it('enrollment-cancelled', async () => {
      const { cursinhoA, estudanteB } = await matriculadoNoB();

      await request(app.getHttpServer())
        .patch('/student-course/enrollment-cancelled')
        .set({ Authorization: `Bearer ${cursinhoA.token}` })
        .send({ studentId: estudanteB, reason: 'x' })
        .expect(404);
      expect((await releitura(estudanteB)).applicationStatus).toBe(
        StatusApplication.Enrolled,
      );
    }, 100000);

    it('active-enrolled', async () => {
      const { cursinhoA, estudanteB } = await matriculadoNoB();
      await studentCourseService.cancelEnrolled(estudanteB, 'preparo');

      await request(app.getHttpServer())
        .patch('/student-course/active-enrolled')
        .set({ Authorization: `Bearer ${cursinhoA.token}` })
        .send({ studentId: estudanteB })
        .expect(404);
      expect((await releitura(estudanteB)).applicationStatus).toBe(
        StatusApplication.EnrollmentCancelled,
      );
    }, 100000);

    it('profile-image', async () => {
      const { cursinhoA, estudanteB } = await matriculadoNoB();
      const fotoAntes = (await releitura(estudanteB)).photo;

      await request(app.getHttpServer())
        .patch('/student-course/profile-image')
        .set({ Authorization: `Bearer ${cursinhoA.token}` })
        .field('studentId', estudanteB)
        .attach('file', Buffer.from('imagem fake'), 'foto.jpg')
        .expect(404);
      expect((await releitura(estudanteB)).photo).toBe(fotoAntes);
    }, 100000);

    it('class: estudante de outro cursinho', async () => {
      const { cursinhoA, estudanteB } = await matriculadoNoB();
      const turmaDoB = (await releitura(estudanteB)).class.id;
      const turmaA = await createClass(cursinhoA.representative.id);

      await request(app.getHttpServer())
        .patch('/student-course/class')
        .set({ Authorization: `Bearer ${cursinhoA.token}` })
        .send({ studentId: estudanteB, classId: turmaA.id })
        .expect(404);
      expect((await releitura(estudanteB)).class.id).toBe(turmaDoB);
    }, 100000);

    it('⚠️ class: estudante do próprio cursinho para uma turma de OUTRO', async () => {
      const { cursinhoA, cursinhoB } = await matriculadoNoB();
      const [estudanteA] = await matricularEstudantes(
        cursinhoA.representative.id,
        cursinhoA.inscription.id,
        1,
      );
      const turmaDoA = (await releitura(estudanteA)).class.id;
      const turmaB = await createClass(cursinhoB.representative.id);

      await request(app.getHttpServer())
        .patch('/student-course/class')
        .set({ Authorization: `Bearer ${cursinhoA.token}` })
        .send({ studentId: estudanteA, classId: turmaB.id })
        .expect(404);
      expect((await releitura(estudanteA)).class.id).toBe(turmaDoA);
    }, 100000);

    it('o próprio cursinho continua trocando a turma do seu estudante', async () => {
      const { cursinhoB, estudanteB } = await matriculadoNoB();
      const outraTurmaDoB = await createClass(cursinhoB.representative.id);

      await request(app.getHttpServer())
        .patch('/student-course/class')
        .set({ Authorization: `Bearer ${cursinhoB.token}` })
        .send({ studentId: estudanteB, classId: outraTurmaDoB.id })
        .expect(200);
      expect((await releitura(estudanteB)).class.id).toBe(outraTurmaDoB.id);
    }, 100000);
  });

  it('details deve mascarar contatos e documentos conforme o papel', async () => {
    const { representative, inscription } = await createPartnerPrepCourse();
    const [studentId] = await matricularEstudantes(
      representative.id,
      inscription.id,
      1,
    );

    // papel admin do fixture ve tudo em claro
    const tokenAdmin = await jwtService.signAsync({
      user: { id: representative.id },
    });
    const claro = await request(app.getHttpServer())
      .get(`/student-course/${studentId}/details`)
      .set({ Authorization: `Bearer ${tokenAdmin}` })
      .expect(200);
    expect(claro.body.email).not.toContain('*');
    expect(claro.body.cpf).not.toContain('*');

    const papelRestrito = new CreateRoleDtoInput();
    papelRestrito.name = `details_visualizar_${Date.now()}`;
    papelRestrito.visualizarEstudantes = true;
    await atualizarComPerfil(
      userRepository,
      representative,
      await roleService.create(papelRestrito),
    );

    const tokenRestrito = await jwtService.signAsync({
      user: { id: representative.id },
    });
    const mascarado = await request(app.getHttpServer())
      .get(`/student-course/${studentId}/details`)
      .set({ Authorization: `Bearer ${tokenRestrito}` })
      .expect(200);

    expect(mascarado.body.email).toContain('*');
    expect(mascarado.body.cpf).toContain('*');
    expect(mascarado.body.whatsapp).toContain('*');
  }, 100000);
  it('export sem columns deve manter as 11 colunas fixas de antes', async () => {
    const { representative, inscription } = await createPartnerPrepCourse();
    const token = await jwtService.signAsync({
      user: { id: representative.id },
    });
    await matricularEstudantes(representative.id, inscription.id, 1);

    const { header } = await baixarExportacao(token);
    // values do exceljs e 1-indexed.
    // Mesmas 11 colunas de antes, mas agora na ordem dos grupos do catalogo
    // (Identificacao, Contato, Documentos, Matricula) e nao na ordem antiga.
    expect(header.slice(1)).toEqual([
      'Nº de matrícula',
      'Nome',
      'Nascimento',
      'Idade',
      'Email',
      'WhatsApp',
      'CPF',
      'Ano Letivo',
      'Processo Seletivo',
      'Turma',
      'Status',
    ]);
  }, 100000);

  it('export deve trazer so as colunas pedidas, na ordem do catalogo', async () => {
    const { representative, inscription } = await createPartnerPrepCourse();
    const token = await jwtService.signAsync({
      user: { id: representative.id },
    });
    await matricularEstudantes(representative.id, inscription.id, 1);

    // pedidas fora de ordem de proposito: a planilha deve sair na ordem do
    // catalogo, senao cada download teria um layout diferente
    const { header } = await baixarExportacao(
      token,
      '?columns=cpf,name,cod_enrolled',
    );
    expect(header.slice(1)).toEqual(['Nº de matrícula', 'Nome', 'CPF']);
  }, 100000);

  it('export com coluna desconhecida deve responder 400', async () => {
    const { representative, inscription } = await createPartnerPrepCourse();
    const token = await jwtService.signAsync({
      user: { id: representative.id },
    });
    await matricularEstudantes(representative.id, inscription.id, 1);

    await request(app.getHttpServer())
      .get('/student-course/enrolled/export?columns=name,password')
      .set({ Authorization: `Bearer ${token}` })
      .expect(400);
  }, 100000);

  it('filtro por email, telefone e CPF acompanha a permissão de quem pede (084)', async () => {
    const { representative, inscription } = await createPartnerPrepCourse();
    const [id] = await matricularEstudantes(
      representative.id,
      inscription.id,
      1,
    );
    const matricula = await studentCourseService.findOneBy({ id });
    const auth = {
      Authorization: `Bearer ${await jwtService.signAsync({
        user: { id: representative.id },
      })}`,
    };
    const comPapel = async (permissoes: Partial<CreateRoleDtoInput>) => {
      const papel = Object.assign(new CreateRoleDtoInput(), permissoes);
      papel.name = `filtro_${Date.now()}`;
      await atualizarComPerfil(
        userRepository,
        representative,
        await roleService.create(papel),
      );
    };
    const pedir = (rota: string, campo: string, valor = 'a') =>
      request(app.getHttpServer())
        .get(rota)
        .query(`filter[field]${campo}&filter[value]=${valor}`)
        .set(auth);
    const lista = '/student-course/enrolled';
    const planilha = `${lista}/export`;

    await comPapel({ visualizarEstudantes: true });
    for (const campo of ['email', 'whatsapp', 'cpf']) {
      await pedir(lista, `=${campo}`).expect(403);
      await pedir(lista, `[]=${campo}`).expect(403);
    }
    const porMatricula = await pedir(
      lista,
      '=cod_enrolled',
      matricula.cod_enrolled,
    ).expect(200);
    expect(porMatricula.body.students.totalItems).toBe(1);
    await request(app.getHttpServer()).get(lista).set(auth).expect(200);

    await comPapel({ visualizarEstudantes: true, gerenciarEstudantes: true });
    for (const rota of [lista, planilha]) {
      await pedir(rota, '=email').expect(200);
      await pedir(rota, '=whatsapp').expect(200);
      await pedir(rota, '=cpf').expect(403);
    }

    await comPapel({
      visualizarEstudantes: true,
      gerenciarProcessoSeletivo: true,
    });
    await pedir(lista, '=cpf').expect(200);
    await pedir(lista, '=email').expect(403);
  }, 100000);

  it('exportar deve exigir gerenciarEstudantes, e nao so visualizar', async () => {
    const { representative, inscription } = await createPartnerPrepCourse();
    await matricularEstudantes(representative.id, inscription.id, 1);

    const papelSoVisualiza = new CreateRoleDtoInput();
    papelSoVisualiza.name = `export_so_visualiza_${Date.now()}`;
    papelSoVisualiza.visualizarEstudantes = true;
    await atualizarComPerfil(
      userRepository,
      representative,
      await roleService.create(papelSoVisualiza),
    );

    const token = await jwtService.signAsync({
      user: { id: representative.id },
    });

    // a listagem continua acessivel
    await request(app.getHttpServer())
      .get('/student-course/enrolled')
      .set({ Authorization: `Bearer ${token}` })
      .expect(200);

    // a exportacao e o catalogo, nao
    await request(app.getHttpServer())
      .get('/student-course/enrolled/export')
      .set({ Authorization: `Bearer ${token}` })
      .expect(403);
    await request(app.getHttpServer())
      .get('/student-course/enrolled/export/columns')
      .set({ Authorization: `Bearer ${token}` })
      .expect(403);
  }, 100000);

  it('catalogo deve marcar como mascarada a coluna que o papel nao ve em claro', async () => {
    const { representative, inscription } = await createPartnerPrepCourse();
    await matricularEstudantes(representative.id, inscription.id, 1);

    const papelGerente = new CreateRoleDtoInput();
    papelGerente.name = `export_colunas_${Date.now()}`;
    papelGerente.gerenciarEstudantes = true;
    await atualizarComPerfil(
      userRepository,
      representative,
      await roleService.create(papelGerente),
    );

    const token = await jwtService.signAsync({
      user: { id: representative.id },
    });

    const catalogo = await request(app.getHttpServer())
      .get('/student-course/enrolled/export/columns')
      .set({ Authorization: `Bearer ${token}` })
      .expect(200);

    const porChave = new Map(
      catalogo.body.map((c: { key: string; masked: boolean }) => [
        c.key,
        c.masked,
      ]),
    );
    // sem gerenciarProcessoSeletivo o documento sai mascarado, o contato nao
    expect(porChave.get('cpf')).toBe(true);
    expect(porChave.get('email')).toBe(false);
    expect(porChave.has('street')).toBe(true);
  }, 100000);

  it('export deve trazer a justificativa do cancelamento mais recente', async () => {
    const { representative, inscription } = await createPartnerPrepCourse();
    const token = await jwtService.signAsync({
      user: { id: representative.id },
    });
    const [studentId] = await matricularEstudantes(
      representative.id,
      inscription.id,
      1,
    );

    await studentCourseService.cancelEnrolled(studentId, 'Rotina');
    await dataSource.query(
      'UPDATE log_student SET created_at = DATE_SUB(created_at, INTERVAL 1 HOUR) WHERE student_id = ? AND applicationStatus = ?',
      [studentId, StatusApplication.EnrollmentCancelled],
    );
    await studentCourseService.activeEnrolled(studentId);
    await studentCourseService.cancelEnrolled(studentId, 'Transporte');

    const { header, rows } = await baixarExportacao(
      token,
      '?columns=cod_enrolled,cancelJustification',
    );
    expect(header.slice(1)).toEqual([
      'Nº de matrícula',
      'Justificativa do cancelamento',
    ]);
    expect(rows[0][2]).toBe('Transporte');
  }, 100000);

  describe('cancelar e reativar: mensagens (tickets-documentacao, 14)', () => {
    it('reativar só matrícula cancelada; cancelar só matrícula ativa', async () => {
      const cursinho = await createPartnerPrepCourse();
      const [id] = await matricularEstudantes(
        cursinho.representative.id,
        cursinho.inscription.id,
        1,
      );
      const auth = { Authorization: `Bearer ${cursinho.token}` };
      const estudante = await studentCourseService.findOneBy({ id });
      estudante.applicationStatus = StatusApplication.EnrollmentClosed;
      await studentCourseRepository.update(estudante);

      const { body: reativar } = await request(app.getHttpServer())
        .patch('/student-course/active-enrolled')
        .set(auth)
        .send({ studentId: id })
        .expect(400);
      expect(reativar.message).toBe(
        'Só é possível reativar uma matrícula cancelada',
      );

      const { body: cancelar } = await request(app.getHttpServer())
        .patch('/student-course/enrollment-cancelled')
        .set(auth)
        .send({ studentId: id, reason: 'x' })
        .expect(400);
      expect(cancelar.message).toBe(
        'Só é possível cancelar uma matrícula ativa',
      );
      expect(
        (await studentCourseService.findOneBy({ id })).applicationStatus,
      ).toBe(StatusApplication.EnrollmentClosed);
    }, 100000);
  });

  describe('alterar turma só de matriculado (tickets-documentacao, 15)', () => {
    it('cancelado ou encerrado → 400, sem mudar de turma nem gravar log', async () => {
      const cursinho = await createPartnerPrepCourse();
      const [id] = await matricularEstudantes(
        cursinho.representative.id,
        cursinho.inscription.id,
        1,
      );
      const destino = await createClass(cursinho.representative.id, 'Destino');
      const auth = { Authorization: `Bearer ${cursinho.token}` };
      const turmaAtual = async () =>
        (await studentCourseService.findOneBy({ id })).class?.id;
      const antes = await turmaAtual();

      for (const status of [
        StatusApplication.EnrollmentCancelled,
        StatusApplication.EnrollmentClosed,
      ]) {
        const e = await studentCourseService.findOneBy({ id });
        e.applicationStatus = status;
        await studentCourseRepository.update(e);
        const { body } = await request(app.getHttpServer())
          .patch('/student-course/class')
          .set(auth)
          .send({ studentId: id, classId: destino.id })
          .expect(400);
        expect(body.message).toBe(
          'Só é possível alterar a turma de um estudante matriculado',
        );
        expect(await turmaAtual()).toBe(antes);
      }

      const e = await studentCourseService.findOneBy({ id });
      e.applicationStatus = StatusApplication.Enrolled;
      await studentCourseRepository.update(e);
      await request(app.getHttpServer())
        .patch('/student-course/class')
        .set(auth)
        .send({ studentId: id, classId: destino.id })
        .expect(200);
      expect(await turmaAtual()).toBe(destino.id);
    }, 100000);
  });

  it('⚠️ e-mail é sempre o da conta: lista, filtro, ordenação e planilha (073/12b)', async () => {
    const { representative, inscription } = await createPartnerPrepCourse();
    const token = await jwtService.signAsync({
      user: { id: representative.id },
    });
    const [a, b, cancelada] = await matricularEstudantes(
      representative.id,
      inscription.id,
      3,
    );
    const marca = `${Date.now()}`;
    const daConta = {
      [a]: `ana.${marca}@conta.com`,
      [b]: `bia.${marca}@conta.com`,
    };
    for (const [id, email] of Object.entries(daConta)) {
      await dataSource.query(
        `UPDATE users u JOIN student_course sc ON sc.user_id = u.id
            SET u.email = ? WHERE sc.id = ?`,
        [email, id],
      );
    }
    // duas inscrições da mesma conta; as cópias antigas inverteriam a ordem
    const copias = { [a]: 'z', [b]: 'm', [cancelada]: 'a' };
    await dataSource.query(
      `UPDATE student_course c JOIN student_course sa ON sa.id = ?
          SET c.applicationStatus = ?, c.user_id = sa.user_id WHERE c.id = ?`,
      [a, StatusApplication.EnrollmentCancelled, cancelada],
    );
    for (const [id, letra] of Object.entries(copias)) {
      await dataSource.query(
        'UPDATE student_course SET email = ? WHERE id = ?',
        [`${letra}.${marca}@copia.com`, id],
      );
    }

    const listar = async (query: string) =>
      (
        await request(app.getHttpServer())
          .get(
            `/student-course/enrolled?inscriptionId=${inscription.id}${query}`,
          )
          .set({ Authorization: `Bearer ${token}` })
          .expect(200)
      ).body.students.data as { id: string; email: string }[];
    const filtrar = (texto: string) =>
      listar(`&filter[field]=email&filter[value]=${texto}`);

    const daAna = await filtrar(`ana.${marca}`);
    expect(daAna.map((s) => s.id).sort()).toEqual([a, cancelada].sort());
    expect(daAna.map((s) => s.email)).toEqual([daConta[a], daConta[a]]);
    expect(await filtrar('copia.com')).toHaveLength(0);

    // `sort[order]` em minúsculas é o que a tela manda
    const ordenados = async (order: string, extra = '') =>
      (await listar(`&sort[field]=email&sort[order]=${order}${extra}`)).map(
        (s) => s.email,
      );
    const crescente = [daConta[a], daConta[a], daConta[b]];
    const decrescente = [...crescente].reverse();
    expect(await ordenados('asc')).toEqual(crescente);
    expect(await ordenados('desc')).toEqual(decrescente);
    // a primeira página traz o maior, e não o menor
    expect(await ordenados('desc', '&page=1&limit=1')).toEqual([daConta[b]]);

    const { header, rows } = await baixarExportacao(
      token,
      '?columns=email&sort[field]=email&sort[order]=desc',
    );
    expect(header.slice(1)).toEqual(['Email']);
    expect(rows.map((r) => r[1])).toEqual(decrescente);
    await request(app.getHttpServer())
      .get('/student-course/enrolled/export?columns=emailInscricao')
      .set({ Authorization: `Bearer ${token}` })
      .expect(400);
  }, 100000);

  it('listagem, busca, ordenação, filtro e detalhes leem a matrícula, não o perfil (068/03b)', async () => {
    const { representative, inscription } = await createPartnerPrepCourse();
    const token = await jwtService.signAsync({
      user: { id: representative.id },
    });
    const [a, b, c] = await matricularEstudantes(
      representative.id,
      inscription.id,
      3,
    );
    const naMatricula: Record<string, [string, string, string]> = {
      [a]: ['Zuleide', 'Matricula', '1990-01-10'],
      [b]: ['Abel', 'Matricula', '2005-06-20'],
      [c]: ['Mário', 'Matricula', '1998-03-15'],
    };
    for (const [id, [nome, sobrenome, nascimento]] of Object.entries(
      naMatricula,
    )) {
      await dataSource.query(
        `UPDATE student_course SET first_name = ?, last_name = ?, birthday = ?,
           social_name = NULL, use_social_name = 0 WHERE id = ?`,
        [nome, sobrenome, nascimento, id],
      );
    }
    // O perfil global diz outra coisa: o que o cursinho vê não pode mudar.
    await dataSource.query(
      `UPDATE users u JOIN student_course sc ON sc.user_id = u.id
          SET u.firstName = 'Perfil', u.lastName = 'Global',
              u.birthday = '1970-01-01', u.useSocialName = 0
        WHERE sc.id IN (?)`,
      [[a, b, c]],
    );

    const listar = async (query = '') =>
      (
        await request(app.getHttpServer())
          .get(
            `/student-course/enrolled?inscriptionId=${inscription.id}${query}`,
          )
          .set({ Authorization: `Bearer ${token}` })
          .expect(200)
      ).body.students.data as { id: string; name: string; birthday: string }[];
    const ids = (lista: { id: string }[]) => lista.map((s) => s.id);

    const todos = await listar();
    expect(todos.map((s) => s.name).sort()).toEqual([
      'Abel Matricula',
      'Mário Matricula',
      'Zuleide Matricula',
    ]);
    expect(
      new Date(todos.find((s) => s.id === a).birthday)
        .toISOString()
        .slice(0, 10),
    ).toBe('1990-01-10');

    // busca: pelo nome da matrícula acha; pelo do perfil, não
    expect(ids(await listar('&search=Zuleide'))).toEqual([a]);
    expect(await listar('&search=Perfil')).toHaveLength(0);

    // ordenação por nome, nascimento e idade
    expect(ids(await listar('&sort[field]=name&sort[sort]=ASC'))).toEqual([
      b,
      c,
      a,
    ]);
    expect(ids(await listar('&sort[field]=birthday&sort[sort]=ASC'))).toEqual([
      a,
      c,
      b,
    ]);
    // idade crescente = mais novo primeiro
    expect(ids(await listar('&sort[field]=age&sort[sort]=ASC'))).toEqual([
      b,
      c,
      a,
    ]);

    // como a tela manda: mais velho primeiro
    expect(ids(await listar('&sort[field]=age&sort[order]=desc'))).toEqual([
      a,
      c,
      b,
    ]);

    // filtro por nascimento
    expect(
      ids(
        await listar(
          '&filter[field]=birthday&filter[value]=1995-01-01&filter[operator]=after',
        ),
      ).sort(),
    ).toEqual([b, c].sort());

    // detalhes do estudante para o cursinho
    const { body: detalhes } = await request(app.getHttpServer())
      .get(`/student-course/${a}/details`)
      .set({ Authorization: `Bearer ${token}` })
      .expect(200);
    expect(detalhes.nome).toBe('Zuleide');
    expect(detalhes.sobrenome).toBe('Matricula');

    const esperados = [
      'Abel Matricula',
      'Mário Matricula',
      'Zuleide Matricula',
    ];

    // exportação
    const exportado = await baixarExportacao(token, '?columns=name');
    const colunaNome = exportado.header.indexOf('Nome');
    expect(exportado.rows.map((r) => r[colunaNome]).sort()).toEqual(esperados);

    // turma
    const turmaId = (
      todos.find((s) => s.id === a) as unknown as { class: { id: string } }
    ).class.id;
    const { body: turma } = await request(app.getHttpServer())
      .get(`/class/${turmaId}`)
      .set({ Authorization: `Bearer ${token}` })
      .expect(200);
    // o helper põe cada aluno numa turma: confere o da turma de `a`
    const naTurma = (turma.students as { id: string; name: string }[]).find(
      (s) => s.id === a,
    );
    expect(naTurma.name).toBe('Zuleide Matricula');

    // inscritos do processo seletivo
    const { body: inscritos } = await request(app.getHttpServer())
      .get(`/inscription-course/subscribers/${inscription.id}`)
      .set({ Authorization: `Bearer ${token}` })
      .expect(200);
    const inscritoA = (
      inscritos as { id: string; nome: string; sobrenome: string }[]
    ).find((i) => i.id === a);
    expect(`${inscritoA.nome} ${inscritoA.sobrenome}`).toBe(
      'Zuleide Matricula',
    );

    // declaração de matrícula: o nome que vai para o PDF
    const pdf = jest
      .spyOn(certificado, 'createEnrollmentCertificate')
      .mockResolvedValue({} as never);
    try {
      await studentCourseService.generateEnrollmentCertificate(
        a,
        representative.id,
      );
      expect(pdf.mock.calls[0][0].student.name).toBe('Zuleide Matricula');
    } finally {
      pdf.mockRestore();
    }
  }, 100000);

  describe('correção cadastral (068/04)', () => {
    const anosAtras = (anos: number) => {
      const d = new Date();
      d.setFullYear(d.getFullYear() - anos);
      return d.toISOString().slice(0, 10);
    };

    /** Inscreve um estudante no cursinho de um representante novo. */
    const montar = async (alterar: Record<string, unknown> = {}) => {
      const { representative, inscription, token } =
        await createPartnerPrepCourse();
      const userDto = CreateUserDtoInputFaker();
      await userService.create(userDto);
      const user = await userRepository.findOneBy({ email: userDto.email });
      const dto = {
        ...createStudentCourseDTOInputFaker(user.id, inscription.id),
        ...alterar,
      };
      const tokenAluno = await jwtService.signAsync({ user: { id: user.id } });
      const res = await request(app.getHttpServer())
        .post('/student-course')
        .send(dto)
        .set({ Authorization: `Bearer ${tokenAluno}` })
        .expect(201);
      return {
        representative,
        inscription,
        token,
        studentId: res.body.id as string,
        user,
      };
    };

    const corrigir = (token: string, id: string, body: object) =>
      request(app.getHttpServer())
        .patch(`/student-course/${id}/dados-cadastrais`)
        .set({ Authorization: `Bearer ${token}` })
        .send(body);

    const justificativa = 'Estudante pediu a correção na secretaria';

    it('sem Gerenciar Estudantes → 403; de outro cursinho → 404', async () => {
      const { representative, studentId } = await montar();
      const outro = await createPartnerPrepCourse();
      await corrigir(outro.token, studentId, {
        firstName: 'Nome',
        justificativa,
      }).expect(404);

      const papel = new CreateRoleDtoInput();
      papel.name = `so_visualiza_${Date.now()}`;
      papel.visualizarEstudantes = true;
      await atualizarComPerfil(
        userRepository,
        representative,
        await roleService.create(papel),
      );
      const token = await jwtService.signAsync({
        user: { id: representative.id },
      });
      await corrigir(token, studentId, {
        firstName: 'Nome',
        justificativa,
      }).expect(403);
    }, 100000);

    it('justificativa curta, CPF inválido e nada mudou → 400', async () => {
      const { token, studentId } = await montar();
      await corrigir(token, studentId, {
        firstName: 'Nome',
        justificativa: 'curta',
      }).expect(400);
      await corrigir(token, studentId, {
        firstName: 'Nome',
        justificativa: '          espaços          ',
      }).expect(400);
      await corrigir(token, studentId, {
        cpf: '111.111.111-11',
        justificativa,
      }).expect(400);
      const [atual] = await dataSource.query(
        'SELECT first_name FROM student_course WHERE id = ?',
        [studentId],
      );
      const r = await corrigir(token, studentId, {
        firstName: atual.first_name,
        justificativa,
      }).expect(400);
      expect(r.body.message).toBe('Nenhuma alteração');
    }, 100000);

    it('corrige os 8 campos na matrícula, com log e auditoria; o User não muda', async () => {
      const { representative, token, studentId, user } = await montar({
        birthday: anosAtras(15), // menor: tem responsável
        socialName: undefined, // começa sem nome social: useSocialName muda
      });
      const cpf = generateRandomCPF();
      const cpfResponsavel = generateRandomCPF();
      const digitos = (c: string) => c.replace(/\D/g, '');
      const formatado = (c: string) =>
        digitos(c).replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4');
      const [antes] = await dataSource.query(
        'SELECT applicationStatus FROM student_course WHERE id = ?',
        [studentId],
      );
      const [matriculaAntes] = await dataSource.query(
        'SELECT first_name, cpf FROM student_course WHERE id = ?',
        [studentId],
      );
      // o perfil depois da inscrição (ela grava o nome do formulário no User)
      const perfilAntes = await userRepository.findOneBy({ id: user.id });

      const r = await corrigir(token, studentId, {
        firstName: 'Corrigido',
        lastName: 'Da Silva Souza',
        birthday: anosAtras(16),
        socialName: 'Social',
        useSocialName: true,
        cpf: digitos(cpf), // chega sem pontuação; grava no formato do banco
        legalGuardian: { fullName: 'Responsável Novo', cpf: cpfResponsavel },
        justificativa,
      }).expect(200);
      expect(r.body.nome).toBe('Corrigido');
      expect(r.body.alteracoes_cadastrais).toHaveLength(1);
      // a aba Logs do card 05: o log novo, sem IP/navegador
      const logNovo = r.body.logs.find(
        (l: { applicationStatus: string }) =>
          l.applicationStatus === StatusApplication.AlteracaoCadastral,
      );
      expect(logNovo).toEqual({
        id: expect.any(String),
        createdAt: expect.any(String),
        applicationStatus: StatusApplication.AlteracaoCadastral,
        description: justificativa,
      });

      const [m] = await dataSource.query(
        `SELECT first_name, last_name, birthday, social_name, use_social_name,
                cpf, applicationStatus FROM student_course WHERE id = ?`,
        [studentId],
      );
      expect(m).toMatchObject({
        first_name: 'Corrigido',
        last_name: 'Da Silva Souza',
        social_name: 'Social',
        cpf: formatado(cpf),
        applicationStatus: antes.applicationStatus,
      });
      expect(Number(m.use_social_name)).toBe(1);
      // meio-dia UTC: o mesmo dia em todos os fusos do Brasil
      expect(new Date(m.birthday).toISOString()).toBe(
        `${anosAtras(16)}T12:00:00.000Z`,
      );
      const [g] = await dataSource.query(
        'SELECT fullName, cpf FROM legal_guardian WHERE student_course_id = ?',
        [studentId],
      );
      expect(g).toEqual({
        fullName: 'Responsável Novo',
        cpf: formatado(cpfResponsavel),
      });

      // o perfil global não muda
      const u = await userRepository.findOneBy({ id: user.id });
      expect(u.firstName).toBe(perfilAntes.firstName);
      expect(u.lastName).toBe(perfilAntes.lastName);
      expect(u.socialName).toBe(perfilAntes.socialName);
      expect(u.birthday).toEqual(perfilAntes.birthday);

      const logs = await dataSource.query(
        'SELECT description FROM log_student WHERE student_id = ? AND applicationStatus = ?',
        [studentId, StatusApplication.AlteracaoCadastral],
      );
      expect(logs).toEqual([{ description: justificativa }]);

      const [audit] = await dataSource.query(
        `SELECT updated_by, changes FROM audit_logs
          WHERE entity_type = 'StudentCourse' AND entity_id = ?`,
        [studentId],
      );
      expect(audit.updated_by).toBe(representative.id);
      let changes = audit.changes;
      while (typeof changes === 'string') changes = JSON.parse(changes);
      expect(Object.keys(changes.campos).sort()).toEqual(
        [
          'birthday',
          'cpf',
          'firstName',
          'lastName',
          'legalGuardian.cpf',
          'legalGuardian.fullName',
          'socialName',
          'useSocialName',
        ].sort(),
      );
      expect(changes.campos.cpf.depois).toBe(formatado(cpf));
      expect(changes.campos.cpf.antes).toBe(formatado(matriculaAntes.cpf));
      expect(changes.campos.firstName).toEqual({
        antes: matriculaAntes.first_name,
        depois: 'Corrigido',
      });
      expect(changes.justificativa).toBe(justificativa);
    }, 100000);

    it('só os campos que mudaram vão para a auditoria', async () => {
      const { token, studentId } = await montar();
      await corrigir(token, studentId, {
        lastName: 'Sobrenome Certo',
        justificativa,
      }).expect(200);
      const [audit] = await dataSource.query(
        `SELECT changes FROM audit_logs WHERE entity_type = 'StudentCourse' AND entity_id = ?`,
        [studentId],
      );
      let changes = audit.changes;
      while (typeof changes === 'string') changes = JSON.parse(changes);
      expect(Object.keys(changes.campos)).toEqual(['lastName']);
    }, 100000);

    it('usar nome social exige nome social', async () => {
      const { token, studentId } = await montar({ socialName: undefined });
      await corrigir(token, studentId, {
        useSocialName: true,
        justificativa,
      }).expect(400);
    }, 100000);

    it('data nova torna menor sem responsável: sem os 4 campos → 400; com → cria', async () => {
      const { token, studentId } = await montar({
        birthday: anosAtras(30),
        legalGuardian: undefined,
      });
      await corrigir(token, studentId, {
        birthday: anosAtras(16),
        legalGuardian: { fullName: 'Mãe', cpf: generateRandomCPF() },
        justificativa,
      }).expect(400);
      await corrigir(token, studentId, {
        birthday: anosAtras(16),
        legalGuardian: {
          fullName: 'Mãe',
          cpf: generateRandomCPF(),
          phone: '11999999999',
          family_relationship: 'Mãe',
        },
        justificativa,
      }).expect(200);
      const responsaveis = await dataSource.query(
        'SELECT fullName FROM legal_guardian WHERE student_course_id = ?',
        [studentId],
      );
      expect(responsaveis).toEqual([{ fullName: 'Mãe' }]);
    }, 100000);

    it('detalhes: CPF completo para gerenciarProcessoSeletivo, mascarado para os outros', async () => {
      const { representative, token, studentId } = await montar({
        birthday: anosAtras(15),
      });
      const cpf = generateRandomCPF();
      const cpfResponsavel = generateRandomCPF();
      await corrigir(token, studentId, {
        cpf,
        legalGuardian: { cpf: cpfResponsavel },
        justificativa,
      }).expect(200);

      // tickets/074 06: "por" é o nome do colaborador, não o da conta
      await dataSource.query(
        `UPDATE collaborators SET first_name = 'Ana', last_name = 'Lima'
          WHERE user_id = ?`,
        [representative.id],
      );

      const detalhes = async (t: string) =>
        (
          await request(app.getHttpServer())
            .get(`/student-course/${studentId}/details`)
            .set({ Authorization: `Bearer ${t}` })
            .expect(200)
        ).body.alteracoes_cadastrais[0];

      const completo = await detalhes(token);
      expect(completo.justificativa).toBe(justificativa);
      expect(completo.por).toBe('Ana Lima');
      expect(completo.campos.cpf.depois.replace(/\D/g, '')).toBe(
        cpf.replace(/\D/g, ''),
      );
      expect(
        completo.campos['legalGuardian.cpf'].depois.replace(/\D/g, ''),
      ).toBe(cpfResponsavel.replace(/\D/g, ''));
      expect(completo.campos['legalGuardian.cpf'].antes).toMatch(
        /^\d{3}\.\d{3}\.\d{3}-\d{2}$/,
      );

      const papel = new CreateRoleDtoInput();
      papel.name = `estudantes_sem_processo_${Date.now()}`;
      papel.visualizarEstudantes = true;
      papel.gerenciarEstudantes = true;
      await atualizarComPerfil(
        userRepository,
        representative,
        await roleService.create(papel),
      );
      const tokenSemProcesso = await jwtService.signAsync({
        user: { id: representative.id },
      });
      const mascarado = await detalhes(tokenSemProcesso);
      expect(mascarado.campos.cpf.depois).toMatch(/^\*\*\*\.\*\*\*\./);
      expect(mascarado.campos.cpf.antes).toMatch(/^\*\*\*\.\*\*\*\./);
      expect(mascarado.campos['legalGuardian.cpf'].antes).toMatch(
        /^\*\*\*\.\*\*\*\./,
      );
      expect(mascarado.campos['legalGuardian.cpf'].depois).toMatch(
        /^\*\*\*\.\*\*\*\./,
      );
    }, 100000);

    it('nome só com espaços e data fora do formato → 400', async () => {
      const { token, studentId } = await montar();
      for (const corpo of [
        { firstName: '   ' },
        { lastName: '   ' },
        { birthday: '20080501' },
        { birthday: '2008-02-31' },
      ]) {
        await corrigir(token, studentId, { ...corpo, justificativa }).expect(
          400,
        );
      }
    }, 100000);

    it('nascimento no futuro → 400', async () => {
      const { token, studentId } = await montar();
      const amanha = new Date(Date.now() + 86_400_000)
        .toISOString()
        .slice(0, 10);
      await corrigir(token, studentId, {
        birthday: amanha,
        justificativa,
      }).expect(400);
    }, 100000);

    it('menor que vira maior: o responsável continua', async () => {
      const { token, studentId } = await montar({ birthday: anosAtras(15) });
      await corrigir(token, studentId, {
        birthday: anosAtras(30),
        justificativa,
      }).expect(200);
      const responsaveis = await dataSource.query(
        'SELECT id FROM legal_guardian WHERE student_course_id = ?',
        [studentId],
      );
      expect(responsaveis).toHaveLength(1);
    }, 100000);

    it('menor já sem responsável: corrige outro campo sem exigir o responsável', async () => {
      const { token, studentId } = await montar({ birthday: anosAtras(15) });
      await dataSource.query(
        'DELETE FROM legal_guardian WHERE student_course_id = ?',
        [studentId],
      );
      await corrigir(token, studentId, {
        lastName: 'Sobrenome Certo',
        justificativa,
      }).expect(200);
    }, 100000);

    it('estudante cancelado corrigido: status e logs de cancelamento iguais', async () => {
      const { token, studentId } = await montar();
      await dataSource.query(
        'UPDATE student_course SET applicationStatus = ? WHERE id = ?',
        [StatusApplication.EnrollmentCancelled, studentId],
      );
      const contarCancelamentos = async () =>
        (
          await dataSource.query(
            'SELECT COUNT(*) AS n FROM log_student WHERE student_id = ? AND applicationStatus = ?',
            [studentId, StatusApplication.EnrollmentCancelled],
          )
        )[0].n;
      const antes = await contarCancelamentos();
      await corrigir(token, studentId, {
        lastName: 'Sobrenome Certo',
        justificativa,
      }).expect(200);
      const [m] = await dataSource.query(
        'SELECT applicationStatus FROM student_course WHERE id = ?',
        [studentId],
      );
      expect(m.applicationStatus).toBe(StatusApplication.EnrollmentCancelled);
      expect(await contarCancelamentos()).toBe(antes);
    }, 100000);

    /** O e-mail sai em segundo plano (não segura a resposta): espera ele. */
    const ate = async (condicao: () => boolean) => {
      for (let i = 0; i < 50 && !condicao(); i++)
        await new Promise((r) => setTimeout(r, 20));
    };

    it('avisa o estudante por e-mail: cursinho, campos e justificativa; sem o colaborador (068/06)', async () => {
      const { representative, token, studentId, user } = await montar({
        socialName: undefined,
      });
      const enviar = studentCourseService['emailService']
        .sendAlteracaoCadastral as jest.Mock;
      enviar.mockClear();
      await corrigir(token, studentId, {
        lastName: 'Sobrenome Certo',
        socialName: 'Bia',
        useSocialName: true,
        justificativa,
      }).expect(200);

      await ate(() => enviar.mock.calls.length > 0);
      expect(enviar).toHaveBeenCalledTimes(1);
      const dados = enviar.mock.calls[0][0];
      const [cursinho] = await dataSource.query(
        `SELECT g.name FROM partner_prep_course p JOIN geolocations g ON g.id = p.geo_id
          JOIN student_course sc ON sc.partner_prep_course_id = p.id WHERE sc.id = ?`,
        [studentId],
      );
      expect(dados).toMatchObject({
        email: user.email,
        nome: 'Bia', // passou a usar o nome social: saudação por ele
        nomeCursinho: cursinho.name,
        justificativa,
      });
      expect(Object.keys(dados.campos).sort()).toEqual(
        ['lastName', 'socialName', 'useSocialName'].sort(),
      );
      // o e-mail não leva quem corrigiu
      expect(JSON.stringify(dados)).not.toContain(representative.id);
      expect(JSON.stringify(dados)).not.toContain(representative.nickname);
    }, 100000);

    it('falha no e-mail não desfaz a correção e fica registrada (068/06)', async () => {
      const { token, studentId } = await montar();
      const enviar = studentCourseService['emailService']
        .sendAlteracaoCadastral as jest.Mock;
      enviar.mockRejectedValueOnce(new Error('SMTP fora'));
      const erro = jest.spyOn(studentCourseService['logger'], 'error');
      try {
        await corrigir(token, studentId, {
          lastName: 'Sobrenome Certo',
          justificativa,
        }).expect(200);
        const [m] = await dataSource.query(
          'SELECT last_name FROM student_course WHERE id = ?',
          [studentId],
        );
        expect(m.last_name).toBe('Sobrenome Certo');
        await ate(() => erro.mock.calls.length > 0);
        expect(erro).toHaveBeenCalledWith(expect.stringContaining('SMTP fora'));
      } finally {
        erro.mockRestore();
      }
    }, 100000);

    it('limpa o cache da turma do estudante', async () => {
      const { representative, inscription, token } =
        await createPartnerPrepCourse();
      const [studentId] = await matricularEstudantes(
        representative.id,
        inscription.id,
        1,
      );
      const [{ classId }] = await dataSource.query(
        'SELECT classId FROM student_course WHERE id = ?',
        [studentId],
      );
      const del = jest.spyOn(cacheService, 'del');
      try {
        await corrigir(token, studentId, {
          lastName: 'Sobrenome Certo',
          justificativa,
        }).expect(200);
        expect(del).toHaveBeenCalledWith(presenceByClassIdKey(classId));
      } finally {
        del.mockRestore();
      }
    }, 100000);
  });

  describe('"Meu perfil" e a matrícula ativa (068/07, 073/05c)', () => {
    const tokenDe = (userId: string) =>
      jwtService.signAsync({ user: { id: userId } });
    const userDaMatricula = async (studentId: string) =>
      (
        await dataSource.query(
          'SELECT user_id AS id FROM student_course WHERE id = ?',
          [studentId],
        )
      )[0].id as string;

    it('matriculado: PUT /user só troca o apelido, e o me diz cadastroBloqueado', async () => {
      const { representative, inscription } = await createPartnerPrepCourse();
      const [studentId] = await matricularEstudantes(
        representative.id,
        inscription.id,
        1,
      );
      const userId = await userDaMatricula(studentId);
      const antes = await userRepository.findOneBy({ id: userId });
      const token = await tokenDe(userId);

      await request(app.getHttpServer())
        .put('/user')
        .set({ Authorization: `Bearer ${token}` })
        .send({ nickname: 'Apelido Novo', firstName: 'Outro Nome' })
        .expect(200);
      const depois = await userRepository.findOneBy({ id: userId });
      expect(depois.nickname).toBe('Apelido Novo');
      expect(depois.firstName).toBe(antes.firstName);

      const { body: me } = await request(app.getHttpServer())
        .get('/user/me')
        .set({ Authorization: `Bearer ${token}` })
        .expect(200);
      expect(me.cadastroBloqueado).toBe(true);

      // a senha não é dado cadastral: continua livre com a matrícula ativa
      const tokenSenha = await jwtService.signAsync({
        user: { id: userId },
        typ: PropositoDoToken.redefinirSenha,
      });
      await request(app.getHttpServer())
        .patch('/user/reset')
        .set({ Authorization: `Bearer ${tokenSenha}` })
        .send({ password: 'SenhaNova#2026' })
        .expect(200);
      const comSenhaNova = await userRepository.findOneBy({ id: userId });
      expect(comSenhaNova.password).not.toBe(antes.password);
    }, 100000);

    it('sem matrícula ativa (só inscrito): o me diz que não está bloqueado', async () => {
      const { inscription } = await createPartnerPrepCourse();
      const { id: studentId } = await createStudent(inscription.id);
      const token = await tokenDe(await userDaMatricula(studentId));
      const { body: me } = await request(app.getHttpServer())
        .get('/user/me')
        .set({ Authorization: `Bearer ${token}` })
        .expect(200);
      expect(me.cadastroBloqueado).toBe(false);
    }, 100000);

    it('matrícula encerrada: o me deixa de dizer que está bloqueado', async () => {
      const { representative, inscription } = await createPartnerPrepCourse();
      const [studentId] = await matricularEstudantes(
        representative.id,
        inscription.id,
        1,
      );
      await dataSource.query(
        'UPDATE student_course SET applicationStatus = ? WHERE id = ?',
        [StatusApplication.EnrollmentClosed, studentId],
      );
      const token = await tokenDe(await userDaMatricula(studentId));
      const { body: me } = await request(app.getHttpServer())
        .get('/user/me')
        .set({ Authorization: `Bearer ${token}` })
        .expect(200);
      expect(me.cadastroBloqueado).toBe(false);
    }, 100000);

    const inscrever = async (
      userId: string,
      inscriptionId: string,
      extra: object = {},
    ) => {
      const dto = {
        ...createStudentCourseDTOInputFaker(userId, inscriptionId),
        ...extra,
      };
      const r = await request(app.getHttpServer())
        .post('/student-course')
        .send(dto)
        .set({ Authorization: `Bearer ${await tokenDe(userId)}` });
      return { dto, status: r.status, id: r.body.id as string };
    };
    const contaNova = async () =>
      (await userService.createUser(CreateUserDtoInputFaker())).id;
    const endereco = {
      street: 'Rua das Flores',
      number: 42,
      complement: 'Fundos',
      neighborhood: 'Centro',
      postalCode: '14400-000',
      city: 'Franca',
      state: 'SP',
    };

    it('⚠️ a inscrição grava só na matrícula: a conta não muda (073/04)', async () => {
      const { inscription } = await createPartnerPrepCourse();
      const userId = await contaNova();
      const antes = await userRepository.findOneBy({ id: userId });

      const { id, dto, status } = await inscrever(userId, inscription.id, {
        ...endereco,
        firstName: '  Bia  ',
        socialName: '',
      });
      expect(status).toBe(201);

      expect(await userRepository.findOneBy({ id: userId })).toEqual(antes);
      expect(await studentCourseRepository.findOneBy({ id })).toMatchObject({
        ...endereco,
        firstName: 'Bia',
        lastName: dto.lastName,
        socialName: null,
        useSocialName: false,
      });
    }, 100000);

    it.each(['firstName', 'lastName'])(
      'inscrição com %s em branco → 400',
      async (campo) => {
        const { inscription } = await createPartnerPrepCourse();
        const r = await inscrever(await contaNova(), inscription.id, {
          [campo]: '  ',
        });
        expect(r.status).toBe(400);
      },
      100000,
    );

    it('o formulário abre com a última inscrição; na primeira, só com o e-mail', async () => {
      const userId = await contaNova();
      const conta = await userRepository.findOneBy({ id: userId });
      const abrir = async (inscriptionId: string) =>
        (
          await request(app.getHttpServer())
            .get(`/student-course/get-user-info/${inscriptionId}`)
            .set({ Authorization: `Bearer ${await tokenDe(userId)}` })
            .expect(200)
        ).body;

      const primeiro = await createPartnerPrepCourse();
      // nada do que está na conta (nome, telefone, nascimento) vai junto
      expect(await abrir(primeiro.inscription.id)).toEqual({
        id: userId,
        email: conta.email,
      });

      const antiga = await inscrever(userId, primeiro.inscription.id);
      await dataSource.query(
        'UPDATE student_course SET created_at = DATE_SUB(created_at, INTERVAL 1 DAY) WHERE id = ?',
        [antiga.id],
      );
      const segundo = await createPartnerPrepCourse();
      const { dto } = await inscrever(userId, segundo.inscription.id, {
        ...endereco,
        socialName: 'João',
      });

      const terceiro = await createPartnerPrepCourse();
      const corpo = await abrir(terceiro.inscription.id);
      expect(corpo).toMatchObject({
        ...endereco,
        id: userId,
        email: conta.email,
        firstName: dto.firstName,
        lastName: dto.lastName,
        socialName: 'João',
        whatsapp: dto.whatsapp,
      });
      expect(new Date(corpo.birthday).toDateString()).toBe(
        new Date(dto.birthday).toDateString(),
      );
      expect(corpo.cpf).toBeUndefined();
    }, 100000);

    it('lista, detalhes e exportação leem o endereço da matrícula, sem telefone da conta nem gênero', async () => {
      const { representative, inscription } = await createPartnerPrepCourse();
      const [studentId] = await matricularEstudantes(
        representative.id,
        inscription.id,
        1,
      );
      await dataSource
        .getRepository('StudentCourse')
        .update(studentId, endereco);
      const token = await tokenDe(representative.id);
      const emPortugues = {
        rua: endereco.street,
        numero: endereco.number,
        complemento: endereco.complement,
        bairro: endereco.neighborhood,
        CEP: endereco.postalCode,
        cidade: endereco.city,
        estado: endereco.state,
      };

      const [inscrito] = await inscriptionCourseService.getSubscribers(
        inscription.id,
      );
      const detalhes = await studentCourseService.getStudentDetails(
        studentId,
        representative.id,
      );
      const propria = await studentCourseService.getOwnRegistrationDetails(
        studentId,
        await userDaMatricula(studentId),
      );
      for (const visto of [inscrito, detalhes, propria]) {
        expect(visto).toMatchObject(emPortugues);
        expect(visto).not.toHaveProperty('telefone');
        expect(visto).not.toHaveProperty('genero');
      }

      const { rows } = await baixarExportacao(
        token,
        '?columns=street,number,complement,neighborhood,postalCode,city,state',
      );
      expect(rows[0].slice(1).map(String)).toEqual(
        Object.values(endereco).map(String),
      );
      for (const coluna of ['phone', 'gender']) {
        await request(app.getHttpServer())
          .get(`/student-course/enrolled/export?columns=${coluna}`)
          .set({ Authorization: `Bearer ${token}` })
          .expect(400);
      }
    }, 100000);

    it('migration: a matrícula antiga recebe o endereço da conta', async () => {
      const { inscription } = await createPartnerPrepCourse();
      const { id: studentId } = await createStudent(inscription.id);
      const userId = await userDaMatricula(studentId);
      await dataSource.getRepository('User').update(userId, endereco);

      const sqls: string[] = [];
      await new StudentCourseAddress1798404169567().up({
        query: async (sql: string) => sqls.push(sql),
      } as unknown as QueryRunner);
      await dataSource.query(
        `${sqls.find((q) => q.startsWith('UPDATE'))} WHERE sc.id = ?`,
        [studentId],
      );
      expect(
        await studentCourseRepository.findOneBy({ id: studentId }),
      ).toMatchObject(endereco);
    }, 100000);

    it('inscrição nova com matrícula ativa: a matrícula nova tem os dados do formulário e o User não muda', async () => {
      const { representative, inscription } = await createPartnerPrepCourse();
      const [studentId] = await matricularEstudantes(
        representative.id,
        inscription.id,
        1,
      );
      const userId = await userDaMatricula(studentId);
      const antes = await userRepository.findOneBy({ id: userId });

      // processo seletivo do ano seguinte, em outro cursinho
      const outro = await createPartnerPrepCourse();
      const dto = {
        ...createStudentCourseDTOInputFaker(userId, outro.inscription.id),
        firstName: 'Nome Do Formulario',
        lastName: 'Sobrenome Do Formulario',
      };
      const res = await request(app.getHttpServer())
        .post('/student-course')
        .send(dto)
        .set({ Authorization: `Bearer ${await tokenDe(userId)}` })
        .expect(201);

      const depois = await userRepository.findOneBy({ id: userId });
      expect(depois.firstName).toBe(antes.firstName);
      expect(depois.lastName).toBe(antes.lastName);
      const [nova] = await dataSource.query(
        'SELECT first_name, last_name FROM student_course WHERE id = ?',
        [res.body.id],
      );
      expect(nova).toEqual({
        first_name: 'Nome Do Formulario',
        last_name: 'Sobrenome Do Formulario',
      });
    }, 100000);
  });
});
