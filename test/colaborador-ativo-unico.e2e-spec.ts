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
import { EssayRepository } from 'src/modules/essay/essay.repository';
import { EssayService } from 'src/modules/essay/essay.service';
import { PartnerPrepCourseService } from 'src/modules/prepCourse/partnerPrepCourse/partner-prep-course.service';
import { Role } from 'src/modules/role/role.entity';
import { RoleService } from 'src/modules/role/role.service';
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

/**
 * tickets/077 02 — só o vínculo ATIVO prende: quem está inativo num cursinho
 * pode ser colaborador de outro, e cada pessoa é ativa em um só.
 */
describe('Um colaborador ativo por usuário (e2e)', () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let jwtService: JwtService;
  let userService: UserService;
  let userRepository: UserRepository;
  let roleService: RoleService;
  let geoService: GeoService;
  let cursinhos: PartnerPrepCourseService;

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
    const email = moduleFixture.get(EmailService);
    jest.spyOn(email, 'sendCreateUser').mockImplementation(async () => {});
    jest.spyOn(email, 'sendEmailGeo').mockImplementation(async () => {});

    await app.init();
    await moduleFixture.get(RoleSeedService).seed();
    await moduleFixture.get(RoleUpdateAdminSeedService).seed();
  });

  afterAll(async () => {
    if (app) await app.close();
  }, 30000);

  const novoUsuario = async (perfil?: Role) => {
    const dto = CreateUserDtoInputFaker();
    await userService.create(dto);
    const user = await userRepository.findOneBy({ email: dto.email });
    if (perfil) await atualizarComPerfil(userRepository, user, perfil);
    return user;
  };

  const chamar = async (
    metodo: 'get' | 'post' | 'patch',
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

  /** Um cursinho com o admin dele e uma função comum. */
  const novoCursinho = async () => {
    const admin = await novoUsuario(
      await roleService.findOneBy({ name: 'admin' }),
    );
    const geo = await geoService.create(CreateGeoDTOInputFaker());
    const { id } = await cursinhos.create(
      { geoId: geo.id, representative: admin.id },
      admin.id,
    );
    const funcao = (nome: string, permissoes: object) =>
      cursinhos.createRole(
        {
          name: `${nome} ${Date.now()}-${Math.random()}`,
          base: false,
          ...permissoes,
        } as any,
        admin.id,
      ) as Promise<Role>;
    const professor = await funcao('Professor', {});
    const gestao = await funcao('Gestão', { gerenciarColaboradores: true });
    // gestor sem `alterarPermissao`: age só no próprio cursinho
    const gestor = await novoUsuario(gestao);
    await inserirColaborador(dataSource, {
      userId: gestor.id,
      cursinhoId: id,
      ativo: true,
    });
    return { id, nome: geo.name, admin, gestor: gestor.id, professor };
  };
  type Cursinho = Awaited<ReturnType<typeof novoCursinho>>;

  const convidar = (c: Cursinho, email: string) => {
    enviado().mockClear();
    return chamar('post', '/convites-colaborador', c.gestor, {
      email,
      roleIds: [c.professor.id],
    });
  };
  // mock no protótipo: o service do convite tem outra instância
  const enviado = () =>
    EmailService.prototype.sendConviteColaborador as jest.Mock;
  const aceitar = (userId: string, token: string) =>
    chamar('post', '/convites-colaborador/aceitar', userId, {
      token,
      dados: {
        firstName: 'Ana',
        lastName: 'Souza',
        useSocialName: false,
        phone: '11988880000',
      },
    });
  const entrar = async (c: Cursinho, pessoa: { id: string; email: string }) => {
    const convite = await convidar(c, pessoa.email);
    expect(convite.status).toBe(201);
    const { token } = enviado().mock.calls[0][0];
    const r = await aceitar(pessoa.id, token);
    expect(r.status).toBe(201);
    return vinculoEm(c, pessoa.id);
  };
  const vinculos = (userId: string) =>
    dataSource.query(
      `SELECT id, partner_prep_course_id AS cursinho, actived AS ativo
       FROM collaborators WHERE user_id = ? AND deleted_at IS NULL`,
      [userId],
    ) as Promise<{ id: string; cursinho: string; ativo: number }[]>;
  const vinculoEm = async (c: Cursinho, userId: string) =>
    (await vinculos(userId)).find((v) => v.cursinho === c.id)!.id;
  const ativosEm = async (userId: string) =>
    (await vinculos(userId))
      .filter((v) => Number(v.ativo))
      .map((v) => v.cursinho);
  const funcoesDe = async (userId: string) =>
    (
      await dataSource.query(
        'SELECT role_id AS id FROM users_roles WHERE user_id = ?',
        [userId],
      )
    ).map((r: { id: string }) => r.id);
  const ativar = (c: Cursinho, colabId: string, actived: boolean) =>
    chamar('patch', `/collaborator/${colabId}/active`, c.gestor, { actived });

  /** Inativa em A e ativa em B, tudo pelas rotas. */
  const emDois = async () => {
    const [a, b] = [await novoCursinho(), await novoCursinho()];
    const pessoa = await novoUsuario();
    const emA = await entrar(a, pessoa);
    expect((await ativar(a, emA, false)).status).toBe(200);
    const emB = await entrar(b, pessoa);
    return { a, b, pessoa, emA, emB };
  };

  it('⚠️ inativa em A aceita o convite de B: ativa em B, segue inativa em A', async () => {
    const { a, b, pessoa } = await emDois();
    expect(await vinculos(pessoa.id)).toHaveLength(2);
    expect(await ativosEm(pessoa.id)).toEqual([b.id]);
    expect(await funcoesDe(pessoa.id)).toEqual([b.professor.id]);

    // ⚠️ no convite o nome do outro cursinho não sai (tickets/076)
    const convite = await convidar(a, pessoa.email);
    expect(convite.status).toBe(409);
    expect(JSON.stringify(convite.body)).not.toContain(b.nome);

    // A continua vendo a pessoa, sem o nome da função que ela tem em B
    const { body } = await chamar(
      'get',
      '/collaborator?page=1&limit=50',
      a.gestor,
    );
    const linha = body.data.find(
      (c: { user: { id: string } }) => c.user.id === pessoa.id,
    );
    expect(linha).toMatchObject({
      actived: false,
      user: { roles: [], lastAccess: null },
    });
  }, 30000);

  it.each(['inativa', 'exclui'])(
    '⚠️ A não reativa quem está ativo em B (409); B %s → A reativa e devolve as funções',
    async (como) => {
      const { a, b, pessoa, emA, emB } = await emDois();
      const recusa = await ativar(a, emA, true);
      expect(recusa.status).toBe(409);
      // 077/03: diz em qual cursinho
      expect(recusa.body).toMatchObject({
        code: 'ACTIVE_IN_ANOTHER_PREP_COURSE',
        prepCourseName: b.nome,
        message: `Esta pessoa já é colaboradora ativa em outro cursinho: ${b.nome}.`,
      });
      expect(await funcoesDe(pessoa.id)).toEqual([b.professor.id]);

      const saida =
        como === 'inativa'
          ? await ativar(b, emB, false)
          : await chamar('patch', `/collaborator/${emB}/excluir`, b.gestor, {});
      expect(saida.status).toBe(200);
      const volta = await ativar(a, emA, true);
      expect(volta.status).toBe(200);
      expect(volta.body.funcaoRestaurada).toBe(true);
      expect(await ativosEm(pessoa.id)).toEqual([a.id]);
      expect(await funcoesDe(pessoa.id)).toEqual([a.professor.id]);
    },
    30000,
  );

  it('⚠️ duas ativações ao mesmo tempo, em cursinhos diferentes: só uma passa', async () => {
    const { a, b, pessoa, emA, emB } = await emDois();
    expect((await ativar(b, emB, false)).status).toBe(200);
    const respostas = await Promise.all([
      ativar(a, emA, true),
      ativar(b, emB, true),
    ]);
    expect(respostas.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await ativosEm(pessoa.id)).toHaveLength(1);
  }, 30000);

  it('⚠️ A exclui a inativa: as funções dela em B continuam', async () => {
    const { a, b, pessoa, emA } = await emDois();
    const r = await chamar(
      'patch',
      `/collaborator/${emA}/excluir`,
      a.gestor,
      {},
    );
    expect(r.status).toBe(200);
    expect(await funcoesDe(pessoa.id)).toEqual([b.professor.id]);
    expect(await ativosEm(pessoa.id)).toEqual([b.id]);
  }, 30000);

  it('⚠️ A exclui a inativa escolhendo um perfil recomendado: ela não o ganha em B', async () => {
    const { a, b, pessoa, emA } = await emDois();
    const recomendado = await dataSource.getRepository(Role).save({
      name: `Recomendado ${Date.now()}-${Math.random()}`,
      base: false,
      isRecommended: true,
      gerenciarEstudantes: true,
    } as any);
    const r = await chamar('patch', `/collaborator/${emA}/excluir`, a.gestor, {
      roleId: recomendado.id,
    });
    await dataSource.query('UPDATE roles SET is_recommended = 0 WHERE id = ?', [
      recomendado.id,
    ]);
    expect(r.status).toBe(200);
    expect(r.body.role.id).toBeNull();
    expect(await funcoesDe(pessoa.id)).toEqual([b.professor.id]);
    const [linha] = await dataSource.query(
      'SELECT role_given_id AS dada FROM collaborators WHERE id = ?',
      [emA],
    );
    expect(linha.dada).toBeNull();
  }, 30000);

  it.each(['trocar o representante', 'criar cursinho'])(
    '⚠️ %s com "forçar": as funções do cursinho antigo não vão junto',
    async (como) => {
      const [a, b] = [await novoCursinho(), await novoCursinho()];
      const pessoa = await novoUsuario();
      await entrar(b, pessoa);
      let destino = a.id;
      if (como === 'criar cursinho') {
        const geo = await geoService.create(CreateGeoDTOInputFaker());
        destino = (
          await cursinhos.create(
            { geoId: geo.id, representative: pessoa.id, force: true } as any,
            a.admin.id,
          )
        ).id;
      } else {
        await cursinhos.updateRepresentative(a.id, pessoa.id, true);
      }
      expect(await ativosEm(pessoa.id)).toEqual([destino]);
      expect(await funcoesDe(pessoa.id)).toEqual([]);
    },
    30000,
  );

  it('⚠️ criar cursinho com "forçar" sendo a própria representante: não trava', async () => {
    const b = await novoCursinho();
    const pessoa = await novoUsuario();
    await entrar(b, pessoa);
    const geo = await geoService.create(CreateGeoDTOInputFaker());
    // o log é da própria pessoa, cuja linha em `users` a transação travou
    const { id } = await cursinhos.create(
      { geoId: geo.id, representative: pessoa.id, force: true } as any,
      pessoa.id,
    );
    expect(await ativosEm(pessoa.id)).toEqual([id]);
    const logs = await dataSource.query(
      'SELECT user_id AS quem FROM log_geo WHERE geo_id = ?',
      [geo.id],
    );
    expect(logs).toEqual([{ quem: pessoa.id }]);
  }, 30000);

  it('⚠️ representante do próprio cursinho: mantém as funções', async () => {
    const b = await novoCursinho();
    const pessoa = await novoUsuario();
    await entrar(b, pessoa);
    await cursinhos.updateRepresentative(b.id, pessoa.id);
    expect(await funcoesDe(pessoa.id)).toEqual([b.professor.id]);
  }, 30000);

  it('⚠️ contagem de redações: muda na hora com o cursinho, apesar do cache', async () => {
    const { a, b, pessoa, emA, emB } = await emDois();
    const essays = app.get(EssayRepository, { strict: false });
    const contar = jest
      .spyOn(essays, 'findEssaysByPrepCourse')
      .mockImplementation(async (cursinhoId) => ({
        data: [],
        total: cursinhoId === a.id ? 3 : 5,
      }));
    try {
      const service = app.get(EssayService, { strict: false });
      const total = async () =>
        (await service.countSubmittedForCollaborator(pessoa.id)).count;
      expect(await total()).toBe(5);
      await ativar(b, emB, false);
      expect(await total()).toBe(0);
      await ativar(a, emA, true);
      expect(await total()).toBe(3);
    } finally {
      contar.mockRestore();
    }
  }, 30000);

  it('⚠️ convite para a inativa do próprio cursinho: recusa e manda reativar', async () => {
    const a = await novoCursinho();
    const pessoa = await novoUsuario();
    const emA = await entrar(a, pessoa);
    await ativar(a, emA, false);
    const r = await convidar(a, pessoa.email);
    expect(r.status).toBe(409);
    expect(r.body.message).toContain('Reative-a');
    expect(enviado()).not.toHaveBeenCalled();
  }, 30000);

  it('⚠️ mudou entre o convite e o aceite: ativa em outro, ou inativa neste → 409', async () => {
    const [a, b] = [await novoCursinho(), await novoCursinho()];
    const pessoa = await novoUsuario();
    await convidar(a, pessoa.email);
    const { token } = enviado().mock.calls[0][0];
    const emB = await entrar(b, pessoa);
    const ativa = await aceitar(pessoa.id, token);
    expect(ativa.status).toBe(409);
    expect(ativa.body.message).toContain('ativo de outro cursinho');
    expect(await ativosEm(pessoa.id)).toEqual([b.id]);

    // inativa em B e, por outro caminho, já com vínculo inativo em A
    await ativar(b, emB, false);
    await inserirColaborador(dataSource, {
      userId: pessoa.id,
      cursinhoId: a.id,
      ativo: false,
    });
    const inativa = await aceitar(pessoa.id, token);
    expect(inativa.status).toBe(409);
    expect(inativa.body.message).toContain('está inativo');
    expect(await vinculos(pessoa.id)).toHaveLength(2);
  }, 30000);

  it('⚠️ dois convites aceitos ao mesmo tempo: só um vínculo ativo', async () => {
    const [a, b] = [await novoCursinho(), await novoCursinho()];
    const pessoa = await novoUsuario();
    await convidar(a, pessoa.email);
    const tokenA = enviado().mock.calls[0][0].token;
    await convidar(b, pessoa.email);
    const tokenB = enviado().mock.calls[0][0].token;
    const respostas = await Promise.all([
      aceitar(pessoa.id, tokenA),
      aceitar(pessoa.id, tokenB),
    ]);
    expect(respostas.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await ativosEm(pessoa.id)).toHaveLength(1);
  }, 30000);

  it('⚠️ representante: ativa em B e inativa em A não é movida para A, nem com "forçar"', async () => {
    const { a, b, pessoa } = await emDois();
    await expect(
      cursinhos.updateRepresentative(a.id, pessoa.id, true),
    ).rejects.toMatchObject({
      status: 409,
      message: expect.stringContaining('inativada no outro'),
    });
    expect(await ativosEm(pessoa.id)).toEqual([b.id]);
  }, 30000);

  it('o banco recusa o segundo vínculo ativo', async () => {
    const { a, pessoa } = await emDois();
    await expect(
      dataSource.query(
        'UPDATE collaborators SET actived = 1 WHERE user_id = ? AND partner_prep_course_id = ?',
        [pessoa.id, a.id],
      ),
    ).rejects.toMatchObject({ code: 'ER_DUP_ENTRY' });
  }, 30000);
});
