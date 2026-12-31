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
import { criarCursinhoComRepresentante } from './utils/cursinho';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const sharp = require('sharp');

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

  const perfilBase = () =>
    roleService.create({
      name: `Base ${Date.now()}-${Math.random()}`,
      base: true,
    } as CreateRoleDtoInput);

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
      representativeEmail: CreateUserDtoInputFaker().email,
      roleIds: [(await perfilBase()).id],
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
      representativeEmail: CreateUserDtoInputFaker().email,
      roleIds: [(await perfilBase()).id],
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

  it('⚠️ pela conta, sem convite (corpo antigo) → 400, e o cursinho não é criado', async () => {
    const { representative, token } = await createPartnerPrepCourse();
    const geo = await geoService.create(CreateGeoDTOInputFaker());
    const { body } = await request(app.getHttpServer())
      .post('/partner-prep-course')
      .set({ Authorization: `Bearer ${token}` })
      .send({ geoId: geo.id, representative: representative.id, force: true })
      .expect(400);
    expect(body.message).toContain('Informe um email válido');
    expect(
      await dataSource.query(
        'SELECT id FROM partner_prep_course WHERE geo_id = ?',
        [geo.id],
      ),
    ).toEqual([]);
  }, 30000);

  describe('logomarca (tickets/086)', () => {
    const imagem = (cor: string, formato = 'png'): Promise<Buffer> =>
      sharp({
        create: { width: 300, height: 300, channels: 3, background: cor },
      })
        .toFormat(formato)
        .toBuffer();

    const enviar = (id: string, token: string) =>
      request(app.getHttpServer())
        .post(`/partner-prep-course/logo/${id}`)
        .set({ Authorization: `Bearer ${token}` });

    const gravado = async (id: string) =>
      (
        await dataSource.query(
          'SELECT logo, thumbnail FROM partner_prep_course WHERE id = ?',
          [id],
        )
      )[0];

    it('⚠️ imagem de verdade → 201 com a miniatura, e grava as duas', async () => {
      const { partnerPrepCourse, token } = await createPartnerPrepCourse();
      const { text } = await enviar(partnerPrepCourse.id, token)
        .attach('logo', await imagem('red'), 'logo.png')
        .expect(201);

      const { logo, thumbnail } = await gravado(partnerPrepCourse.id);
      expect(logo).toBe('hashKeyFile');
      expect(text).toBe(
        `data:image/webp;base64,${thumbnail.toString('base64')}`,
      );
      expect((await sharp(thumbnail).metadata()).format).toBe('webp');
    }, 30000);

    it('⚠️ WebP é guardado como PNG: a declaração de matrícula não lê WebP', async () => {
      const { partnerPrepCourse, token } = await createPartnerPrepCourse();
      const uploadFile = jest.spyOn(blobService, 'uploadFile');
      uploadFile.mockClear();

      await enviar(partnerPrepCourse.id, token)
        .attach('logo', await imagem('red', 'webp'), 'logo.webp')
        .expect(201);

      expect(uploadFile).toHaveBeenCalledTimes(1);
      const [arquivo] = uploadFile.mock.calls[0];
      expect(arquivo).toMatchObject({
        originalname: 'logo.png',
        mimetype: 'image/png',
      });
      expect((await sharp(arquivo.buffer).metadata()).format).toBe('png');
    }, 30000);

    it('⚠️ a logo nova aparece na hora, sem esperar o cache (1 dia no cursinho, 7 semanas na home)', async () => {
      const { partnerPrepCourse, token } = await createPartnerPrepCourse();
      const { id } = partnerPrepCourse;
      const trocar = async (cor: string) =>
        enviar(id, token)
          .attach('logo', await imagem(cor), 'logo.png')
          .expect(201);
      // A rota manda JSON com o Content-Type da imagem: o supertest dá um Buffer.
      const daRota = async () => {
        const { body } = await request(app.getHttpServer())
          .get(`/partner-prep-course/logo/${id}`)
          .set({ Authorization: `Bearer ${token}` })
          .expect(200);
        return JSON.parse(body.toString()).buffer;
      };
      const daHome = async () => {
        const { text } = await request(app.getHttpServer())
          .get('/partner-prep-course/logos')
          .expect(200);
        return ['antiga', 'nova'].filter((l) => text.includes(`base64,${l}`));
      };

      let conteudo = 'antiga';
      const getFile = jest.spyOn(blobService, 'getFile');
      const original = getFile.getMockImplementation();
      getFile.mockImplementation(async (chave, bucket) =>
        chave === 'termo_template.docx'
          ? original(chave, bucket)
          : { buffer: conteudo, contentType: 'image/png' },
      );
      try {
        await trocar('red');
        expect([await daRota(), await daHome()]).toEqual([
          'antiga',
          ['antiga'],
        ]);
        conteudo = 'nova';
        expect([await daRota(), await daHome()]).toEqual([
          'antiga',
          ['antiga'],
        ]);

        await trocar('blue');
        expect([await daRota(), await daHome()]).toEqual(['nova', ['nova']]);
      } finally {
        getFile.mockImplementation(original);
      }
    }, 30000);

    it('⚠️ sem permissão → 403; cursinho inexistente → 404; nada é guardado', async () => {
      const { partnerPrepCourse, token } = await createPartnerPrepCourse();
      const dto = CreateUserDtoInputFaker();
      await userService.create(dto);
      const comum = await userRepository.findOneBy({ email: dto.email });
      const tokenComum = await jwtService.signAsync(
        { user: { id: comum.id } },
        { expiresIn: '2h' },
      );
      const uploadFile = jest.spyOn(blobService, 'uploadFile');
      uploadFile.mockClear();

      await enviar(partnerPrepCourse.id, tokenComum)
        .attach('logo', await imagem('red'), 'logo.png')
        .expect(403);
      await enviar('00000000-0000-4000-8000-000000000000', token)
        .attach('logo', await imagem('red'), 'logo.png')
        .expect(404);

      expect(uploadFile).not.toHaveBeenCalled();
    }, 30000);

    it.each([
      ['arquivo que não é imagem', Buffer.from('não é imagem'), 'ler a imagem'],
      ['arquivo vazio', Buffer.alloc(0), 'Envie uma imagem'],
      ['sem arquivo', null, 'Envie uma imagem'],
    ])(
      '%s → 400, sem guardar nada',
      async (_caso, conteudo, mensagem) => {
        const { partnerPrepCourse, token } = await createPartnerPrepCourse();
        const antes = await gravado(partnerPrepCourse.id);
        const uploadFile = jest.spyOn(blobService, 'uploadFile');
        uploadFile.mockClear();

        const envio = enviar(partnerPrepCourse.id, token);
        if (conteudo) envio.attach('logo', conteudo, 'logo.png');
        const { body } = await envio.expect(400);

        expect(body.message).toContain(mensagem);
        expect(uploadFile).not.toHaveBeenCalled();
        expect(await gravado(partnerPrepCourse.id)).toEqual(antes);
      },
      30000,
    );
  });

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
        .send({
          representative: representative.id,
          roleIds: [(await perfilBase()).id],
        })
        .expect(200);
      const { body } = await buscar(`/partner-prep-course/${id}`, token);
      expect(body.representative).toMatchObject({
        id: representative.id,
        email: representative.email,
      });
    }, 30000);
  });
});
