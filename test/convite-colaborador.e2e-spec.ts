import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import * as cookieParser from 'cookie-parser';
import { Strategy } from 'passport-google-oauth20';
import { AppModule } from 'src/app.module';
import { RoleSeedService } from 'src/db/seeds/1-role.seed';
import { RoleUpdateAdminSeedService } from 'src/db/seeds/2-role-update-admin.seed';
import { GeoRepository } from 'src/modules/geo/geo.repository';
import { GeoService } from 'src/modules/geo/geo.service';
import { LogGeoRepository } from 'src/modules/geo/log-geo/log-geo.repository';
import { ConviteColaborador } from 'src/modules/prepCourse/conviteColaborador/convite-colaborador.entity';
import { ConviteColaboradorService } from 'src/modules/prepCourse/conviteColaborador/convite-colaborador.service';
import { LogPartnerRepository } from 'src/modules/prepCourse/partnerPrepCourse/log-partner/log-partner.repository';
import { PartnerPrepCourseService } from 'src/modules/prepCourse/partnerPrepCourse/partner-prep-course.service';
import { RoleService } from 'src/modules/role/role.service';
import { UserRepository } from 'src/modules/user/user.repository';
import { UserService } from 'src/modules/user/user.service';
import { FormService } from 'src/modules/vcnafacul-form/form/form.service';
import { EmailService } from 'src/shared/services/email/email.service';
import { DiscordWebhook } from 'src/shared/services/webhooks/discord';
import * as request from 'supertest';
import {
  atualizarComPerfil,
  esperarGravacaoDupla,
  perfisDoUsuario,
} from './utils/gravacao-dupla';
import { DADOS_DO_COLABORADOR } from './utils/colaborador';
import { DataSource, EntityManager } from 'typeorm';
import { CreateGeoDTOInputFaker } from './faker/create-geo.dto.input.faker';
import { CreateUserDtoInputFaker } from './faker/create-user.dto.input.faker';
import { createNestAppTest } from './utils/createNestAppTest';
import { perfilPrincipal } from 'src/modules/user/perfis';
import { criarCursinhoComRepresentante } from './utils/cursinho';

jest.mock('src/shared/services/email/email.service');
jest.mock('src/shared/services/blob/blob-service.ts');
jest.mock('src/shared/services/webhooks/discord.ts');

// Google simulado (card 05 de `login-com-google`): a volta traz o perfil no `code`
jest.spyOn(Strategy.prototype, 'authenticate').mockImplementation(function (
  this: any,
  req: any,
  options: any,
) {
  if (req.query?.code) return this.success(JSON.parse(req.query.code));
  return this.redirect(`https://accounts.google.com/?state=${options.state}`);
});

/**
 * Convite gravado (card 03 de `convite-de-colaborador`) contra o MySQL real.
 *
 * ⚠️ **O que só o banco prova:** a `chave_ativa` gerada + índice único é o que
 * impede dois convites pendentes para o mesmo email no mesmo cursinho quando
 * duas requisições passam juntas pela checagem do service — um duplo clique.
 */
describe('Convite de colaborador (e2e)', () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let jwtService: JwtService;
  let userService: UserService;
  let userRepository: UserRepository;
  let roleService: RoleService;
  let geoService: GeoService;
  let partnerPrepCourseService: PartnerPrepCourseService;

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
    app.use(cookieParser());
    dataSource = moduleFixture.get(DataSource);
    jwtService = moduleFixture.get(JwtService);
    userService = moduleFixture.get(UserService);
    userRepository = moduleFixture.get(UserRepository);
    roleService = moduleFixture.get(RoleService);
    geoService = moduleFixture.get(GeoService);
    partnerPrepCourseService = moduleFixture.get(PartnerPrepCourseService);
    const geoRepository = moduleFixture.get(GeoRepository);

    jest
      .spyOn(geoService, 'create')
      .mockImplementation(async (dto) =>
        geoRepository.create(geoService['convertDtoToDomain'](dto)),
      );
    jest
      .spyOn(moduleFixture.get(LogGeoRepository), 'create')
      .mockImplementation(async () => ({}) as any);
    jest
      .spyOn(moduleFixture.get(LogPartnerRepository), 'create')
      .mockImplementation(async () => ({}) as any);
    const email = moduleFixture.get(EmailService);
    jest.spyOn(email, 'sendCreateUser').mockImplementation(async () => {});
    jest.spyOn(email, 'sendEmailGeo').mockImplementation(async () => {});
    jest
      .spyOn(email, 'sendConviteColaborador')
      .mockImplementation(async () => {});

    await app.init();
    await moduleFixture.get(RoleSeedService).seed();
    await moduleFixture.get(RoleUpdateAdminSeedService).seed();
  });

  afterAll(async () => {
    if (app) await app.close();
  }, 30000);

  /** Um cursinho com o admin dele (logado) e uma função do cursinho. */
  async function cursinhoComAdmin() {
    const dto = CreateUserDtoInputFaker();
    await userService.create(dto);
    const admin = await userRepository.findOneBy({ email: dto.email });
    await atualizarComPerfil(
      userRepository,
      admin,
      await roleService.findOneBy({ name: 'admin' }),
    );

    const geo = await geoService.create(CreateGeoDTOInputFaker());
    await criarCursinhoComRepresentante(app, geo.id, admin.id);
    const funcao = await partnerPrepCourseService.createRole(
      { name: `Professor ${Date.now()}`, base: false } as any,
      admin.id,
    );
    const token = await jwtService.signAsync({ user: { id: admin.id } });
    return { admin, funcao, token };
  }

  const convidar = (token: string, email: string, roleId: string) =>
    request(app.getHttpServer())
      .post('/convites-colaborador')
      .set({ Authorization: `Bearer ${token}` })
      .send({ email, roleIds: [roleId] });

  /** tickets/074 01: o colaborador nasce com nome e telefone próprios. */
  /** Nome e telefone vão para o colaborador; a conta fica sem (073/05b). */
  const esperarDadosSoNoColaborador = async (
    userId: string,
    dados: { firstName: string; lastName: string; phone: string },
  ) => {
    const [linha] = await dataSource.query(
      `SELECT c.first_name AS firstName, c.last_name AS lastName, c.phone,
              COALESCE(u.firstName, u.lastName, u.phone, u.socialName, u.gender,
                       u.birthday, u.state, u.city) AS naConta
         FROM collaborators c JOIN users u ON u.id = c.user_id
        WHERE u.id = ?`,
      [userId],
    );
    expect(linha).toEqual({ ...dados, naConta: null });
  };

  const nomeSocialDoColaborador = (userId: string) =>
    dataSource.query(
      'SELECT social_name, use_social_name FROM collaborators WHERE user_id = ?',
      [userId],
    );

  const pendentes = (email: string) =>
    dataSource
      .getRepository(ConviteColaborador)
      .count({ where: { email, status: 'pendente' as any } });

  it('066/09b: só com o `roleId` antigo, criar e trocar a função do convite ❌ 400', async () => {
    const { token, funcao } = await cursinhoComAdmin();
    const email = `antigo.${Date.now()}@x.com`;
    // antes do 09b o `roleId` virava `[roleId]` e criava o convite
    await request(app.getHttpServer())
      .post('/convites-colaborador')
      .set({ Authorization: `Bearer ${token}` })
      .send({ email, roleId: funcao.id })
      .expect(400);
    expect(await pendentes(email)).toBe(0);

    const { body: criado } = await convidar(token, email, funcao.id).expect(
      201,
    );
    await request(app.getHttpServer())
      .patch(`/convites-colaborador/${criado.id}`)
      .set({ Authorization: `Bearer ${token}` })
      .send({ roleId: funcao.id })
      .expect(400);
  }, 30000);

  it('cria o convite pendente e lista', async () => {
    const { token, funcao } = await cursinhoComAdmin();
    const email = `nova.${Date.now()}@x.com`;

    await convidar(token, email, funcao.id).expect(201);

    const lista = await request(app.getHttpServer())
      .get('/convites-colaborador')
      .set({ Authorization: `Bearer ${token}` })
      .expect(200);
    expect(lista.body[0]).toMatchObject({
      email,
      situacao: 'pendente',
      funcoes: [expect.objectContaining({ id: funcao.id })],
    });
    expect(lista.body[0]).not.toHaveProperty('funcao'); // 066/09b
  }, 30000);

  it('o segundo convite para o mesmo email é recusado com 409', async () => {
    const { token, funcao } = await cursinhoComAdmin();
    const email = `repetida.${Date.now()}@x.com`;

    await convidar(token, email, funcao.id).expect(201);
    const segundo = await convidar(token, email, funcao.id).expect(409);

    expect(segundo.body.message).toMatch(/Já existe um convite pendente/);
  }, 30000);

  it('⚠️ DUPLO CLIQUE: dois POSTs em paralelo → um convite só', async () => {
    const { token, funcao } = await cursinhoComAdmin();
    const email = `duplo.${Date.now()}@x.com`;

    const respostas = await Promise.all([
      convidar(token, email, funcao.id),
      convidar(token, email, funcao.id),
      convidar(token, email, funcao.id),
    ]);

    expect(respostas.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    expect(await pendentes(email)).toBe(1);
  }, 30000);

  it('⚠️ cancelado libera a chave — dá para convidar de novo', async () => {
    const { token, funcao } = await cursinhoComAdmin();
    const email = `cancelada.${Date.now()}@x.com`;

    const { body } = await convidar(token, email, funcao.id).expect(201);
    await request(app.getHttpServer())
      .delete(`/convites-colaborador/${body.id}`)
      .set({ Authorization: `Bearer ${token}` })
      .expect(200);

    await convidar(token, email, funcao.id).expect(201);
  }, 30000);

  it('⚠️ o vencido é substituído: vira expirado e o novo entra', async () => {
    const { token, funcao } = await cursinhoComAdmin();
    const email = `vencida.${Date.now()}@x.com`;

    const { body } = await convidar(token, email, funcao.id).expect(201);
    await dataSource
      .getRepository(ConviteColaborador)
      .update({ id: body.id }, { expiraEm: new Date(Date.now() - 1000) });

    await convidar(token, email, funcao.id).expect(201);

    const antigo = await dataSource
      .getRepository(ConviteColaborador)
      .findOneBy({ id: body.id });
    expect(antigo?.status).toBe('expirado');
    expect(await pendentes(email)).toBe(1);
  }, 30000);

  it('⚠️ convite de OUTRO cursinho responde 404 — não confirma que existe', async () => {
    const a = await cursinhoComAdmin();
    const b = await cursinhoComAdmin();
    const { body } = await convidar(
      a.token,
      `de-a.${Date.now()}@x.com`,
      a.funcao.id,
    );

    await request(app.getHttpServer())
      .delete(`/convites-colaborador/${body.id}`)
      .set({ Authorization: `Bearer ${b.token}` })
      .expect(404);
  }, 30000);

  it('⚠️ sem gerenciarPermissoesCursinho nem gerenciarColaboradores: 403', async () => {
    /*
      Com o guard na CLASSE, o PermissionsGuard não achava a permissão (lê só
      do handler) e liberava tudo. Este teste é o que garante que não voltou.
    */
    const dto = CreateUserDtoInputFaker();
    await userService.create(dto);
    const aluno = await userRepository.findOneBy({ email: dto.email });
    const token = await jwtService.signAsync({ user: { id: aluno.id } });

    await convidar(token, `x.${Date.now()}@x.com`, 'qualquer').expect(403);
    await request(app.getHttpServer())
      .get('/convites-colaborador')
      .set({ Authorization: `Bearer ${token}` })
      .expect(403);
  }, 30000);

  // ── Card 04: aceitar ─────────────────────────────────────────────────

  /** Convida uma pessoa que já tem conta e devolve o token do email. */
  async function convidarQuemTemConta() {
    const cursinho = await cursinhoComAdmin();
    const dto = CreateUserDtoInputFaker();
    await userService.create(dto);
    const convidada = await userRepository.findOneBy({ email: dto.email });
    const tokenDeLogin = await jwtService.signAsync({
      user: { id: convidada.id },
    });

    const email = moduleEmail();
    email.sendConviteColaborador.mockClear();
    await convidar(cursinho.token, dto.email, cursinho.funcao.id).expect(201);
    const { token } = email.sendConviteColaborador.mock.calls[0][0];

    return { ...cursinho, convidada, tokenDeLogin, tokenDoConvite: token };
  }

  /*
    ⚠️ O `EmailService` é instanciado por módulo — o do convite não é o do
    `app.get`. Com o `jest.mock`, o método mockado mora no PROTÓTIPO, e vale
    para todas as instâncias.
  */
  const moduleEmail = () =>
    EmailService.prototype as unknown as {
      sendConviteColaborador: jest.Mock;
    };

  const aceitar = (
    tokenDeLogin: string,
    token: string,
    dados: unknown = DADOS_DO_COLABORADOR,
  ) =>
    request(app.getHttpServer())
      .post('/convites-colaborador/aceitar')
      .set({ Authorization: `Bearer ${tokenDeLogin}` })
      .send({ token, dados });

  it('por-token mostra cursinho, função e se já existe conta — sem login', async () => {
    const { tokenDoConvite, funcao, convidada } = await convidarQuemTemConta();

    const { body } = await request(app.getHttpServer())
      .get(`/convites-colaborador/por-token/${tokenDoConvite}`)
      .expect(200);

    expect(body).not.toHaveProperty('funcao'); // 066/09b: só a lista
    expect(body).toMatchObject({
      funcoes: [funcao.name],
      email: convidada.email.toLowerCase(),
      situacao: 'pendente',
      temConta: true,
    });
  }, 30000);

  it('⚠️ aceitar: vira colaborador DO CURSINHO já com a FUNÇÃO', async () => {
    const { tokenDeLogin, tokenDoConvite, convidada, funcao, admin } =
      await convidarQuemTemConta();

    await aceitar(tokenDeLogin, tokenDoConvite).expect(201);

    const usuario = await userRepository.findOneBy({ id: convidada.id });
    expect(perfilPrincipal(usuario.roles)?.id).toBe(funcao.id);
    await esperarGravacaoDupla(dataSource, convidada.id, funcao.id);
    const colaborador = await dataSource.getRepository('Collaborator').findOne({
      where: { user: { id: convidada.id } },
      relations: ['partnerPrepCourse'],
    });
    const cursinhoDoAdmin = await partnerPrepCourseService.getByUserId(
      admin.id,
    );
    expect((colaborador as any).partnerPrepCourse.id).toBe(cursinhoDoAdmin.id);
  }, 30000);

  describe('dados do colaborador no aceite (074/02)', () => {
    const dados = {
      firstName: '  Ana ',
      lastName: 'Souza',
      useSocialName: true,
      socialName: ' Nina ',
      phone: '(11) 98888-0000',
    };
    const gravados = {
      firstName: 'Ana',
      lastName: 'Souza',
      useSocialName: true,
      socialName: 'Nina',
      phone: '11988880000',
    };

    const me = async (tokenDeLogin: string) =>
      (
        await request(app.getHttpServer())
          .get('/user/me')
          .set({ Authorization: `Bearer ${tokenDeLogin}` })
          .expect(200)
      ).body;

    it('grava o que a pessoa informou, sem mexer na conta; o /user/me devolve', async () => {
      const { tokenDeLogin, tokenDoConvite, convidada } =
        await convidarQuemTemConta();
      expect(await me(tokenDeLogin)).not.toHaveProperty('dadosDoColaborador');

      await aceitar(tokenDeLogin, tokenDoConvite, dados).expect(201);

      const eu = await me(tokenDeLogin);
      expect(eu.dadosDoColaborador).toEqual({ ...gravados, ativo: true });
      // nome e telefone só dentro de `dadosDoColaborador` (073/08)
      expect(eu).not.toHaveProperty('firstName');
      expect(eu).not.toHaveProperty('phone');
      const conta = await userRepository.findOneBy({ id: convidada.id });
      expect(conta.firstName).toBe(convidada.firstName);
      expect(conta.phone).toBe(convidada.phone);
    }, 30000);

    it('⚠️ editar a conta depois não muda o colaborador (074/06)', async () => {
      const { tokenDeLogin, tokenDoConvite } = await convidarQuemTemConta();
      await aceitar(tokenDeLogin, tokenDoConvite, dados).expect(201);
      await request(app.getHttpServer())
        .put('/user')
        .set({ Authorization: `Bearer ${tokenDeLogin}` })
        .send({ nickname: 'Outro Apelido' })
        .expect(200);
      const eu = await me(tokenDeLogin);
      expect(eu.nickname).toBe('Outro Apelido');
      expect(eu.dadosDoColaborador).toMatchObject(gravados);
    }, 30000);

    it('⚠️ sem `dados` → 400 com o motivo: convite pendente, sem colaborador, perfis intactos (074/05)', async () => {
      const { tokenDeLogin, tokenDoConvite, convidada } =
        await convidarQuemTemConta();
      const perfis = await perfisDoUsuario(dataSource, convidada.id);

      for (const ausente of [{}, { dados: null }]) {
        const { body } = await request(app.getHttpServer())
          .post('/convites-colaborador/aceitar')
          .set({ Authorization: `Bearer ${tokenDeLogin}` })
          .send({ token: tokenDoConvite, ...ausente })
          .expect(400);
        expect([body.message].flat()).toContain(
          'Preencha seus dados para aceitar o convite',
        );
      }

      expect(await pendentes(convidada.email.toLowerCase())).toBe(1);
      expect(await me(tokenDeLogin)).not.toHaveProperty('dadosDoColaborador');
      expect(await perfisDoUsuario(dataSource, convidada.id)).toEqual(perfis);
    }, 30000);

    it('⚠️ dado inválido → 400, e o convite segue pendente', async () => {
      const { tokenDeLogin, tokenDoConvite, convidada } =
        await convidarQuemTemConta();
      const invalidos = [
        { ...dados, socialName: '  ' },
        { ...dados, socialName: undefined },
        { ...dados, useSocialName: false, socialName: { a: 1 } },
        { ...dados, firstName: '   ' },
        { ...dados, lastName: undefined },
        { ...dados, phone: '98888-0000' },
        { ...dados, phone: '119888800001' },
        { ...dados, phone: undefined },
        {},
        [],
        'x',
      ];
      for (const invalido of invalidos) {
        await aceitar(tokenDeLogin, tokenDoConvite, invalido).expect(400);
      }

      expect(await pendentes(convidada.email.toLowerCase())).toBe(1);
      expect(await me(tokenDeLogin)).not.toHaveProperty('dadosDoColaborador');

      // sem nome social, com telefone fixo: vale
      await aceitar(tokenDeLogin, tokenDoConvite, {
        firstName: 'Ana',
        lastName: 'Souza',
        socialName: '',
        phone: '1132220000',
      }).expect(201);
      expect((await me(tokenDeLogin)).dadosDoColaborador).toMatchObject({
        useSocialName: false,
        socialName: null,
        phone: '1132220000',
      });
    }, 30000);
  });

  it('⚠️ aceitar que falha ao gravar o perfil desfaz tudo: coluna, users_roles e vínculo (066/01b)', async () => {
    const { tokenDeLogin, tokenDoConvite, convidada } =
      await convidarQuemTemConta();
    const antes = await userRepository.findOneBy({ id: convidada.id });
    await esperarGravacaoDupla(
      dataSource,
      convidada.id,
      perfilPrincipal(antes.roles)?.id ?? null,
    );

    // o último passo do aceite (INSERT na users_roles) falha
    const query = EntityManager.prototype.query;
    const falha = jest
      .spyOn(EntityManager.prototype, 'query')
      .mockImplementation(function (this: EntityManager, sql, ...resto) {
        if (String(sql).startsWith('INSERT INTO users_roles')) {
          return Promise.reject(new Error('falha no meio'));
        }
        return query.call(this, sql, ...resto);
      });
    try {
      await aceitar(tokenDeLogin, tokenDoConvite).expect(500);
    } finally {
      falha.mockRestore();
    }

    await esperarGravacaoDupla(
      dataSource,
      convidada.id,
      perfilPrincipal(antes.roles)?.id ?? null,
    );
    const colaborador = await dataSource
      .getRepository('Collaborator')
      .findOne({ where: { user: { id: convidada.id } } });
    expect(colaborador).toBeNull();
  }, 30000);

  it('⚠️ o token do convite NÃO autentica — sem login, 401', async () => {
    const { tokenDoConvite } = await convidarQuemTemConta();

    await request(app.getHttpServer())
      .post('/convites-colaborador/aceitar')
      .set({ Authorization: `Bearer ${tokenDoConvite}` })
      .send({ token: tokenDoConvite })
      .expect(401);
  }, 30000);

  it('⚠️ link encaminhado: outra conta não aceita — 403', async () => {
    const { tokenDoConvite } = await convidarQuemTemConta();
    const outra = CreateUserDtoInputFaker();
    await userService.create(outra);
    const intrusa = await userRepository.findOneBy({ email: outra.email });
    const tokenDaIntrusa = await jwtService.signAsync({
      user: { id: intrusa.id },
    });

    const { body } = await aceitar(tokenDaIntrusa, tokenDoConvite).expect(403);

    expect(body.message).toMatch(/foi enviado para/);
  }, 30000);

  it('⚠️ aceitar duas vezes: a segunda recusa, sem duplicar', async () => {
    const { tokenDeLogin, tokenDoConvite } = await convidarQuemTemConta();

    await aceitar(tokenDeLogin, tokenDoConvite).expect(201);
    const { body } = await aceitar(tokenDeLogin, tokenDoConvite).expect(400);

    expect(body.message).toBe('Este convite já foi aceito.');
  }, 30000);

  it('⚠️ reenviado: o link ANTIGO não aceita mais', async () => {
    const c = await convidarQuemTemConta();
    const [convite] = (
      await request(app.getHttpServer())
        .get('/convites-colaborador')
        .set({ Authorization: `Bearer ${c.token}` })
    ).body;
    await request(app.getHttpServer())
      .post(`/convites-colaborador/${convite.id}/reenviar`)
      .set({ Authorization: `Bearer ${c.token}` })
      .expect(201);

    await aceitar(c.tokenDeLogin, c.tokenDoConvite).expect(404);
  }, 30000);

  it('expirado: recusa com a mensagem', async () => {
    const c = await convidarQuemTemConta();
    await dataSource
      .getRepository(ConviteColaborador)
      .update(
        { email: c.convidada.email.toLowerCase() },
        { expiraEm: new Date(Date.now() - 1000) },
      );

    const { body } = await aceitar(c.tokenDeLogin, c.tokenDoConvite).expect(
      400,
    );

    expect(body.message).toMatch(/expirou/);
  }, 30000);

  // ── Card 05: cadastro pelo convite ────────────────────────────────────

  /** Convida um email SEM conta e devolve o token do email. */
  async function convidarQuemNaoTemConta() {
    const cursinho = await cursinhoComAdmin();
    const dados = CreateUserDtoInputFaker();
    const email = moduleEmail();
    email.sendConviteColaborador.mockClear();
    await convidar(cursinho.token, dados.email, cursinho.funcao.id).expect(201);
    const { token, temConta } = email.sendConviteColaborador.mock.calls[0][0];
    expect(temConta).toBe(false);
    return { ...cursinho, dados, tokenDoConvite: token };
  }

  const cadastrar = (token: string, dados: object) =>
    request(app.getHttpServer())
      .post('/convites-colaborador/cadastrar')
      .send({ ...dados, token });

  it('⚠️ cadastro pelo convite: conta nasce colaboradora, com a função, e logada', async () => {
    const { dados, tokenDoConvite, funcao, admin } =
      await convidarQuemNaoTemConta();

    const resposta = await cadastrar(tokenDoConvite, {
      ...dados,
      socialName: 'Nina',
    }).expect(201);

    expect(resposta.body).toHaveProperty('access_token');
    expect(String(resposta.headers['set-cookie'])).toMatch(/refresh_token=/);
    const usuario = await userRepository.findOneBy({
      email: dados.email.toLowerCase(),
    });
    expect(perfilPrincipal(usuario.roles)?.id).toBe(funcao.id);
    // 066/01b: só a função — o aluno do cadastro não sobra na users_roles
    await esperarGravacaoDupla(dataSource, usuario.id, funcao.id);
    const colaborador: any = await dataSource
      .getRepository('Collaborator')
      .findOne({
        where: { user: { id: usuario.id } },
        relations: ['partnerPrepCourse'],
      });
    const cursinho = await partnerPrepCourseService.getByUserId(admin.id);
    expect(colaborador.partnerPrepCourse.id).toBe(cursinho.id);
    await esperarDadosSoNoColaborador(usuario.id, {
      firstName: dados.firstName,
      lastName: dados.lastName,
      phone: dados.phone,
    });
    expect(usuario.nickname).toBe(dados.nickname);
    expect(await nomeSocialDoColaborador(usuario.id)).toEqual([
      { social_name: 'Nina', use_social_name: 1 },
    ]);
  }, 30000);

  it('⚠️ nome só com espaços ou telefone sem DDD no cadastro: 400 sem criar conta; o resto, limpa', async () => {
    const { dados, tokenDoConvite } = await convidarQuemNaoTemConta();
    const email = dados.email.toLowerCase();

    for (const invalido of [
      { firstName: '   ' },
      { lastName: '   ' },
      { phone: '98888-0000' },
      { phone: '+55 11 98888-0000' },
    ]) {
      await cadastrar(tokenDoConvite, { ...dados, ...invalido }).expect(400);
    }
    expect(await userRepository.findOneBy({ email })).toBeNull();
    expect(await pendentes(email)).toBe(1);

    await cadastrar(tokenDoConvite, {
      ...dados,
      firstName: ' Ana ',
      phone: '(11) 98888-0000',
    }).expect(201);
    const usuario = await userRepository.findOneBy({ email });
    await esperarDadosSoNoColaborador(usuario.id, {
      firstName: 'Ana',
      lastName: dados.lastName,
      phone: '11988880000',
    });
  }, 30000);

  it('⚠️ sem a etapa de confirmar email — entra com a senha na hora', async () => {
    const { dados, tokenDoConvite } = await convidarQuemNaoTemConta();

    await cadastrar(tokenDoConvite, dados).expect(201);

    const usuario = await userRepository.findOneBy({
      email: dados.email.toLowerCase(),
    });
    expect(usuario.emailConfirmSended).toBeNull();
    await request(app.getHttpServer())
      .post('/user/login')
      .send({ email: dados.email.toLowerCase(), password: dados.password })
      .expect(200);
  }, 30000);

  const RECUSAS: [string, object][] = [
    ['sem apelido', { nickname: undefined }],
    ['sem aceitar os termos', { lgpd: false }],
    ['sem marcar os 14 anos', { isAtLeast14: false }],
  ];

  it.each(RECUSAS)(
    '⚠️ cadastro %s: 400, sem conta, e o convite continua (073/05c)',
    async (_, campo) => {
      const { dados, tokenDoConvite } = await convidarQuemNaoTemConta();
      const email = dados.email.toLowerCase();
      await cadastrar(tokenDoConvite, { ...dados, ...campo }).expect(400);
      expect(await userRepository.findOneBy({ email })).toBeNull();
      expect(await pendentes(email)).toBe(1);
    },
    30000,
  );

  it('sem nome social: o colaborador fica com o nome civil', async () => {
    const { dados, tokenDoConvite } = await convidarQuemNaoTemConta();
    await cadastrar(tokenDoConvite, dados).expect(201);
    const { id } = await userRepository.findOneBy({
      email: dados.email.toLowerCase(),
    });
    expect(await nomeSocialDoColaborador(id)).toEqual([
      { social_name: null, use_social_name: 0 },
    ]);
  }, 30000);

  it('⚠️ email diferente do convidado: recusa, e a conta NÃO é criada', async () => {
    // Senão um convite para a@x criaria conta CONFIRMADA para b@y.
    const { dados, tokenDoConvite } = await convidarQuemNaoTemConta();
    const outroEmail = `outro.${Date.now()}@y.com`;

    await cadastrar(tokenDoConvite, { ...dados, email: outroEmail }).expect(
      400,
    );

    expect(await userRepository.findOneBy({ email: outroEmail })).toBeNull();
  }, 30000);

  it('⚠️ se o vínculo falha, a conta NÃO fica — mesma transação', async () => {
    const { dados, tokenDoConvite } = await convidarQuemNaoTemConta();
    const vincular = jest
      .spyOn(app.get(ConviteColaboradorService) as any, 'vincular')
      .mockRejectedValueOnce(new Error('falhou no meio'));

    await cadastrar(tokenDoConvite, dados).expect(500);

    vincular.mockRestore();
    expect(
      await userRepository.findOneBy({ email: dados.email.toLowerCase() }),
    ).toBeNull();
  }, 30000);

  it('convite expirado: recusa sem criar conta', async () => {
    const { dados, tokenDoConvite } = await convidarQuemNaoTemConta();
    await dataSource
      .getRepository(ConviteColaborador)
      .update(
        { email: dados.email.toLowerCase() },
        { expiraEm: new Date(Date.now() - 1000) },
      );

    await cadastrar(tokenDoConvite, dados).expect(400);

    expect(
      await userRepository.findOneBy({ email: dados.email.toLowerCase() }),
    ).toBeNull();
  }, 30000);

  // ── login-com-google 05: cadastro pelo convite com o Google ─────────────

  const segundoPasso = {
    firstName: 'Bia',
    lastName: 'Lima',
    socialName: 'Nina',
    phone: '(11) 98888-0000',
    nickname: 'Bi',
    isAtLeast14: true,
    lgpd: true,
  };

  /** Ida e volta do Google a partir do convite: devolve o cookie do cadastro. */
  async function peloGoogle(tokenDoConvite: string, emailDoGoogle: string) {
    const ida = await request(app.getHttpServer())
      .get('/user/auth/google')
      .query({ convite: tokenDoConvite, voltar: '/convite-colaborador' })
      .expect(302);
    const state = new URL(ida.headers.location).searchParams.get('state');
    const nonce = [ida.headers['set-cookie']]
      .flat()
      .find((c: string) => c.startsWith('google_state='))
      .split(';')[0];
    const volta = await request(app.getHttpServer())
      .get('/user/auth/google/callback')
      .query({
        state,
        code: JSON.stringify({
          googleId: `g-${Date.now()}-${Math.random()}`,
          email: emailDoGoogle.toLowerCase(),
          firstName: 'Bia',
          lastName: 'Lima',
        }),
      })
      .set('Cookie', nonce)
      .expect(302);
    expect(volta.headers.location).toMatch(/\/cadastro\/google$/);
    return [volta.headers['set-cookie']]
      .flat()
      .find((c: string) => c.startsWith('google_cadastro='))
      .split(';')[0];
  }

  const cadastrarPeloGoogle = (cookie: string, dados = {}) =>
    request(app.getHttpServer())
      .post('/convites-colaborador/cadastrar-pelo-google')
      .set('Cookie', cookie)
      .send({ ...segundoPasso, ...dados });

  it('⚠️ Google: nome só com espaços ou telefone sem DDD, 400 e o convite continua (079)', async () => {
    const { dados, tokenDoConvite } = await convidarQuemNaoTemConta();
    const email = dados.email.toLowerCase();
    const cookie = await peloGoogle(tokenDoConvite, dados.email);

    for (const invalido of [
      { firstName: '   ' },
      { lastName: '   ' },
      { phone: '98888-0000' },
    ]) {
      await cadastrarPeloGoogle(cookie, invalido).expect(400);
    }
    expect(await userRepository.findOneBy({ email })).toBeNull();
    expect(await pendentes(email)).toBe(1);

    await cadastrarPeloGoogle(cookie).expect(201);
    const usuario = await userRepository.findOneBy({ email });
    await esperarDadosSoNoColaborador(usuario.id, {
      firstName: 'Bia',
      lastName: 'Lima',
      phone: '11988880000',
    });
  }, 30000);

  it.each(RECUSAS)(
    '⚠️ Google: cadastro %s, 400 e o convite continua (073/05c)',
    async (_, campo) => {
      const { dados, tokenDoConvite } = await convidarQuemNaoTemConta();
      const email = dados.email.toLowerCase();
      const cookie = await peloGoogle(tokenDoConvite, dados.email);
      await cadastrarPeloGoogle(cookie, campo).expect(400);
      expect(await userRepository.findOneBy({ email })).toBeNull();
      expect(await pendentes(email)).toBe(1);
    },
    30000,
  );

  it('⚠️ Google + convite: conta sem senha, vinculada, colaboradora com a função, logada', async () => {
    const { dados, tokenDoConvite, funcao } = await convidarQuemNaoTemConta();
    const cookie = await peloGoogle(tokenDoConvite, dados.email);

    // O 2º passo sabe que veio de um convite
    const pendente = await request(app.getHttpServer())
      .get('/user/auth/google/cadastro')
      .set('Cookie', cookie)
      .expect(200);
    expect(pendente.body.convite).toBe(tokenDoConvite);

    const resposta = await cadastrarPeloGoogle(cookie).expect(201);

    expect(resposta.body).toHaveProperty('access_token');
    expect(String(resposta.headers['set-cookie'])).toMatch(/refresh_token=/);
    const usuario = await userRepository.findOneBy({
      email: dados.email.toLowerCase(),
    });
    expect(usuario.googleId).toMatch(/^g-/);
    expect(usuario.emailConfirmSended).toBeNull();
    expect(perfilPrincipal(usuario.roles)?.id).toBe(funcao.id);
    await esperarGravacaoDupla(dataSource, usuario.id, funcao.id);
    const [{ password }] = await dataSource.query(
      'SELECT password FROM users WHERE id = ?',
      [usuario.id],
    );
    expect(password).toBeNull();
    const colaborador = await dataSource
      .getRepository('Collaborator')
      .findOne({ where: { user: { id: usuario.id } } });
    expect(colaborador).toBeTruthy();
    await esperarDadosSoNoColaborador(usuario.id, {
      firstName: 'Bia',
      lastName: 'Lima',
      phone: '11988880000',
    });
    expect(await nomeSocialDoColaborador(usuario.id)).toEqual([
      { social_name: 'Nina', use_social_name: 1 },
    ]);
  }, 30000);

  it('⚠️ conta Google com OUTRO email: recusa, e a conta NÃO é criada', async () => {
    const { tokenDoConvite } = await convidarQuemNaoTemConta();
    const outro = `outra.${Date.now()}@gmail.com`;
    const cookie = await peloGoogle(tokenDoConvite, outro);

    const { body } = await cadastrarPeloGoogle(cookie).expect(400);

    expect(body.message).toMatch(/tem de usar o email/);
    expect(await userRepository.findOneBy({ email: outro })).toBeNull();
  }, 30000);

  it('⚠️ se o vínculo falha, a conta pelo Google também NÃO fica', async () => {
    const { dados, tokenDoConvite } = await convidarQuemNaoTemConta();
    const cookie = await peloGoogle(tokenDoConvite, dados.email);
    const vincular = jest
      .spyOn(app.get(ConviteColaboradorService) as any, 'vincular')
      .mockRejectedValueOnce(new Error('falhou no meio'));

    await cadastrarPeloGoogle(cookie).expect(500);

    vincular.mockRestore();
    expect(
      await userRepository.findOneBy({ email: dados.email.toLowerCase() }),
    ).toBeNull();
  }, 30000);

  it('convite venceu no meio: 400 sem conta — e dá para concluir sem o convite', async () => {
    const { dados, tokenDoConvite } = await convidarQuemNaoTemConta();
    const cookie = await peloGoogle(tokenDoConvite, dados.email);
    await dataSource
      .getRepository(ConviteColaborador)
      .update(
        { email: dados.email.toLowerCase() },
        { expiraEm: new Date(Date.now() - 1000) },
      );

    await cadastrarPeloGoogle(cookie).expect(400);
    expect(
      await userRepository.findOneBy({ email: dados.email.toLowerCase() }),
    ).toBeNull();

    // O mesmo cadastro pendente, pelo caminho sem convite (card 02)
    await request(app.getHttpServer())
      .post('/user/auth/google/cadastro')
      .set('Cookie', cookie)
      .send(segundoPasso)
      .expect(201);
    const usuario = await userRepository.findOneBy({
      email: dados.email.toLowerCase(),
    });
    // 066/05a: conta nova nasce sem perfil
    expect(usuario.roles).toEqual([]);
  }, 30000);

  it('cadastro pendente que não veio de convite: 400', async () => {
    const email = `semconvite.${Date.now()}@gmail.com`;
    const ida = await request(app.getHttpServer())
      .get('/user/auth/google')
      .expect(302);
    const state = new URL(ida.headers.location).searchParams.get('state');
    const nonce = [ida.headers['set-cookie']]
      .flat()
      .find((c: string) => c.startsWith('google_state='))
      .split(';')[0];
    const volta = await request(app.getHttpServer())
      .get('/user/auth/google/callback')
      .query({
        state,
        code: JSON.stringify({
          googleId: `g-${Date.now()}`,
          email,
          firstName: 'A',
          lastName: 'B',
        }),
      })
      .set('Cookie', nonce);
    const cookie = [volta.headers['set-cookie']]
      .flat()
      .find((c: string) => c.startsWith('google_cadastro='))
      .split(';')[0];

    await cadastrarPeloGoogle(cookie).expect(400);
  }, 30000);

  it('?convite= sem a forma de um token é descartado no state', async () => {
    const { dados } = await convidarQuemNaoTemConta();
    const cookie = await peloGoogle('../x', dados.email);

    const pendente = await request(app.getHttpServer())
      .get('/user/auth/google/cadastro')
      .set('Cookie', cookie)
      .expect(200);
    expect(pendente.body.convite).toBeUndefined();
  }, 30000);

  // ── Correção: quem gerencia colaboradores também convida ──────────────

  it('⚠️ gerenciarColaboradores convida com função comum, e NÃO com a de admin', async () => {
    /*
      Um gestor de verdade: colaborador do cursinho com uma função que tem
      gerenciarColaboradores (e não gerenciarPermissoesCursinho), que entrou
      pelo próprio convite.
    */
    const cursinho = await cursinhoComAdmin();
    const funcaoGestor = await partnerPrepCourseService.createRole(
      {
        name: `Gestor ${Date.now()}`,
        base: false,
        gerenciarColaboradores: true,
      } as any,
      cursinho.admin.id,
    );
    const funcaoAdmin = await partnerPrepCourseService.createRole(
      {
        name: `Coordenação ${Date.now()}`,
        base: false,
        gerenciarPermissoesCursinho: true,
      } as any,
      cursinho.admin.id,
    );
    const dto = CreateUserDtoInputFaker();
    await userService.create(dto);
    const gestor = await userRepository.findOneBy({ email: dto.email });
    moduleEmail().sendConviteColaborador.mockClear();
    await convidar(cursinho.token, dto.email, funcaoGestor.id).expect(201);
    const { token: conviteDoGestor } =
      moduleEmail().sendConviteColaborador.mock.calls[0][0];
    const tokenDoGestor = await jwtService.signAsync({
      user: { id: gestor.id },
    });
    await aceitar(tokenDoGestor, conviteDoGestor).expect(201);

    await convidar(
      tokenDoGestor,
      `comum.${Date.now()}@x.com`,
      cursinho.funcao.id,
    ).expect(201);
    const { body } = await convidar(
      tokenDoGestor,
      `escalada.${Date.now()}@x.com`,
      funcaoAdmin.id,
    ).expect(403);

    expect(body.message).toMatch(/Só o administrador/);
  }, 30000);

  // ── tickets/066 07b: convite com várias funções ───────────────────────

  describe('várias funções (066/07b)', () => {
    const convidarCom = (token: string, email: string, roleIds: string[]) =>
      request(app.getHttpServer())
        .post('/convites-colaborador')
        .set({ Authorization: `Bearer ${token}` })
        .send({ email, roleIds });

    const outraFuncao = (adminId: string, extra: object = {}) =>
      partnerPrepCourseService.createRole(
        {
          name: `Monitor ${Date.now()}-${Math.random()}`,
          base: false,
          ...extra,
        } as any,
        adminId,
      );

    it('convite com 2 funções → aceitar → a pessoa fica com as 2; quem já tinha perfil de plataforma FICA com ele (D6)', async () => {
      const cursinho = await cursinhoComAdmin();
      const monitor = await outraFuncao(cursinho.admin.id);
      const dto = CreateUserDtoInputFaker();
      await userService.create(dto);
      const convidada = await userRepository.findOneBy({ email: dto.email });
      const plataforma = await dataSource.getRepository('Role').save({
        name: `plat-${Date.now()}`,
        criarQuestao: true,
      });
      await userRepository.definirPerfis(convidada.id, [plataforma.id]);

      moduleEmail().sendConviteColaborador.mockClear();
      const { body } = await convidarCom(cursinho.token, dto.email, [
        cursinho.funcao.id,
        monitor.id,
      ]).expect(201);
      expect(body.funcoes.map((f: { id: string }) => f.id).sort()).toEqual(
        [cursinho.funcao.id, monitor.id].sort(),
      );
      const enviado = moduleEmail().sendConviteColaborador.mock.calls[0][0];
      expect(enviado.funcao).toMatch(/ e /);

      const porToken = await request(app.getHttpServer())
        .get(`/convites-colaborador/por-token/${enviado.token}`)
        .expect(200);
      expect(porToken.body.funcoes.sort()).toEqual(
        [cursinho.funcao.name, monitor.name].sort(),
      );

      const tokenDeLogin = await jwtService.signAsync({
        user: { id: convidada.id },
      });
      await aceitar(tokenDeLogin, enviado.token).expect(201);
      const usuario = await userRepository.findOneBy({ id: convidada.id });
      expect(usuario.roles.map((r) => r.id).sort()).toEqual(
        [cursinho.funcao.id, monitor.id, plataforma.id].sort(),
      );
    }, 30000);

    it('trocar as funções de um convite pendente', async () => {
      const cursinho = await cursinhoComAdmin();
      const monitor = await outraFuncao(cursinho.admin.id);
      const { body: criado } = await convidarCom(
        cursinho.token,
        `troca.${Date.now()}@x.com`,
        [cursinho.funcao.id],
      ).expect(201);

      const { body } = await request(app.getHttpServer())
        .patch(`/convites-colaborador/${criado.id}`)
        .set({ Authorization: `Bearer ${cursinho.token}` })
        .send({ roleIds: [monitor.id, cursinho.funcao.id] })
        .expect(200);
      expect(body.funcoes).toHaveLength(2);
      const salvo = await dataSource
        .getRepository(ConviteColaborador)
        .findOne({ where: { id: criado.id }, relations: ['roles'] });
      expect(salvo.roles.map((r) => r.id).sort()).toEqual(
        [monitor.id, cursinho.funcao.id].sort(),
      );
    }, 30000);

    it('⚠️ função de outro cursinho na lista ❌ 400; lista vazia ❌ 400', async () => {
      const cursinho = await cursinhoComAdmin();
      const outro = await cursinhoComAdmin();
      const email = `ruim.${Date.now()}@x.com`;
      await convidarCom(cursinho.token, email, [
        cursinho.funcao.id,
        outro.funcao.id,
      ]).expect(400);
      await convidarCom(cursinho.token, email, []).expect(400);
      expect(await pendentes(email)).toBe(0);
    }, 30000);

    it('⚠️ escalada: quem só gerencia colaboradores não convida com uma função de admin no meio da lista', async () => {
      const cursinho = await cursinhoComAdmin();
      const funcaoGestor = await outraFuncao(cursinho.admin.id, {
        gerenciarColaboradores: true,
      });
      // `zz`: a de admin NÃO é a principal (menor nome) — não basta olhar a 1ª
      const funcaoAdmin = await outraFuncao(cursinho.admin.id, {
        name: `zz-Coordenação ${Date.now()}`,
        gerenciarPermissoesCursinho: true,
      });
      const dto = CreateUserDtoInputFaker();
      await userService.create(dto);
      const gestor = await userRepository.findOneBy({ email: dto.email });
      moduleEmail().sendConviteColaborador.mockClear();
      await convidarCom(cursinho.token, dto.email, [funcaoGestor.id]).expect(
        201,
      );
      const { token } = moduleEmail().sendConviteColaborador.mock.calls[0][0];
      const tokenDoGestor = await jwtService.signAsync({
        user: { id: gestor.id },
      });
      await aceitar(tokenDoGestor, token).expect(201);

      const email = `escalada.${Date.now()}@x.com`;
      await convidarCom(tokenDoGestor, email, [
        cursinho.funcao.id,
        funcaoAdmin.id,
      ]).expect(403);
      expect(await pendentes(email)).toBe(0);

      // trocar um convite pendente para uma lista com a de admin no meio
      const { body: criado } = await convidarCom(
        tokenDoGestor,
        `comum2.${Date.now()}@x.com`,
        [cursinho.funcao.id],
      ).expect(201);
      await request(app.getHttpServer())
        .patch(`/convites-colaborador/${criado.id}`)
        .set({ Authorization: `Bearer ${tokenDoGestor}` })
        .send({ roleIds: [cursinho.funcao.id, funcaoAdmin.id] })
        .expect(403);
    }, 30000);

    it('⚠️ quem aceita NÃO fica com perfil de OUTRO cursinho (sobra de antes) — só o de plataforma fica', async () => {
      const cursinho = await cursinhoComAdmin();
      const outro = await cursinhoComAdmin();
      const dto = CreateUserDtoInputFaker();
      await userService.create(dto);
      const convidada = await userRepository.findOneBy({ email: dto.email });
      const plataforma = await dataSource.getRepository('Role').save({
        name: `plat-${Date.now()}`,
        criarQuestao: true,
      });
      // perfil do outro cursinho SEM vínculo (como o dashRoles dava até o 07a)
      await userRepository.definirPerfis(convidada.id, [
        outro.funcao.id,
        plataforma.id,
      ]);

      moduleEmail().sendConviteColaborador.mockClear();
      await convidarCom(cursinho.token, dto.email, [cursinho.funcao.id]).expect(
        201,
      );
      const { token } = moduleEmail().sendConviteColaborador.mock.calls[0][0];
      await aceitar(
        await jwtService.signAsync({ user: { id: convidada.id } }),
        token,
      ).expect(201);

      const usuario = await userRepository.findOneBy({ id: convidada.id });
      expect(usuario.roles.map((r) => r.id).sort()).toEqual(
        [cursinho.funcao.id, plataforma.id].sort(),
      );
    }, 30000);
  });
});
