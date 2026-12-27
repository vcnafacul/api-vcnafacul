import { chaveDosColaboradoresDoCursinho } from 'src/modules/prepCourse/collaborator/cache-dos-colaboradores';
import { CacheService } from 'src/shared/modules/cache/cache.service';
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
import { criarCursinhoComRepresentante } from './utils/cursinho';

jest.mock('src/shared/services/email/email.service');
jest.mock('src/shared/services/blob/blob-service.ts');
jest.mock('src/shared/services/webhooks/discord.ts');

/** tickets/075 02 — o representante entra por convite da administração. */
describe('Convite de representante (e2e)', () => {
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
    metodo: 'get' | 'post' | 'put' | 'patch' | 'delete',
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

  const nome = (n: string) => `${n} ${Date.now()}-${Math.random()}`;
  const perfil = (permissoes: object) =>
    roleService.create({
      name: nome('Perfil'),
      base: false,
      ...permissoes,
    } as any);
  /** Só `alterarPermissao`, sem cursinho: a administração do projeto. */
  let admin: string;
  let base: Role;
  let outroBase: Role;
  let deProjeto: Role;
  beforeAll(async () => {
    admin = (await novoUsuario(await perfil({ alterarPermissao: true }))).id;
    base = await perfil({ base: true, gerenciarPermissoesCursinho: true });
    outroBase = await perfil({ base: true });
    deProjeto = await perfil({ criarQuestao: true });
  }, 30000);

  const novoGeo = () => geoService.create(CreateGeoDTOInputFaker());
  /** Cursinho com representante já definido, um gestor e um professor. */
  const novoCursinho = async () => {
    const rep = await novoUsuario(
      await roleService.findOneBy({ name: 'admin' }),
    );
    const geo = await novoGeo();
    const { id } = await criarCursinhoComRepresentante(app, geo.id, rep.id);
    const funcao = (n: string, permissoes: object) =>
      cursinhos.createRole(
        { name: nome(n), base: false, ...permissoes } as any,
        rep.id,
      ) as Promise<Role>;
    const professor = await funcao('Professor', {});
    const gestao = await funcao('Gestão', { gerenciarColaboradores: true });
    const coordenacao = await funcao('Coordenação', {
      gerenciarPermissoesCursinho: true,
    });
    await atualizarComPerfil(userRepository, rep, coordenacao);
    const gestor = await novoUsuario(gestao);
    await membro(id, gestor.id);
    return {
      id,
      nome: geo.name,
      rep: rep.id,
      gestor: gestor.id,
      professor,
      coordenacao,
    };
  };
  type Cursinho = Awaited<ReturnType<typeof novoCursinho>>;
  const membro = (cursinhoId: string, userId: string, ativo = true) =>
    inserirColaborador(dataSource, { userId, cursinhoId, ativo });

  // mock no protótipo: cada módulo tem a sua instância do EmailService
  const enviado = () =>
    EmailService.prototype.sendRepresentativeInvite as jest.Mock;
  beforeEach(() => enviado().mockReset());
  const ultimoToken = () => enviado().mock.calls.at(-1)[0].token as string;

  const convidar = (
    c: { id: string },
    email: string,
    corpo: object = {},
    quem = admin,
  ) =>
    chamar('post', `/partner-prep-course/${c.id}/representative-invite`, quem, {
      email,
      roleIds: [base.id],
      previousRepresentativeRoleIds: [outroBase.id],
      ...corpo,
    });
  const vencer = (id: string) =>
    dataSource.query(
      `UPDATE convites_colaborador SET expira_em = '2020-01-01'
       WHERE partner_prep_course_id = ?`,
      [id],
    );
  const reenviar = (id: string) =>
    chamar(
      'post',
      `/partner-prep-course/${id}/representative-invite/resend`,
      admin,
    );
  /** O convite do gestor, como professor. Devolve o token. */
  const convidarColaborador = async (c: Cursinho, email: string) => {
    const mock = EmailService.prototype.sendConviteColaborador as jest.Mock;
    mock.mockClear();
    const r = await chamar('post', '/convites-colaborador', c.gestor, {
      email,
      roleIds: [c.professor.id],
    });
    expect(r.status).toBe(201);
    return mock.mock.calls[0][0].token as string;
  };
  const promover = (c: Cursinho, userId: string, corpo: object = {}) =>
    chamar('put', `/partner-prep-course/representative/${c.id}`, admin, {
      representative: userId,
      roleIds: [base.id],
      previousRepresentativeRoleIds: [c.professor.id],
      ...corpo,
    });
  const dados = {
    firstName: 'Ana',
    lastName: 'Souza',
    useSocialName: false,
    phone: '11988880000',
  };
  const aceitar = (userId: string, token = ultimoToken()) =>
    chamar('post', '/convites-colaborador/aceitar', userId, { token, dados });
  const representanteDe = async (id: string) =>
    (
      await dataSource.query(
        'SELECT representative AS id FROM partner_prep_course WHERE id = ?',
        [id],
      )
    )[0].id as string | null;
  const funcoesDe = async (userId: string) =>
    (
      await dataSource.query(
        'SELECT role_id AS id FROM users_roles WHERE user_id = ?',
        [userId],
      )
    )
      .map((r: { id: string }) => r.id)
      .sort();
  const dar = (userId: string, ...roles: Role[]) =>
    Promise.all(
      roles.map((r) =>
        dataSource.query(
          'INSERT INTO users_roles (user_id, role_id) VALUES (?, ?)',
          [userId, r.id],
        ),
      ),
    );
  const colaboradores = (cursinhoId: string) =>
    dataSource.query(
      `SELECT user_id AS userId, actived AS ativo, first_name AS firstName,
              description
       FROM collaborators
       WHERE partner_prep_course_id = ? AND deleted_at IS NULL`,
      [cursinhoId],
    ) as Promise<
      {
        userId: string;
        ativo: number;
        firstName: string;
        description: string;
      }[]
    >;
  const detalhe = async (id: string) =>
    (await chamar('get', `/partner-prep-course/${id}`, admin)).body;
  const criarCursinho = async (corpo: object) => {
    const geo = await novoGeo();
    const r = await chamar('post', '/partner-prep-course', admin, {
      geoId: geo.id,
      roleIds: [base.id],
      ...corpo,
    });
    return { r, geoId: geo.id };
  };
  const existeCursinhoEm = async (geoId: string) =>
    (
      await dataSource.query(
        'SELECT 1 FROM partner_prep_course WHERE geo_id = ?',
        [geoId],
      )
    ).length > 0;

  describe('criar o cursinho', () => {
    it('⚠️ nasce sem representante e sem colaborador; no aceite, a pessoa vira os dois', async () => {
      const pessoa = await novoUsuario(deProjeto);
      const { r } = await criarCursinho({
        representativeEmail: pessoa.email.toUpperCase(),
      });
      expect(r.status).toBe(201);
      expect(r.body).toMatchObject({
        representative: null,
        numberMembers: 0,
        representativeInvite: {
          email: pessoa.email.toLowerCase(),
          status: 'pendente',
          emailSent: true,
          roles: [{ id: base.id, name: base.name }],
        },
      });
      expect(JSON.stringify(r.body)).not.toContain(ultimoToken());
      const { id } = r.body;
      expect(await colaboradores(id)).toEqual([]);

      const lista = await chamar(
        'get',
        '/partner-prep-course?page=1&limit=100',
        admin,
      );
      expect(
        lista.body.data.find((c: { id: string }) => c.id === id)
          .representativeInvite,
      ).toMatchObject({ status: 'pendente' });

      const pagina = await chamar(
        'get',
        `/convites-colaborador/por-token/${ultimoToken()}`,
        pessoa.id,
      );
      expect(pagina.body).toMatchObject({
        type: 'representative',
        temConta: true,
      });

      expect((await aceitar(pessoa.id)).status).toBe(201);
      expect(await representanteDe(id)).toBe(pessoa.id);
      expect(await colaboradores(id)).toEqual([
        {
          userId: pessoa.id,
          ativo: 1,
          firstName: 'Ana',
          description: 'Representante Cursinho',
        },
      ]);
      // o perfil de projeto que já tinha fica
      expect(await funcoesDe(pessoa.id)).toEqual(
        [base.id, deProjeto.id].sort(),
      );
      expect(await detalhe(id)).toMatchObject({
        representative: { id: pessoa.id },
        representativeInvite: null,
      });
    }, 30000);

    it('sem conta: cadastra pelo convite e já representa', async () => {
      const conta = CreateUserDtoInputFaker();
      const { r } = await criarCursinho({ representativeEmail: conta.email });
      expect(r.status).toBe(201);
      const cadastro = await request(app.getHttpServer())
        .post('/convites-colaborador/cadastrar')
        .send({ ...conta, token: ultimoToken() });
      expect(cadastro.status).toBe(201);
      const user = await userRepository.findOneBy({
        email: conta.email.toLowerCase(),
      });
      expect(await representanteDe(r.body.id)).toBe(user.id);
      expect(await funcoesDe(user.id)).toEqual([base.id]);
    }, 30000);

    it('⚠️ ativa em outro cursinho → 409 com o nome, e o cursinho não é criado', async () => {
      const outro = await novoCursinho();
      const pessoa = await novoUsuario();
      await membro(outro.id, pessoa.id);
      const { r, geoId } = await criarCursinho({
        representativeEmail: pessoa.email,
      });
      expect(r.status).toBe(409);
      expect(r.body).toMatchObject({
        code: 'ACTIVE_IN_ANOTHER_PREP_COURSE',
        prepCourseName: outro.nome,
      });
      expect(await existeCursinhoEm(geoId)).toBe(false);
      expect(enviado()).not.toHaveBeenCalled();
    }, 30000);

    it('inativa em outro cursinho pode; perfil que não é base, não', async () => {
      const outro = await novoCursinho();
      const pessoa = await novoUsuario();
      await membro(outro.id, pessoa.id, false);
      for (const roleIds of [[], [deProjeto.id], [outro.professor.id]]) {
        const { r, geoId } = await criarCursinho({
          representativeEmail: pessoa.email,
          roleIds,
        });
        expect(r.status).toBe(400);
        expect(await existeCursinhoEm(geoId)).toBe(false);
      }
      const { r } = await criarCursinho({ representativeEmail: pessoa.email });
      expect(r.status).toBe(201);
      expect((await aceitar(pessoa.id)).status).toBe(201);
    }, 30000);

    it('email que não sai não desfaz o cursinho; reenviar vale', async () => {
      const pessoa = await novoUsuario();
      enviado().mockRejectedValueOnce(new Error('smtp fora'));
      const { r } = await criarCursinho({ representativeEmail: pessoa.email });
      expect(r.status).toBe(201);
      expect(r.body.representativeInvite.emailSent).toBe(false);
      const velho = ultimoToken();
      const reenvio = await chamar(
        'post',
        `/partner-prep-course/${r.body.id}/representative-invite/resend`,
        admin,
      );
      expect(reenvio.status).toBe(201);
      expect(reenvio.body.emailSent).toBe(true);
      expect((await aceitar(pessoa.id, velho)).status).toBe(404);
      expect((await aceitar(pessoa.id)).status).toBe(201);
    }, 30000);
  });

  describe('trocar por convite', () => {
    it('⚠️ o antigo segue até o aceite; depois é colaborador com o perfil novo', async () => {
      const c = await novoCursinho();
      // o de projeto fica; o base antigo sai junto com a função do cursinho
      await dar(c.rep, deProjeto, base);
      const antes = await funcoesDe(c.rep);
      const pessoa = await novoUsuario();
      expect((await convidar(c, pessoa.email)).status).toBe(201);
      expect(await representanteDe(c.id)).toBe(c.rep);
      expect(await funcoesDe(c.rep)).toEqual(antes);

      expect((await aceitar(pessoa.id)).status).toBe(201);
      expect(await representanteDe(c.id)).toBe(pessoa.id);
      expect(await funcoesDe(c.rep)).toEqual(
        [deProjeto.id, outroBase.id].sort(),
      );
      const antigo = (await colaboradores(c.id)).find(
        (x) => x.userId === c.rep,
      );
      expect(Number(antigo.ativo)).toBe(1);
    }, 30000);

    it('sem perfil para o antigo → 400; ele próprio → 409', async () => {
      const c = await novoCursinho();
      const pessoa = await novoUsuario();
      const r = await convidar(c, pessoa.email, {
        previousRepresentativeRoleIds: undefined,
      });
      expect(r.status).toBe(400);
      expect(r.body.message).toContain('representante atual');
      const rep = await userRepository.findOneBy({ id: c.rep });
      expect((await convidar(c, rep.email)).status).toBe(409);
      expect(enviado()).not.toHaveBeenCalled();
    }, 30000);

    it('o antigo deixou o cargo antes do aceite: os perfis dele não mudam', async () => {
      const c = await novoCursinho();
      const pessoa = await novoUsuario();
      await convidar(c, pessoa.email);
      await dataSource.query(
        'UPDATE partner_prep_course SET representative = NULL WHERE id = ?',
        [c.id],
      );
      expect((await aceitar(pessoa.id)).status).toBe(201);
      expect(await representanteDe(c.id)).toBe(pessoa.id);
      expect(await funcoesDe(c.rep)).toEqual([c.coordenacao.id]);
    }, 30000);

    it('convidar outra pessoa cancela o convite anterior', async () => {
      const c = await novoCursinho();
      const [a, b] = [await novoUsuario(), await novoUsuario()];
      await dataSource.query('UPDATE users SET nickname = ? WHERE id = ?', [
        'Apelido',
        a.id,
      ]);
      await convidar(c, a.email);
      expect(enviado().mock.calls.at(-1)[0].nome).toBe('Apelido'); // 073/07a
      const daPrimeira = ultimoToken();
      await convidar(c, b.email);
      const r = await aceitar(a.id, daPrimeira);
      expect(r.status).toBe(400);
      expect(r.body.message).toContain('equipe Você na Facul');
      expect((await detalhe(c.id)).representativeInvite.email).toBe(
        b.email.toLowerCase(),
      );
      expect((await aceitar(b.id)).status).toBe(201);
    }, 30000);

    it('dois convites ao mesmo tempo: fica um só em aberto', async () => {
      const c = await novoCursinho();
      const pessoas = [await novoUsuario(), await novoUsuario()];
      const respostas = await Promise.all(
        pessoas.map((p) => convidar(c, p.email)),
      );
      expect(respostas.map((r) => r.status)).toEqual([201, 201]);
      const abertos = await dataSource.query(
        `SELECT id FROM convites_colaborador
         WHERE partner_prep_course_id = ? AND status = 'pendente'`,
        [c.id],
      );
      expect(abertos).toHaveLength(1);
    }, 30000);

    it('⚠️ falha no meio do aceite não deixa nada pela metade', async () => {
      const c = await novoCursinho();
      const pessoa = await novoUsuario();
      await convidar(c, pessoa.email);
      // representa outro cursinho sem ser colaboradora dele (dado antigo)
      const outro = await novoCursinho();
      await dataSource.query(
        'UPDATE partner_prep_course SET representative = ? WHERE id = ?',
        [pessoa.id, outro.id],
      );
      const r = await aceitar(pessoa.id);
      expect(r.status).toBe(409);
      expect(r.body.message).toBe('Esta conta já representa outro cursinho.');
      expect(await representanteDe(c.id)).toBe(c.rep);
      expect(await funcoesDe(c.rep)).toEqual([c.coordenacao.id]);
      expect(await funcoesDe(pessoa.id)).toEqual([]);
      expect(
        (await colaboradores(c.id)).some((x) => x.userId === pessoa.id),
      ).toBe(false);
      expect((await detalhe(c.id)).representativeInvite.status).toBe(
        'pendente',
      );
      // e o admin não consegue convidá-la para mais um
      const novo = await convidar(c, pessoa.email);
      expect(novo.status).toBe(409);
      expect(novo.body).toMatchObject({
        code: 'REPRESENTS_ANOTHER_PREP_COURSE',
        prepCourseName: outro.nome,
      });
    }, 30000);

    it('vencido: aparece como expirado, não é aceito e pode ser reenviado', async () => {
      const c = await novoCursinho();
      const pessoa = await novoUsuario();
      await convidar(c, pessoa.email);
      await vencer(c.id);
      expect((await detalhe(c.id)).representativeInvite.status).toBe(
        'expirado',
      );
      expect((await aceitar(pessoa.id)).status).toBe(400);
      const r = await chamar(
        'post',
        `/partner-prep-course/${c.id}/representative-invite/resend`,
        admin,
      );
      expect(r.body.status).toBe('pendente');
      expect((await aceitar(pessoa.id)).status).toBe(201);
    }, 30000);

    it('⚠️ reenviar o vencido com convite de colaborador para o mesmo email: vale o do admin', async () => {
      const c = await novoCursinho();
      const pessoa = await novoUsuario();
      await convidar(c, pessoa.email);
      await vencer(c.id);
      const doGestor = await convidarColaborador(c, pessoa.email);
      const r = await reenviar(c.id);
      expect(r.status).toBe(201);
      expect((await aceitar(pessoa.id, doGestor)).status).toBe(400);
      expect((await aceitar(pessoa.id)).status).toBe(201);
      expect(await representanteDe(c.id)).toBe(pessoa.id);
    }, 30000);

    it('⚠️ reenviar para quem já entrou num cursinho → 409 com o código, sem email', async () => {
      const [c, outro] = [await novoCursinho(), await novoCursinho()];
      const [daqui, deFora] = [await novoUsuario(), await novoUsuario()];
      await convidar(c, daqui.email);
      await membro(c.id, daqui.id);
      expect((await reenviar(c.id)).body).toMatchObject({
        code: 'COLLABORATOR_OF_THIS_PREP_COURSE',
        userId: daqui.id,
      });
      await convidar(c, deFora.email);
      await membro(outro.id, deFora.id);
      enviado().mockClear();
      const r = await reenviar(c.id);
      expect(r.status).toBe(409);
      expect(r.body).toMatchObject({
        code: 'ACTIVE_IN_ANOTHER_PREP_COURSE',
        prepCourseName: outro.nome,
      });
      expect(enviado()).not.toHaveBeenCalled();
    }, 30000);

    it('⚠️ a promoção de um colaborador cancela o convite em aberto', async () => {
      const c = await novoCursinho();
      const pessoa = await novoUsuario();
      await convidar(c, pessoa.email);
      expect((await promover(c, c.gestor)).status).toBe(200);
      expect((await aceitar(pessoa.id)).status).toBe(400);
      expect(await representanteDe(c.id)).toBe(c.gestor);
    }, 30000);

    it('⚠️ convidar outra pessoa enquanto a primeira aceita: sem erro 500', async () => {
      for (let i = 0; i < 5; i++) {
        const c = await novoCursinho();
        const [a, b] = [await novoUsuario(), await novoUsuario()];
        await convidar(c, a.email);
        const token = ultimoToken();
        const [aceite, convite] = await Promise.all([
          aceitar(a.id, token),
          convidar(c, b.email),
        ]);
        expect([aceite.status, convite.status].every((s) => s < 500)).toBe(
          true,
        );
        expect(await representanteDe(c.id)).toBe(
          aceite.status === 201 ? a.id : c.rep,
        );
      }
    }, 30000);

    it('cancelar: o link deixa de valer, e não há mais o que cancelar', async () => {
      const c = await novoCursinho();
      const pessoa = await novoUsuario();
      await convidar(c, pessoa.email);
      const rota = `/partner-prep-course/${c.id}/representative-invite`;
      expect((await chamar('delete', rota, admin)).status).toBe(200);
      expect((await detalhe(c.id)).representativeInvite).toBeNull();
      expect((await aceitar(pessoa.id)).status).toBe(400);
      expect((await chamar('delete', rota, admin)).status).toBe(404);
      expect((await chamar('post', `${rota}/resend`, admin)).status).toBe(404);
    }, 30000);
  });

  it('⚠️ quem representou um cursinho não administra o próximo em que entra', async () => {
    const [a, b] = [await novoCursinho(), await novoCursinho()];
    const pessoa = await novoUsuario();
    await convidar(a, pessoa.email);
    await aceitar(pessoa.id);
    const daAdministracao = await perfil({
      base: true,
      alterarPermissao: true,
      gerenciarPermissoesCursinho: true,
    });
    // sai de A, mas o perfil base fica (é de plataforma)
    await promover(a, a.gestor, {
      previousRepresentativeRoleIds: [base.id, outroBase.id],
    });
    await dar(pessoa.id, deProjeto, daAdministracao);
    await dataSource.query(
      'UPDATE collaborators SET actived = 0 WHERE user_id = ?',
      [pessoa.id],
    );
    expect(await funcoesDe(pessoa.id)).toContain(base.id);

    const token = await convidarColaborador(b, pessoa.email);
    expect((await aceitar(pessoa.id, token)).status).toBe(201);
    // sai só o base que administra cursinho e não é da administração do projeto
    expect(await funcoesDe(pessoa.id)).toEqual(
      [b.professor.id, outroBase.id, deProjeto.id, daAdministracao.id].sort(),
    );
  }, 30000);

  it('⚠️ reativar: quem representou outro cursinho volta sem o base que administra; quem só esteve aqui, com ele', async () => {
    const [a, b] = [await novoCursinho(), await novoCursinho()];
    const pessoa = await novoUsuario();
    await membro(b.id, pessoa.id, false);
    await convidar(a, pessoa.email);
    await aceitar(pessoa.id);
    await chamar('put', `/partner-prep-course/representative/${a.id}`, admin, {
      representative: a.gestor,
      roleIds: [outroBase.id],
      previousRepresentativeRoleIds: [base.id],
    });
    const ativar = async (c: Cursinho, ativo: boolean) => {
      const [{ id }] = await dataSource.query(
        `SELECT id FROM collaborators
         WHERE user_id = ? AND partner_prep_course_id = ?`,
        [pessoa.id, c.id],
      );
      return await chamar('patch', `/collaborator/${id}/active`, admin, {
        actived: ativo,
      });
    };
    expect((await ativar(a, false)).status).toBe(200);
    // quem saiu antes do 075/05 ainda tem o base
    expect(await funcoesDe(pessoa.id)).toEqual([]);
    await dar(pessoa.id, base);
    const volta = await ativar(b, true);
    expect(volta.status).toBe(200);
    expect(volta.body.funcaoRestaurada).toBe(false);
    expect(await funcoesDe(pessoa.id)).toEqual([]);

    // só esteve em um cursinho
    const daCasa = await novoUsuario(base);
    await membro(a.id, daCasa.id, false);
    const [{ id }] = await dataSource.query(
      'SELECT id FROM collaborators WHERE user_id = ?',
      [daCasa.id],
    );
    const r = await chamar('patch', `/collaborator/${id}/active`, admin, {
      actived: true,
    });
    expect(r.status).toBe(200);
    expect(await funcoesDe(daCasa.id)).toEqual([base.id]);
  }, 30000);

  describe('sair do cursinho tira o perfil base que o gerencia (075/05)', () => {
    /** Representou `c` e saiu do cargo com a função Professor e estes perfis. */
    const exRepresentante = async (c: Cursinho, ...perfis: Role[]) => {
      const pessoa = await novoUsuario();
      await convidar(c, pessoa.email);
      expect((await aceitar(pessoa.id)).status).toBe(201);
      await promover(c, c.gestor, {
        previousRepresentativeRoleIds: [c.professor.id, base.id],
      });
      await dar(pessoa.id, ...perfis);
      const [{ id }] = await dataSource.query(
        `SELECT id FROM collaborators
         WHERE user_id = ? AND partner_prep_course_id = ?`,
        [pessoa.id, c.id],
      );
      return { id: pessoa.id, colabId: id as string };
    };
    const ativar = (colabId: string, actived: boolean) =>
      chamar('patch', `/collaborator/${colabId}/active`, admin, { actived });
    const daAdministracao = () =>
      perfil({
        base: true,
        alterarPermissao: true,
        gerenciarPermissoesCursinho: true,
      });
    /** Exclui como um admin do cursinho, que não é o representante. */
    const excluir = async (c: Cursinho, colabId: string) => {
      const chefe = await novoUsuario(
        await perfil({
          gerenciarColaboradores: true,
          gerenciarPermissoesCursinho: true,
        }),
      );
      await membro(c.id, chefe.id);
      return await chamar(
        'patch',
        `/collaborator/${colabId}/excluir`,
        chefe.id,
        {},
      );
    };

    it('⚠️ inativado: sai; os outros de plataforma ficam, e reativar não o devolve', async () => {
      const c = await novoCursinho();
      const adm = await daAdministracao();
      const p = await exRepresentante(c, outroBase, deProjeto, adm);
      const ficam = [outroBase.id, deProjeto.id, adm.id];

      expect((await ativar(p.colabId, false)).status).toBe(200);
      expect(await funcoesDe(p.id)).toEqual([...ficam].sort());

      expect((await ativar(p.colabId, true)).status).toBe(200);
      expect(await funcoesDe(p.id)).toEqual([...ficam, c.professor.id].sort());
    }, 30000);

    it('⚠️ o próprio representante, inativado pela administração', async () => {
      const c = await novoCursinho();
      const pessoa = await novoUsuario();
      await convidar(c, pessoa.email);
      await aceitar(pessoa.id);
      const { representative } = await detalhe(c.id);
      expect(representative.id).toBe(pessoa.id);
      const r = await ativar(representative.collaboratorId, false);
      expect(r.status).toBe(200);
      expect(r.body.roles).toEqual([]);
      expect(await funcoesDe(pessoa.id)).toEqual([]);
      expect(await representanteDe(c.id)).toBeNull();
    }, 30000);

    it('⚠️ excluído: sai; os outros de plataforma ficam', async () => {
      const c = await novoCursinho();
      const adm = await daAdministracao();
      const p = await exRepresentante(c, outroBase, adm);
      expect((await excluir(c, p.colabId)).status).toBe(200);
      expect(await funcoesDe(p.id)).toEqual([outroBase.id, adm.id].sort());
    }, 30000);

    it('⚠️ excluído de A, onde estava inativo, e representante de B: nada muda em B', async () => {
      const [a, b] = [await novoCursinho(), await novoCursinho()];
      const pessoa = await novoUsuario();
      const colabId = await membro(a.id, pessoa.id, false);
      await convidar(b, pessoa.email);
      expect((await aceitar(pessoa.id)).status).toBe(201);
      expect((await excluir(a, colabId)).status).toBe(200);
      expect(await funcoesDe(pessoa.id)).toEqual([base.id]);
      expect(await representanteDe(b.id)).toBe(pessoa.id);
    }, 30000);
  });

  it('⚠️ função de outro cursinho → 400 ao convidar e ao promover, nos dois perfis', async () => {
    const [c, outro] = [await novoCursinho(), await novoCursinho()];
    const pessoa = await novoUsuario();
    const alheia = [outro.professor.id];
    const respostas = [
      await convidar(c, pessoa.email, { roleIds: alheia }),
      await convidar(c, pessoa.email, {
        previousRepresentativeRoleIds: alheia,
      }),
      await promover(c, c.gestor, { roleIds: alheia }),
      await promover(c, c.gestor, { previousRepresentativeRoleIds: alheia }),
    ];
    expect(respostas.map((r) => r.status)).toEqual([400, 400, 400, 400]);
    expect(await representanteDe(c.id)).toBe(c.rep);
    expect(enviado()).not.toHaveBeenCalled();
  }, 30000);

  it('⚠️ o texto de representante acompanha o cargo; o escrito à mão fica', async () => {
    const c = await novoCursinho();
    const descricaoDe = async (userId: string) =>
      (await colaboradores(c.id)).find((x) => x.userId === userId).description;
    const descrever = (userId: string, texto: string) =>
      dataSource.query(
        'UPDATE collaborators SET description = ? WHERE user_id = ?',
        [texto, userId],
      );
    await descrever(c.gestor, '');
    expect(await descricaoDe(c.rep)).toBe('Representante Cursinho');
    await promover(c, c.gestor);
    expect(await descricaoDe(c.rep)).toBe('');
    expect(await descricaoDe(c.gestor)).toBe('Representante Cursinho');

    await descrever(c.gestor, 'Fundadora');
    const pessoa = await novoUsuario();
    await convidar(c, pessoa.email);
    const limpar = jest.spyOn(CacheService.prototype, 'del');
    await aceitar(pessoa.id);
    // senão a página pública mostraria o antigo por mais 5 minutos
    expect(limpar).toHaveBeenCalledWith(chaveDosColaboradoresDoCursinho(c.id));
    limpar.mockRestore();
    expect(await descricaoDe(c.gestor)).toBe('Fundadora');
    expect(await descricaoDe(pessoa.id)).toBe('Representante Cursinho');
  }, 30000);

  describe('promover quem já é colaborador', () => {
    it('⚠️ o convite responde 409 com os dados; confirmado, troca na hora', async () => {
      const c = await novoCursinho();
      const pessoa = await novoUsuario(c.professor);
      await membro(c.id, pessoa.id);
      const recusa = await convidar(c, pessoa.email);
      expect(recusa.status).toBe(409);
      expect(recusa.body).toMatchObject({
        code: 'COLLABORATOR_OF_THIS_PREP_COURSE',
        userId: pessoa.id,
        name: 'Colaborador Teste',
        active: true,
        roles: [{ id: c.professor.id, name: c.professor.name }],
      });
      expect(enviado()).not.toHaveBeenCalled();

      // um convite aberto para outra pessoa cai junto
      await convidar(c, (await novoUsuario()).email);
      const r = await promover(c, pessoa.id);
      expect(r.status).toBe(200);
      expect(r.body.id).toBe(pessoa.id);
      expect(await representanteDe(c.id)).toBe(pessoa.id);
      expect(await funcoesDe(pessoa.id)).toEqual([base.id]);
      expect(await funcoesDe(c.rep)).toEqual([c.professor.id]);
      expect((await detalhe(c.id)).representativeInvite).toBeNull();
    }, 30000);

    it('inativa neste cursinho: é reativada', async () => {
      const c = await novoCursinho();
      const pessoa = await novoUsuario();
      await membro(c.id, pessoa.id, false);
      expect((await convidar(c, pessoa.email)).body).toMatchObject({
        code: 'COLLABORATOR_OF_THIS_PREP_COURSE',
        active: false,
      });
      expect((await promover(c, pessoa.id)).status).toBe(200);
      const linha = (await colaboradores(c.id)).find(
        (x) => x.userId === pessoa.id,
      );
      expect(Number(linha.ativo)).toBe(1);
    }, 30000);

    it('não é daqui → 400; ativa em outro → 409; sem perfil do antigo → 400', async () => {
      const [c, outro] = [await novoCursinho(), await novoCursinho()];
      const pessoa = await novoUsuario();
      expect((await promover(c, pessoa.id)).status).toBe(400);
      await membro(c.id, pessoa.id, false);
      await membro(outro.id, pessoa.id);
      const r = await promover(c, pessoa.id);
      expect(r.status).toBe(409);
      expect(r.body.prepCourseName).toBe(outro.nome);
      const semPerfil = await promover(c, c.gestor, {
        previousRepresentativeRoleIds: [],
      });
      expect(semPerfil.status).toBe(400);
      expect(await representanteDe(c.id)).toBe(c.rep);
    }, 30000);

    it('⚠️ corpo antigo: sem perfis → 400; `force` não traz quem é de fora', async () => {
      const [c, outro] = [await novoCursinho(), await novoCursinho()];
      const pessoa = await novoUsuario();
      await membro(outro.id, pessoa.id);
      const antigo = await promover(c, c.gestor, {
        roleIds: undefined,
        force: true,
      });
      expect(antigo.status).toBe(400);
      expect((await promover(c, pessoa.id, { force: true })).status).toBe(409);
      expect(await representanteDe(c.id)).toBe(c.rep);
      const daqui = (await colaboradores(c.id)).map((x) => x.userId).sort();
      expect(daqui).toEqual([c.rep, c.gestor].sort());
    }, 30000);

    it('⚠️ aceite e promoção ao mesmo tempo: um representante só, sem erro 500', async () => {
      const c = await novoCursinho();
      const convidada = await novoUsuario();
      await convidar(c, convidada.email);
      const [aceite, promocao] = await Promise.all([
        aceitar(convidada.id),
        promover(c, c.gestor),
      ]);
      const status = [aceite.status, promocao.status];
      expect(status.filter((s) => s < 300)).toHaveLength(1);
      expect(status.every((s) => s < 500)).toBe(true);
      expect(await representanteDe(c.id)).toBe(
        aceite.status === 201 ? convidada.id : c.gestor,
      );
    }, 30000);
  });

  it('⚠️ o cursinho não vê nem altera o convite, e as rotas do admin são só dele', async () => {
    const c = await novoCursinho();
    const pessoa = await novoUsuario();
    const { body: convite } = await convidar(c, pessoa.email);
    for (const quem of [c.gestor, c.rep]) {
      const lista = await chamar('get', '/convites-colaborador', quem);
      expect(lista.body).toEqual([]);
      const rota = `/convites-colaborador/${convite.id}`;
      const status = [
        (await chamar('post', `${rota}/reenviar`, quem)).status,
        (await chamar('patch', rota, quem, { roleIds: [c.professor.id] }))
          .status,
        (await chamar('delete', rota, quem)).status,
      ];
      expect(status).toEqual([404, 404, 404]);

      const doAdmin = `/partner-prep-course/${c.id}/representative-`;
      const negadas = [
        (await convidar(c, pessoa.email, {}, quem)).status,
        (await chamar('post', `${doAdmin}invite/resend`, quem)).status,
        (await chamar('delete', `${doAdmin}invite`, quem)).status,
        (await chamar('get', `${doAdmin}roles`, quem)).status,
      ];
      expect(negadas).toEqual([403, 403, 403, 403]);

      const troca = await chamar(
        'put',
        `/partner-prep-course/representative/${c.id}`,
        quem,
        {
          representative: c.gestor,
          roleIds: [base.id],
          previousRepresentativeRoleIds: [c.professor.id],
        },
      );
      const criacao = await chamar('post', '/partner-prep-course', quem, {
        geoId: (await novoGeo()).id,
        representativeEmail: pessoa.email,
        roleIds: [base.id],
      });
      expect([troca.status, criacao.status]).toEqual([403, 403]);
    }
    expect((await aceitar(pessoa.id)).status).toBe(201);
  }, 30000);

  it('o admin recebe os perfis base e as funções deste cursinho', async () => {
    const [c, outro] = [await novoCursinho(), await novoCursinho()];
    const { body } = await chamar(
      'get',
      `/partner-prep-course/${c.id}/representative-roles`,
      admin,
    );
    const ids = body.map((r: { id: string }) => r.id);
    expect(ids).toEqual(
      expect.arrayContaining([base.id, outroBase.id, c.professor.id]),
    );
    expect(ids).not.toContain(deProjeto.id);
    expect(ids).not.toContain(outro.professor.id);
  }, 30000);
});
