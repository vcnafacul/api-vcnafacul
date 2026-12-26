import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import { randomUUID } from 'crypto';
import { AppModule } from 'src/app.module';
import { RoleSeedService } from 'src/db/seeds/1-role.seed';
import { RoleUpdateAdminSeedService } from 'src/db/seeds/2-role-update-admin.seed';
import { ChatService } from 'src/modules/chat/chat.service';
import { GeoRepository } from 'src/modules/geo/geo.repository';
import { GeoService } from 'src/modules/geo/geo.service';
import { LogGeoRepository } from 'src/modules/geo/log-geo/log-geo.repository';
import { EscopoDaFrequencia } from 'src/modules/prepCourse/attendance/escopo/escopo-da-frequencia.service';
import { CollaboratorRepository } from 'src/modules/prepCourse/collaborator/collaborator.repository';
import { InscriptionCourseRepository } from 'src/modules/prepCourse/InscriptionCourse/inscription-course.repository';
import { ClassService } from 'src/modules/prepCourse/class/class.service';
import { StudentCourseService } from 'src/modules/prepCourse/studentCourse/student-course.service';
import { cursinhoDoColaboradorAtivo } from 'src/modules/prepCourse/partnerPrepCourse/cursinho-do-colaborador-ativo';
import { PartnerPrepCourseService } from 'src/modules/prepCourse/partnerPrepCourse/partner-prep-course.service';
import { Permissions } from 'src/modules/role/permissions/permissions';
import { Role } from 'src/modules/role/role.entity';
import { RoleService } from 'src/modules/role/role.service';
import { ResumoDoUsuarioService } from 'src/modules/user/resumo/resumo-do-usuario.service';
import { UserRepository } from 'src/modules/user/user.repository';
import { UserService } from 'src/modules/user/user.service';
import { FormService } from 'src/modules/vcnafacul-form/form/form.service';
import { EmailService } from 'src/shared/services/email/email.service';
import { DiscordWebhook } from 'src/shared/services/webhooks/discord';
import * as request from 'supertest';
import { DataSource } from 'typeorm';
import { CreateGeoDTOInputFaker } from './faker/create-geo.dto.input.faker';
import { CreateUserDtoInputFaker } from './faker/create-user.dto.input.faker';
import { inserirColaborador } from './utils/colaborador';
import { createNestAppTest } from './utils/createNestAppTest';
import { atualizarComPerfil } from './utils/gravacao-dupla';

jest.mock('src/shared/services/email/email.service');
jest.mock('src/shared/services/blob/blob-service.ts');
jest.mock('src/shared/services/webhooks/discord.ts');

const INDICE = 'UQ_collaborator_nao_excluido_por_usuario';

/**
 * tickets/077 01 — quem está logado é do cursinho em que está **ativo**.
 *
 * Com um vínculo inativo em A e um ativo em B, a busca que não olhava
 * `actived` podia devolver o A: a pessoa veria dados do cursinho errado.
 */
describe('O cursinho vem do vínculo ativo (e2e)', () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let jwtService: JwtService;
  let userService: UserService;
  let userRepository: UserRepository;
  let roleService: RoleService;
  let geoService: GeoService;
  let cursinhos: PartnerPrepCourseService;
  let indiceRemovido = false;
  const criados: string[] = [];

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
      providers: [EmailService, ConfigService],
    })
      .overrideProvider(DiscordWebhook)
      .useValue({ sendMessage: jest.fn() })
      .overrideProvider(FormService)
      .useValue({ createPartnerForm: jest.fn(), hasActiveForm: jest.fn() })
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .compile();

    app = createNestAppTest(moduleFixture);
    dataSource = moduleFixture.get(DataSource);
    jwtService = moduleFixture.get(JwtService);
    userService = moduleFixture.get(UserService);
    userRepository = moduleFixture.get(UserRepository);
    roleService = moduleFixture.get(RoleService);
    geoService = moduleFixture.get(GeoService);
    cursinhos = moduleFixture.get(PartnerPrepCourseService);
    const geoRepository = moduleFixture.get(GeoRepository);

    jest
      .spyOn(geoService, 'create')
      .mockImplementation(async (dto) =>
        geoRepository.create(geoService['convertDtoToDomain'](dto)),
      );
    jest
      .spyOn(moduleFixture.get(LogGeoRepository), 'create')
      .mockImplementation(async () => ({}) as any);
    const email = moduleFixture.get(EmailService);
    jest.spyOn(email, 'sendCreateUser').mockImplementation(async () => {});
    jest.spyOn(email, 'sendEmailGeo').mockImplementation(async () => {});

    await app.init();
    await moduleFixture.get(RoleSeedService).seed();
    await moduleFixture.get(RoleUpdateAdminSeedService).seed();

    // ⚠️ Até o 077/02 o índice proíbe o segundo vínculo; aqui ele sai e volta
    await dataSource.query(`DROP INDEX ${INDICE} ON collaborators`);
    indiceRemovido = true;
  });

  afterAll(async () => {
    if (criados.length) {
      await dataSource.query('DELETE FROM collaborators WHERE id IN (?)', [
        criados,
      ]);
    }
    if (indiceRemovido) {
      await dataSource.query(
        `CREATE UNIQUE INDEX ${INDICE} ON collaborators (active_user_id)`,
      );
    }
    if (app) await app.close();
  }, 30000);

  const novoUsuario = async () => {
    const dto = CreateUserDtoInputFaker();
    await userService.create(dto);
    return userRepository.findOneBy({ email: dto.email });
  };

  const novoCursinho = async () => {
    const dono = await novoUsuario();
    await atualizarComPerfil(
      userRepository,
      dono,
      await roleService.findOneBy({ name: 'admin' }),
    );
    const geo = await geoService.create(CreateGeoDTOInputFaker());
    const { id } = await cursinhos.create(
      { geoId: geo.id, representative: dono.id },
      dono.id,
    );
    const [turma, processo] = [randomUUID(), randomUUID()];
    await dataSource.query(
      'INSERT INTO classes (id, name, partner_prep_course_id) VALUES (?, ?, ?)',
      [turma, 'Turma', id],
    );
    await dataSource.query(
      `INSERT INTO inscription_course
         (id, name, start_date, end_date, expected_opening, partner_prep_course_id)
       VALUES (?, 'Processo', NOW(), NOW(), 1, ?)`,
      [processo, id],
    );
    return { id, dono, turma, processo };
  };

  const vinculo = async (
    userId: string,
    cursinhoId: string,
    ativo: boolean,
    criadoEm: string,
  ) => {
    const id = await inserirColaborador(dataSource, {
      userId,
      cursinhoId,
      ativo,
    });
    criados.push(id);
    await dataSource.query(
      'UPDATE collaborators SET created_at = ?, description = ? WHERE id = ?',
      [criadoEm, ativo ? 'ativo' : 'inativo', id],
    );
    return id;
  };

  const chamar = async (
    metodo: 'get' | 'put',
    rota: string,
    userId: string,
    corpo?: object,
  ) => {
    const token = await jwtService.signAsync({ user: { id: userId } });
    return request(app.getHttpServer())
      [metodo](rota)
      .set({ Authorization: `Bearer ${token}` })
      .send(corpo);
  };

  /** Perfil de plataforma com tudo, inclusive `gerenciarEstudantes`. */
  const comoAdmin = async (userId: string) =>
    atualizarComPerfil(
      userRepository,
      await userRepository.findOneBy({ id: userId }),
      await roleService.findOneBy({ name: 'admin' }),
    );

  const SEM_PERMISSAO = 'Você não tem permissão para acessar esta declaração';
  const PASSOU_DA_PERMISSAO = 'Apenas estudantes matriculados';

  /** Aluno ainda não matriculado: quem tem acesso para na checagem seguinte. */
  const pedirDeclaracao = (userId: string, cursinhoId: string) => {
    const service = app.get(StudentCourseService);
    // a instância do service: o repositório é declarado em mais de um módulo
    jest
      .spyOn(service['repository'], 'findOneForCertificate')
      .mockResolvedValueOnce({
        userId: 'outra-pessoa',
        partnerPrepCourse: { id: cursinhoId },
      } as any);
    return service.generateEnrollmentCertificate('aluno', userId);
  };

  describe.each([
    ['inativo mais antigo', '2026-01-01', '2026-02-01'],
    ['inativo mais novo', '2026-02-01', '2026-01-01'],
  ])('inativo em A, ativo em B (%s)', (_nome, inativoEm, ativoEm) => {
    let a: Awaited<ReturnType<typeof novoCursinho>>;
    let b: Awaited<ReturnType<typeof novoCursinho>>;
    let userId: string;

    beforeAll(async () => {
      a = await novoCursinho();
      b = await novoCursinho();
      userId = (await novoUsuario()).id;
      const emA = () => vinculo(userId, a.id, false, inativoEm);
      const emB = () => vinculo(userId, b.id, true, ativoEm);
      // grava na ordem das datas
      for (const criar of inativoEm < ativoEm ? [emA, emB] : [emB, emA]) {
        await criar();
      }
    }, 30000);

    it('turmas, períodos, inscrições e convites: o cursinho é B', async () => {
      expect((await cursinhos.getByUserId(userId)).id).toBe(b.id);
    });

    it('frequência: a turma de B sim, a de A não', async () => {
      const escopo = app.get(EscopoDaFrequencia);
      await expect(escopo.turma(b.turma, userId)).resolves.toBeUndefined();
      await expect(escopo.turma(a.turma, userId)).rejects.toThrow(
        'Turma não encontrada',
      );
    });

    it('processo seletivo: o de B sim, o de A não', async () => {
      const repo = app.get(InscriptionCourseRepository);
      expect(await repo.ehDoCursinhoDe(b.processo, userId)).toBe(true);
      expect(await repo.ehDoCursinhoDe(a.processo, userId)).toBe(false);
    });

    it('chat e página do cursinho: B', async () => {
      expect(await app.get(ChatService).getCallerPartnerPrepId(userId)).toEqual(
        { partnerPrepId: b.id },
      );
      const cursinho = await cursinhoDoColaboradorAtivo(
        app.get(CollaboratorRepository),
        userId,
        'sem cursinho',
      );
      expect(cursinho.id).toBe(b.id);
    });

    it('/user/me: os dados do vínculo ativo, com o telefone', async () => {
      const { body } = await chamar('get', '/user/me', userId);
      expect(body).toMatchObject({
        collaborator: true,
        collaboratorDescription: 'ativo',
        dadosDoColaborador: { ativo: true, phone: expect.any(String) },
      });
    });

    it('resumo do usuário (admin): prefere o ativo', async () => {
      const r = await app.get(ResumoDoUsuarioService).resumo(userId);
      expect(r.colaborador).toMatchObject({
        ativo: true,
        cursinho: { id: b.id },
      });
    });

    it('⚠️ alvo: cada gestor alcança o vínculo com o próprio cursinho', async () => {
      await expect(
        cursinhos.atribuirFuncao(b.dono.id, userId, []),
      ).resolves.toBeDefined();
      await expect(
        cursinhos.atribuirFuncao(a.dono.id, userId, []),
      ).rejects.toThrow('está inativo');
    });

    it('⚠️ a permissão que vem de B não traz os e-mails de inscrição de A', async () => {
      await comoAdmin(userId);
      const avisados = async (cursinhoId: string) =>
        (
          await app
            .get(CollaboratorRepository)
            .findCollaboratorsByPermission(
              Permissions.gerenciarProcessoSeletivo,
              cursinhoId,
            )
        ).map((c) => c.user.id);
      expect(await avisados(b.id)).toContain(userId);
      expect(await avisados(a.id)).toEqual([a.dono.id]);
    });

    it('⚠️ declaração de matrícula: a do aluno de B sim, a do aluno de A não', async () => {
      await comoAdmin(userId);
      await expect(pedirDeclaracao(userId, b.id)).rejects.toThrow(
        PASSOU_DA_PERMISSAO,
      );
      await expect(pedirDeclaracao(userId, a.id)).rejects.toThrow(
        SEM_PERMISSAO,
      );
    });
  });

  it('⚠️ ativo só em B: o gestor de A não atribui função', async () => {
    const [a, b] = [await novoCursinho(), await novoCursinho()];
    const { id } = await novoUsuario();
    await vinculo(id, b.id, true, '2026-01-01');
    // sem `alterarPermissao`: com ela, alcança qualquer cursinho (077/04)
    const gestao = (await cursinhos.createRole(
      {
        name: `Gestão ${randomUUID()}`,
        base: false,
        gerenciarColaboradores: true,
        gerenciarPermissoesCursinho: true,
      } as any,
      a.dono.id,
    )) as Role;
    await atualizarComPerfil(userRepository, a.dono, gestao);
    await expect(cursinhos.atribuirFuncao(a.dono.id, id, [])).rejects.toThrow(
      'não é colaboradora deste cursinho',
    );
  }, 30000);

  it('⚠️ inativo sem outro vínculo: não acessa nada do cursinho', async () => {
    const a = await novoCursinho();
    const { id } = await novoUsuario();
    await vinculo(id, a.id, false, '2026-01-01');

    await expect(cursinhos.getByUserId(id)).rejects.toThrow(
      'Cursinho parceiro não encontrado',
    );
    await expect(
      app.get(EscopoDaFrequencia).turma(a.turma, id),
    ).rejects.toThrow('Turma não encontrada');
    const processos = app.get(InscriptionCourseRepository);
    expect(await processos.ehDoCursinhoDe(a.processo, id)).toBe(false);
    expect(await app.get(ChatService).getCallerPartnerPrepId(id)).toEqual({
      partnerPrepId: null,
    });

    const { status, body } = await chamar('get', '/user/me', id);
    expect(status).toBe(200);
    expect(body.id).toBe(id);
    expect(body.collaborator).toBeFalsy();
    expect(body.dadosDoColaborador).toBeFalsy();
    const frentes = await chamar('put', '/collaborator/me/frentes', id, {
      frenteIds: [],
    });
    expect(frentes.status).toBe(404);

    // com perfil de plataforma, que sobrevive à inativação
    await comoAdmin(id);
    const periodos = await chamar('get', '/course-period', id);
    expect(periodos.status).toBe(404);
    await expect(
      app
        .get(ClassService)
        .create({ name: 'T', coursePeriodId: randomUUID() } as any, id),
    ).rejects.toThrow('Cursinho não encontrado');
    await expect(pedirDeclaracao(id, a.id)).rejects.toThrow(SEM_PERMISSAO);

    // o admin da plataforma continua vendo que a pessoa está inativa
    const r = await app.get(ResumoDoUsuarioService).resumo(id);
    expect(r.colaborador).toMatchObject({
      ativo: false,
      cursinho: { id: a.id },
    });
  }, 30000);

  it('⚠️ inativo não vira representante, nem com "forçar"', async () => {
    const [a, b] = [await novoCursinho(), await novoCursinho()];
    const { id } = await novoUsuario();
    const vinculoId = await vinculo(id, a.id, false, '2026-01-01');
    const geo = await geoService.create(CreateGeoDTOInputFaker());

    for (const tentar of [
      () => cursinhos.updateRepresentative(a.id, id), // o próprio cursinho
      () => cursinhos.updateRepresentative(b.id, id, true),
      () =>
        cursinhos.create(
          { geoId: geo.id, representative: id, force: true },
          a.dono.id,
        ),
    ]) {
      await expect(tentar()).rejects.toMatchObject({
        status: 409, // o client só mostra o texto da api no 409
        message: expect.stringContaining('Reative-a antes'),
      });
    }
    const [linha] = await dataSource.query(
      'SELECT partner_prep_course_id AS cursinho, actived FROM collaborators WHERE id = ?',
      [vinculoId],
    );
    expect(linha).toEqual({ cursinho: a.id, actived: 0 });
    const representantes = await dataSource.query(
      'SELECT id FROM partner_prep_course WHERE representative = ?',
      [id],
    );
    expect(representantes).toEqual([]);
  }, 30000);
});
