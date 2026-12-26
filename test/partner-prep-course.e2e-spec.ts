import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import { AppModule } from 'src/app.module';
import { RoleSeedService } from 'src/db/seeds/1-role.seed';
import { RoleUpdateAdminSeedService } from 'src/db/seeds/2-role-update-admin.seed';
import { GeoRepository } from 'src/modules/geo/geo.repository';
import { GeoService } from 'src/modules/geo/geo.service';
import { LogGeoRepository } from 'src/modules/geo/log-geo/log-geo.repository';
import { Collaborator } from 'src/modules/prepCourse/collaborator/collaborator.entity';
import { InscriptionCourseService } from 'src/modules/prepCourse/InscriptionCourse/inscription-course.service';
import { PartnerPrepCourseDtoInput } from 'src/modules/prepCourse/partnerPrepCourse/dtos/create-partner-prep-course.input.dto';
import { LogPartnerRepository } from 'src/modules/prepCourse/partnerPrepCourse/log-partner/log-partner.repository';
import { PartnerPrepCourseService } from 'src/modules/prepCourse/partnerPrepCourse/partner-prep-course.service';
import { StatusApplication } from 'src/modules/prepCourse/studentCourse/enums/stastusApplication';
import { StudentCourse } from 'src/modules/prepCourse/studentCourse/student-course.entity';
import { CreateRoleDtoInput } from 'src/modules/role/dto/create-role.dto';
import { Role } from 'src/modules/role/role.entity';
import { RoleService } from 'src/modules/role/role.service';
import { UserRepository } from 'src/modules/user/user.repository';
import { UserService } from 'src/modules/user/user.service';
import { FormService } from 'src/modules/vcnafacul-form/form/form.service';
import { SubmissionService } from 'src/modules/vcnafacul-form/submission/submission.service';
import { JwtAuthGuard } from 'src/shared/guards/jwt-auth.guard';
import { BlobService } from 'src/shared/services/blob/blob-service';
import { EmailService } from 'src/shared/services/email/email.service';
import { DiscordWebhook } from 'src/shared/services/webhooks/discord';
import * as request from 'supertest';
import { DataSource } from 'typeorm';
import { CreateGeoDTOInputFaker } from './faker/create-geo.dto.input.faker';
import { CreateInscriptionCourseDTOInputFaker } from './faker/create-inscription-course.dto.faker';
import { CreateUserDtoInputFaker } from './faker/create-user.dto.input.faker';
import { DADOS_DO_COLABORADOR } from './utils/colaborador';
import createFakeDocxBase64 from './utils/createFakeDocxBase64';
import { createNestAppTest } from './utils/createNestAppTest';
import { atualizarComPerfil } from './utils/gravacao-dupla';

// Mock the EmailService globally
jest.mock('src/shared/services/email/email.service');
jest.mock('src/shared/services/blob/blob-service.ts');
jest.mock('src/shared/services/webhooks/discord.ts');

describe('PartnerPrepCourse (e2e)', () => {
  let app: INestApplication;
  let userService: UserService;
  let userRepository: UserRepository;
  let geoService: GeoService;
  let emailService: EmailService;
  let roleSeedService: RoleSeedService;
  let roleUpdateAdminSeedService: RoleUpdateAdminSeedService;
  let jwtService: JwtService;
  let roleService: RoleService;
  let partnerPrepCourseService: PartnerPrepCourseService;
  let inscriptionCourseService: InscriptionCourseService;
  let blobService: BlobService;
  let submissionService: SubmissionService;
  let logPartnerRepository: LogPartnerRepository;
  let logGeoRepository: LogGeoRepository;
  let geoRepository: GeoRepository;
  let dataSource: DataSource;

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
      .overrideGuard(JwtAuthGuard) // Aqui estamos substituindo o guard por um mock
      .useValue({
        canActivate: jest.fn(() => true),
      })
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .compile();

    app = createNestAppTest(moduleFixture);
    userService = moduleFixture.get<UserService>(UserService);
    userRepository = moduleFixture.get<UserRepository>(UserRepository);
    geoService = moduleFixture.get<GeoService>(GeoService);
    emailService = moduleFixture.get<EmailService>(EmailService);
    roleSeedService = moduleFixture.get<RoleSeedService>(RoleSeedService);
    roleUpdateAdminSeedService = moduleFixture.get<RoleUpdateAdminSeedService>(
      RoleUpdateAdminSeedService,
    );
    jwtService = moduleFixture.get<JwtService>(JwtService);
    roleService = moduleFixture.get<RoleService>(RoleService);
    partnerPrepCourseService = moduleFixture.get<PartnerPrepCourseService>(
      PartnerPrepCourseService,
    );
    inscriptionCourseService = moduleFixture.get<InscriptionCourseService>(
      InscriptionCourseService,
    );
    blobService = moduleFixture.get<BlobService>('BlobService');
    submissionService = moduleFixture.get<SubmissionService>(SubmissionService);

    logPartnerRepository =
      moduleFixture.get<LogPartnerRepository>(LogPartnerRepository);
    logGeoRepository = moduleFixture.get<LogGeoRepository>(LogGeoRepository);
    geoRepository = moduleFixture.get<GeoRepository>(GeoRepository);
    dataSource = moduleFixture.get<DataSource>(DataSource);

    // Mock do geoService.create para evitar operações de email e log
    jest.spyOn(geoService, 'create').mockImplementation(async (dto) => {
      return await geoRepository.create(geoService['convertDtoToDomain'](dto));
    });

    jest
      .spyOn(logPartnerRepository, 'create')
      .mockImplementation(async () => ({}) as any);

    jest
      .spyOn(logGeoRepository, 'create')
      .mockImplementation(async () => ({}) as any);

    jest
      .spyOn(emailService, 'sendCreateUser')
      .mockImplementation(async () => {});

    jest.spyOn(emailService, 'sendEmailGeo').mockImplementation(async () => {});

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
      .spyOn(submissionService, 'createSubmission')
      .mockImplementation(async () => 'hashKeyFile');

    await app.init();
    await roleSeedService.seed();
    await roleUpdateAdminSeedService.seed();
  });

  afterAll(async () => {
    if (app) await app.close();
  }, 30000);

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

    const partnerPrepCourse = await partnerPrepCourseService.create(
      {
        geoId: geo.id,
        representative: representative.id,
      },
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

  it('should create a new PartnerPrepCourse', async () => {
    const geoDto = CreateGeoDTOInputFaker();
    const geo = await geoService.create(geoDto);

    const userDto = CreateUserDtoInputFaker();
    await userService.create(userDto);
    const user = await userRepository.findOneBy({ email: userDto.email });

    let role: Role = null;
    role = await roleService.findOneBy({ name: 'custom_role' });
    if (!role) {
      const newRole = new CreateRoleDtoInput();
      newRole.name = 'custom_role';
      newRole.alterarPermissao = true;
      role = await roleService.create(newRole);
    }

    await atualizarComPerfil(userRepository, user, role);

    const dto: PartnerPrepCourseDtoInput = {
      geoId: geo.id,
      representative: user.id,
    };

    const token = await jwtService.signAsync(
      { user: { id: user.id } },
      { expiresIn: '2h' },
    );

    return await request(app.getHttpServer())
      .post('/partner-prep-course')
      .set({
        Authorization: `Bearer ${token}`,
        'content-type': 'application/json',
      })
      .send(dto)
      .expect(201);
  }, 30000);

  it('should not create a new PartnerPrepCourse because already exists', async () => {
    const { representative, partnerPrepCourse } =
      await createPartnerPrepCourse();

    const dto: PartnerPrepCourseDtoInput = {
      geoId: partnerPrepCourse.geo.id,
      representative: representative.id,
    };

    const token = await jwtService.signAsync(
      { user: { id: representative.id } },
      { expiresIn: '2h' },
    );

    return await request(app.getHttpServer())
      .post('/partner-prep-course')
      .set({
        Authorization: `Bearer ${token}`,
        'content-type': 'application/json',
      })
      .send(dto)
      .expect(409)
      .expect((res) => {
        expect(res.body).toHaveProperty('message');
        expect(res.body.message).toBe('Cursinho parceiro já existe');
      });
  }, 30000);

  it('should not create a new PartnerPrepCourse without representative', async () => {
    const { representative, partnerPrepCourse } =
      await createPartnerPrepCourse();

    const dto: PartnerPrepCourseDtoInput = {
      geoId: partnerPrepCourse.geo.id,
      representative: 'hash-not-exist',
    };

    const token = await jwtService.signAsync(
      { user: { id: representative.id } },
      { expiresIn: '2h' },
    );

    return await request(app.getHttpServer())
      .post('/partner-prep-course')
      .send(dto)
      .set({
        Authorization: `Bearer ${token}`,
      })
      .expect(400)
      .expect((res) => {
        expect(res.body).toHaveProperty('message');
        expect(res.body.message[0]).toBe('Usuário não encontrado');
      });
  }, 30000);

  describe('contagem de estudantes e membros', () => {
    async function criarEstudante(
      cursinhoId: string,
      inscriptionId: string,
      applicationStatus: StatusApplication,
      opcoes: { userId?: string; deletedAt?: Date } = {},
    ) {
      const userId = opcoes.userId ?? (await createUserRepresentative()).id;
      const repo = dataSource.getRepository(StudentCourse);
      await repo.save(
        repo.create({
          userId,
          firstName: 'Aluno',
          lastName: 'Teste',
          birthday: new Date('2000-01-01'),
          cpf: '00000000000',
          email: `aluno-${Date.now()}-${Math.random()}@example.com`,
          applicationStatus,
          deletedAt: opcoes.deletedAt,
          partnerPrepCourse: { id: cursinhoId },
          inscriptionCourse: { id: inscriptionId },
        }),
      );
      return userId;
    }

    async function criarColaborador(cursinhoId: string, actived: boolean) {
      const user = await createUserRepresentative();
      const repo = dataSource.getRepository(Collaborator);
      await repo.save(
        repo.create({
          ...DADOS_DO_COLABORADOR,
          user,
          actived,
          partnerPrepCourse: { id: cursinhoId },
        }),
      );
    }

    it('conta só matriculados (um por usuário) e colaboradores ativos', async () => {
      const { partnerPrepCourse, inscription, token } =
        await createPartnerPrepCourse();
      const cursinhoId = partnerPrepCourse.id;

      // Estudantes: 2 matriculados distintos. O mesmo usuário matriculado
      // duas vezes conta uma; demais status e apagados não contam.
      const repetido = await criarEstudante(
        cursinhoId,
        inscription.id,
        StatusApplication.Enrolled,
      );
      await criarEstudante(
        cursinhoId,
        inscription.id,
        StatusApplication.Enrolled,
        {
          userId: repetido,
        },
      );
      await criarEstudante(
        cursinhoId,
        inscription.id,
        StatusApplication.Enrolled,
      );
      await criarEstudante(
        cursinhoId,
        inscription.id,
        StatusApplication.UnderReview,
      );
      await criarEstudante(
        cursinhoId,
        inscription.id,
        StatusApplication.Rejected,
      );
      await criarEstudante(
        cursinhoId,
        inscription.id,
        StatusApplication.EnrollmentCancelled,
      );
      await criarEstudante(
        cursinhoId,
        inscription.id,
        StatusApplication.Enrolled,
        {
          deletedAt: new Date(),
        },
      );

      // Membros: o representante (criado com o cursinho) + 1 ativo; inativo não conta.
      await criarColaborador(cursinhoId, true);
      await criarColaborador(cursinhoId, false);

      const lista = await request(app.getHttpServer())
        .get('/partner-prep-course?page=1&limit=1000')
        .set({ Authorization: `Bearer ${token}` })
        .expect(200);
      const naLista = lista.body.data.find((c) => c.id === cursinhoId);
      expect(naLista).toMatchObject({ numberStudents: 2, numberMembers: 2 });

      const detalhe = await request(app.getHttpServer())
        .get(`/partner-prep-course/${cursinhoId}`)
        .set({ Authorization: `Bearer ${token}` })
        .expect(200);
      expect(detalhe.body).toMatchObject({
        numberStudents: 2,
        numberMembers: 2,
      });
    }, 30000);

    it('cursinho sem estudantes devolve zero, não undefined', async () => {
      const { partnerPrepCourse, token } = await createPartnerPrepCourse();

      const detalhe = await request(app.getHttpServer())
        .get(`/partner-prep-course/${partnerPrepCourse.id}`)
        .set({ Authorization: `Bearer ${token}` })
        .expect(200);
      expect(detalhe.body).toMatchObject({
        numberStudents: 0,
        numberMembers: 1,
      });
    }, 30000);
  });

  describe('cursinho sem representante (tickets/075 01)', () => {
    const semRepresentante = async () => {
      const { partnerPrepCourse, representative, token } =
        await createPartnerPrepCourse();
      await dataSource.query(
        'UPDATE partner_prep_course SET representative = NULL WHERE id = ?',
        [partnerPrepCourse.id],
      );
      return { id: partnerPrepCourse.id, representative, token };
    };
    const buscar = (rota: string, token: string) =>
      request(app.getHttpServer())
        .get(rota)
        .set({ Authorization: `Bearer ${token}` })
        .expect(200);

    it('aparece na lista ao lado de um com representante, e abre o detalhe', async () => {
      const outro = await createPartnerPrepCourse();
      const { id, token } = await semRepresentante();

      const { body: lista } = await buscar(
        '/partner-prep-course?page=1&limit=100',
        token,
      );
      const daLista = (cursinhoId: string) =>
        lista.data.find((c: { id: string }) => c.id === cursinhoId);
      expect(daLista(id)).toMatchObject({ id, representative: null });
      expect(daLista(outro.partnerPrepCourse.id).representative).toMatchObject({
        id: outro.representative.id,
        email: outro.representative.email,
        name: expect.any(String),
      });

      const { body: detalhe } = await buscar(
        `/partner-prep-course/${id}`,
        token,
      );
      expect(detalhe).toMatchObject({ id, representative: null });
      expect(detalhe.geo.name).toBeTruthy();
    }, 30000);

    it('definir o representante depois volta a mostrá-lo', async () => {
      const { id, representative, token } = await semRepresentante();
      await request(app.getHttpServer())
        .put(`/partner-prep-course/representative/${id}`)
        .set({ Authorization: `Bearer ${token}` })
        .send({ representative: representative.id })
        .expect(200);
      const { body } = await buscar(`/partner-prep-course/${id}`, token);
      expect(body.representative).toMatchObject({
        id: representative.id,
        email: representative.email,
      });
    }, 30000);
  });
});
