import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import { AppModule } from 'src/app.module';
import { RoleSeedService } from 'src/db/seeds/1-role.seed';
import { RoleUpdateAdminSeedService } from 'src/db/seeds/2-role-update-admin.seed';
import { RoleService } from 'src/modules/role/role.service';
import { UserRepository } from 'src/modules/user/user.repository';
import { UserService } from 'src/modules/user/user.service';
import { EmailService } from 'src/shared/services/email/email.service';
import { DiscordWebhook } from 'src/shared/services/webhooks/discord';
import * as request from 'supertest';
import { CreateUserDtoInputFaker } from './faker/create-user.dto.input.faker';
import { DADOS_DO_COLABORADOR } from './utils/colaborador';
import { createNestAppTest } from './utils/createNestAppTest';
import { DataSource } from 'typeorm';
import { GeoRepository } from 'src/modules/geo/geo.repository';
import { PartnerPrepCourseService } from 'src/modules/prepCourse/partnerPrepCourse/partner-prep-course.service';
import { StatusApplication } from 'src/modules/prepCourse/studentCourse/enums/stastusApplication';
import { CreateGeoDTOInputFaker } from './faker/create-geo.dto.input.faker';
import { atualizarComPerfil } from './utils/gravacao-dupla';
import { criarCursinhoComRepresentante } from './utils/cursinho';

jest.mock('src/shared/services/email/email.service');
jest.mock('src/shared/services/webhooks/discord.ts');

/**
 * Listar e ler usuários exige `alterarPermissao` (card 01 de
 * `tela-de-usuarios`).
 *
 * ⚠️ **Com o `PermissionsGuard` REAL** — o `user.e2e` o substitui por um que
 * libera tudo, e por isso não pegaria esta regra. Antes, com só login,
 * qualquer aluno listava a base inteira com email e telefone.
 */
describe('GET /user e GET /user/:id — permissão (e2e)', () => {
  let app: INestApplication;
  let jwtService: JwtService;
  let userService: UserService;
  let userRepository: UserRepository;
  let roleService: RoleService;
  let dataSource: DataSource;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
      providers: [EmailService, ConfigService],
    })
      .overrideProvider(DiscordWebhook)
      .useValue({ sendMessage: jest.fn() })
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .compile();

    app = createNestAppTest(moduleFixture);
    jwtService = moduleFixture.get(JwtService);
    userService = moduleFixture.get(UserService);
    userRepository = moduleFixture.get(UserRepository);
    roleService = moduleFixture.get(RoleService);
    dataSource = moduleFixture.get(DataSource);
    jest
      .spyOn(moduleFixture.get(EmailService), 'sendCreateUser')
      .mockImplementation(async () => {});

    await app.init();
    await moduleFixture.get(RoleSeedService).seed();
    await moduleFixture.get(RoleUpdateAdminSeedService).seed();
  });

  afterAll(async () => {
    if (app) await app.close();
  }, 30000);

  async function usuario(comoAdmin: boolean) {
    const dto = CreateUserDtoInputFaker();
    await userService.create(dto);
    const u = await userRepository.findOneBy({ email: dto.email });
    if (comoAdmin) {
      await atualizarComPerfil(
        userRepository,
        u,
        await roleService.findOneBy({ name: 'admin' }),
      );
    }
    const token = await jwtService.signAsync({ user: { id: u.id } });
    return { u, token };
  }

  it('⚠️ aluno NÃO lista a base — 403', async () => {
    const { token } = await usuario(false);

    await request(app.getHttpServer())
      .get('/user?page=1&limit=10')
      .set({ Authorization: `Bearer ${token}` })
      .expect(403);
  }, 30000);

  it('não há rota que devolva o cadastro de alguém pelo id', async () => {
    const { token } = await usuario(true);
    const { u: outro } = await usuario(false);

    await request(app.getHttpServer())
      .get(`/user/${outro.id}`)
      .set({ Authorization: `Bearer ${token}` })
      .expect(404);
  }, 30000);

  it('o admin (alterarPermissao) lista', async () => {
    const { token } = await usuario(true);

    await request(app.getHttpServer())
      .get('/user?page=1&limit=10')
      .set({ Authorization: `Bearer ${token}` })
      .expect(200);
  }, 30000);

  it('/user/me continua só com login', async () => {
    // Não confundir com o :id — o `me` é do próprio usuário.
    const { token } = await usuario(false);

    await request(app.getHttpServer())
      .get('/user/me')
      .set({ Authorization: `Bearer ${token}` })
      .expect(200);
  }, 30000);

  // ── Card 02: a busca dá match ─────────────────────────────────────────

  /** Um cursinho de verdade (geo + parceiro), para os vínculos apontarem. */
  async function umCursinho() {
    const dono = (await usuario(false)).u;
    const geo = await app.get(GeoRepository).create({
      ...CreateGeoDTOInputFaker(),
      status: 1,
    } as any);
    await criarCursinhoComRepresentante(app, geo.id, dono.id);
    const cursinho = await app
      .get(PartnerPrepCourseService)
      .getByUserId(dono.id);
    return { cursinho, nome: geo.name };
  }

  describe('busca (usuários 02)', () => {
    /** Marca única por execução — nenhum outro teste tem este sobrenome. */
    const marca = `Qz${Date.now().toString(36)}`;
    let tokenAdmin: string;

    const cadastrar = async (dados: Record<string, string>) => {
      const dto = { ...CreateUserDtoInputFaker(), ...dados };
      await userService.create(dto as any);
      return dto;
    };

    const buscar = (termo: string) =>
      request(app.getHttpServer())
        .get(`/user?page=1&limit=50&name=${encodeURIComponent(termo)}`)
        .set({ Authorization: `Bearer ${tokenAdmin}` })
        .expect(200)
        .then((r) => ({
          // A resposta é `{ user, roleId, roleName }`.
          emails: r.body.data.map((d: any) => d.user.email),
          total: r.body.totalItems,
        }));

    let maria: { email: string };
    let joao: { email: string };

    beforeAll(async () => {
      tokenAdmin = (await usuario(true)).token;
      maria = await cadastrar({
        nickname: 'Maria',
        lastName: `da Silva ${marca}`,
        email: `maria.${marca.toLowerCase()}@x.com`,
      });
      await cadastrar({
        nickname: 'Carla',
        firstName: 'Carlos',
        socialName: 'Carla',
        lastName: `Souza ${marca}`,
        email: `c.${marca.toLowerCase()}@x.com`,
      });
      joao = await cadastrar({
        nickname: 'João',
        lastName: `Pereira ${marca}`,
        email: `jp.${marca.toLowerCase()}@x.com`,
      });
    }, 60000);

    it('⚠️ só por e-mail (073/07a): apelido, nome e nome social não dão match', async () => {
      expect((await buscar(`Maria Silva ${marca}`)).emails).toEqual([]);
      expect((await buscar(`Carla ${marca}`)).emails).toEqual([]);
    });

    it('e-mail inteiro ou trecho; cada palavra tem de casar', async () => {
      expect((await buscar(maria.email)).emails).toEqual([maria.email]);
      expect((await buscar(`  jp.   ${marca} `)).emails).toEqual([joao.email]);
      expect((await buscar(`jp. maria ${marca}`)).emails).toEqual([]);
    });

    it('maiúscula não importa', async () => {
      expect((await buscar(maria.email.toUpperCase())).emails).toEqual([
        maria.email,
      ]);
    });

    it('a linha traz o apelido; conta nova não tem nome (073/05b)', async () => {
      const { body } = await request(app.getHttpServer())
        .get(`/user?page=1&limit=10&name=${encodeURIComponent(maria.email)}`)
        .set({ Authorization: `Bearer ${tokenAdmin}` })
        .expect(200);
      expect(body.data[0].user).toMatchObject({
        nickname: 'Maria',
        firstName: null,
      });
    });

    it('search-users-by-name: só por e-mail, com o apelido', async () => {
      const achar = async (termo: string) =>
        (
          await request(app.getHttpServer())
            .get(`/user/search-users-by-name?name=${encodeURIComponent(termo)}`)
            .set({ Authorization: `Bearer ${tokenAdmin}` })
            .expect(200)
        ).body;
      expect(await achar(`Pereira ${marca}`)).toEqual([]);
      expect(await achar(joao.email)).toEqual([
        expect.objectContaining({ name: 'João', email: joao.email }),
      ]);
      // espaço colado junto não atrapalha; `%` e `_` são literais
      expect(await achar(` ${joao.email} `)).toHaveLength(1);
      expect(await achar(joao.email.replace('.', '_'))).toEqual([]);
      expect(await achar('%%')).toEqual([]);
      expect(await achar('  ')).toEqual([]);
    });

    it('⚠️ "%" é literal, não curinga — não devolve a base inteira', async () => {
      expect((await buscar('%')).total).toBe(0);
    });

    it('a contagem é a da mesma consulta', async () => {
      const r = await buscar(marca);
      expect(r.total).toBe(3);
      expect(r.emails).toHaveLength(3);
    });
  });

  // ── Card 04: o resumo do usuário ──────────────────────────────────────

  describe('resumo (usuários 04)', () => {
    const resumo = (token: string, id: string) =>
      request(app.getHttpServer())
        .get(`/user/${id}/resumo`)
        .set({ Authorization: `Bearer ${token}` });

    it('⚠️ só com alterarPermissao — aluno 403', async () => {
      const { token } = await usuario(false);
      const { u: outro } = await usuario(false);

      await resumo(token, outro.id).expect(403);
    }, 30000);

    it('⚠️ a rota não é engolida pelo GET :id', async () => {
      const { token } = await usuario(true);
      const { u: outro } = await usuario(false);

      const { body } = await resumo(token, outro.id).expect(200);

      expect(body).toHaveProperty('conta');
      expect(body.conta.apelido).toBe(outro.nickname);
      expect(body).toHaveProperty('estudante');
    }, 30000);

    it('só aluno: sem colaborador, sem inscrição, email ainda não confirmado', async () => {
      const { token } = await usuario(true);
      const { u: aluno } = await usuario(false);

      const { body } = await resumo(token, aluno.id).expect(200);

      expect(body.conta).toMatchObject({
        id: aluno.id,
        email: aluno.email,
        emailConfirmado: false,
        desativada: false,
        funcoes: [], // 066/05a: conta nova sem perfil
      });
      expect(body.colaborador).toBeNull();
      expect(body.estudante).toEqual({ atual: [], historico: [] });
    }, 30000);

    it('colaborador: o cursinho, ativo e desde quando', async () => {
      const { token } = await usuario(true);
      const { u: pessoa } = await usuario(false);
      const { cursinho, nome } = await umCursinho();
      await dataSource.getRepository('Collaborator').save({
        ...DADOS_DO_COLABORADOR,
        user: { id: pessoa.id },
        partnerPrepCourse: { id: cursinho.id },
        description: '',
      });

      const { body } = await resumo(token, pessoa.id).expect(200);

      expect(body.colaborador).toMatchObject({
        cursinho: { id: cursinho.id, nome },
        ativo: true,
      });
    }, 30000);

    it('⚠️ estudante: Matriculado é o atual, o resto é histórico', async () => {
      const { token } = await usuario(true);
      const { u: pessoa } = await usuario(false);
      const { cursinho, nome } = await umCursinho();
      const repo = dataSource.getRepository('StudentCourse');
      for (const applicationStatus of [
        StatusApplication.Enrolled,
        StatusApplication.EnrollmentClosed,
        StatusApplication.UnderReview,
      ]) {
        await repo.save({
          userId: pessoa.id,
          user: { id: pessoa.id },
          firstName: 'Ana',
          lastName: 'Lima',
          birthday: new Date('2000-01-01'),
          cpf: '00000000000',
          email: pessoa.email,
          partnerPrepCourse: { id: cursinho.id },
          applicationStatus,
        });
      }

      const { body } = await resumo(token, pessoa.id).expect(200);

      expect(body.estudante.atual).toHaveLength(1);
      expect(body.estudante.atual[0]).toMatchObject({
        cursinho: { id: cursinho.id, nome },
        status: StatusApplication.Enrolled,
      });
      expect(body.estudante.historico.map((i: any) => i.status).sort()).toEqual(
        [
          StatusApplication.EnrollmentClosed,
          StatusApplication.UnderReview,
        ].sort(),
      );
    }, 30000);

    it('usuário que não existe: 404', async () => {
      const { token } = await usuario(true);

      await resumo(token, '00000000-0000-0000-0000-000000000000').expect(404);
    }, 30000);
  });
  // ── Card 06: colaboradores de um cursinho ─────────────────────────────

  describe('filtro por cursinho (usuários 06)', () => {
    let tokenAdmin: string;
    let cursinhoId: string;
    let outroCursinhoId: string;
    const marca = `Cz${Date.now().toString(36)}`;
    const pessoas: Record<string, { id: string; email: string }> = {};

    const listar = (query: string) =>
      request(app.getHttpServer())
        .get(`/user?page=1&limit=100&${query}`)
        .set({ Authorization: `Bearer ${tokenAdmin}` })
        .expect(200)
        .then((r) => r.body);

    const emails = (body: any) =>
      body.data.map((d: any) => d.user.email).sort();

    const colaborar = (userId: string, partnerId: string, actived = true) =>
      dataSource.getRepository('Collaborator').save({
        ...DADOS_DO_COLABORADOR,
        user: { id: userId },
        partnerPrepCourse: { id: partnerId },
        description: '',
        actived,
      });

    beforeAll(async () => {
      tokenAdmin = (await usuario(true)).token;
      cursinhoId = (await umCursinho()).cursinho.id;
      outroCursinhoId = (await umCursinho()).cursinho.id;

      const cadastrar = async (chave: string, nome: string) => {
        const dto = {
          ...CreateUserDtoInputFaker(),
          firstName: nome,
          lastName: marca,
          email: `${chave}.${marca.toLowerCase()}@x.com`,
        };
        await userService.create(dto as any);
        pessoas[chave] = await userRepository.findOneBy({ email: dto.email });
      };
      await cadastrar('ana', 'Ana');
      await cadastrar('bia', 'Bia');
      await cadastrar('caio', 'Caio');
      await cadastrar('fora', 'Ana');

      await colaborar(pessoas.ana.id, cursinhoId);
      await colaborar(pessoas.bia.id, cursinhoId, false);
      await colaborar(pessoas.caio.id, outroCursinhoId);
      // `fora` não é colaborador — mesmo nome da Ana, para o teste com nome.

      const admin = await roleService.findOneBy({ name: 'admin' });
      const bia = await userRepository.findOneBy({ id: pessoas.bia.id });
      // função diferente da dos outros, para o teste com roleId
      await atualizarComPerfil(userRepository, bia, admin);
    }, 60000);

    it('⚠️ sozinho, sem nome: os colaboradores do cursinho — ativos e inativos', async () => {
      const body = await listar(`partnerId=${cursinhoId}&name=${marca}`);

      expect(emails(body)).toEqual(
        [pessoas.ana.email, pessoas.bia.email].sort(),
      );
      const sem = await listar(`partnerId=${cursinhoId}`);
      expect(emails(sem)).toEqual(
        expect.arrayContaining([pessoas.ana.email, pessoas.bia.email]),
      );
      expect(emails(sem)).not.toContain(pessoas.caio.email);
      expect(emails(sem)).not.toContain(pessoas.fora.email);
    }, 30000);

    it('⚠️ diz quem está ativo', async () => {
      const body = await listar(`partnerId=${cursinhoId}&name=${marca}`);
      const ativoDe = (email: string) =>
        body.data.find((d: any) => d.user.email === email).colaborador.ativo;

      expect(ativoDe(pessoas.ana.email)).toBe(true);
      expect(ativoDe(pessoas.bia.email)).toBe(false);
    }, 30000);

    it('com e-mail: E, não OU — a Ana de fora não entra', async () => {
      const body = await listar(`partnerId=${cursinhoId}&name=ana.${marca}`);

      expect(emails(body)).toEqual([pessoas.ana.email]);
      expect(body.totalItems).toBe(1);
    }, 30000);

    it('com função: E', async () => {
      const admin = await roleService.findOneBy({ name: 'admin' });
      const body = await listar(
        `partnerId=${cursinhoId}&roleId=${admin.id}&name=${marca}`,
      );

      expect(emails(body)).toEqual([pessoas.bia.email]);
    }, 30000);

    it('sem o filtro, nada muda: sem `colaborador` na resposta', async () => {
      const body = await listar(`name=${marca}`);

      expect(emails(body)).toHaveLength(4);
      expect(body.data.every((d: any) => !('colaborador' in d))).toBe(true);
    }, 30000);
  });
});
