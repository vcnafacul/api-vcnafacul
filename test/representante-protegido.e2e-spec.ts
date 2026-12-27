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

/**
 * tickets/077 04 — o representante é o admin do cursinho, mas não de si mesmo:
 * só quem tem `alterarPermissao` o inativa ou troca a função dele.
 */
describe('O representante é protegido (e2e)', () => {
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
    jest
      .spyOn(moduleFixture.get(LogGeoRepository), 'create')
      .mockImplementation(async () => ({}) as any);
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
    metodo: 'get' | 'put' | 'patch',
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

  /**
   * Um cursinho com representante (função Coordenação, sem `alterarPermissao`),
   * outro admin, um professor e o admin da plataforma, que não é de cursinho.
   */
  const cenario = async () => {
    // só `alterarPermissao`: sem `gerenciarColaboradores`, sem cursinho
    const plataforma = await novoUsuario(
      await roleService.create({
        name: `Administração ${Date.now()}-${Math.random()}`,
        base: false,
        alterarPermissao: true,
      } as any),
    );
    // criar o cursinho e as funções exige a permissão; depois ela sai
    const rep = await novoUsuario(
      await roleService.findOneBy({ name: 'admin' }),
    );
    const geo = await geoService.create(CreateGeoDTOInputFaker());
    const { id } = await criarCursinhoComRepresentante(app, geo.id, rep.id);
    const funcao = (nome: string, permissoes: object) =>
      cursinhos.createRole(
        {
          name: `${nome} ${Date.now()}-${Math.random()}`,
          base: false,
          ...permissoes,
        } as any,
        rep.id,
      ) as Promise<Role>;
    const deAdmin = {
      gerenciarColaboradores: true,
      gerenciarPermissoesCursinho: true,
    };
    const coordenacao = await funcao('Coordenação', deAdmin);
    const vice = await funcao('Vice', deAdmin);
    const professor = await funcao('Professor', {});
    await atualizarComPerfil(userRepository, rep, coordenacao);
    const membro = async (f: Role) => {
      const u = await novoUsuario(f);
      const colabId = await inserirColaborador(dataSource, {
        userId: u.id,
        cursinhoId: id,
        ativo: true,
      });
      return { id: u.id, colabId };
    };
    const [{ colabId }] = await dataSource.query(
      'SELECT id AS colabId FROM collaborators WHERE user_id = ?',
      [rep.id],
    );
    return {
      id,
      plataforma,
      rep: { id: rep.id, colabId: colabId as string },
      outroAdmin: await membro(vice),
      prof: await membro(professor),
      coordenacao,
      vice,
      professor,
    };
  };

  const representanteDe = async (id: string) => {
    const [r] = await dataSource.query(
      'SELECT representative AS id FROM partner_prep_course WHERE id = ?',
      [id],
    );
    return r.id as string | null;
  };
  const funcoesDe = async (userId: string) =>
    (
      await dataSource.query(
        'SELECT role_id AS id FROM users_roles WHERE user_id = ?',
        [userId],
      )
    ).map((r: { id: string }) => r.id);
  const inativar = (quem: string, colabId: string, actived = false) =>
    chamar('patch', `/collaborator/${colabId}/active`, quem, { actived });
  const trocar = (quem: string, userId: string, f: Role) =>
    chamar('patch', '/partner-prep-course/collaborator-role', quem, {
      userId,
      roleIds: [f.id],
    });
  const editar = (quem: string, f: Role) =>
    chamar('patch', '/partner-prep-course/role', quem, {
      id: f.id,
      name: f.name,
      base: false,
      gerenciarColaboradores: true,
      gerenciarPermissoesCursinho: true,
      gerenciarTurmas: true,
    });

  it('⚠️ o representante não troca a própria função, não a edita e não se inativa', async () => {
    const c = await cenario();
    const troca = await trocar(c.rep.id, c.rep.id, c.vice);
    expect(troca.status).toBe(403);
    expect(troca.body.message).toContain('administração do projeto');
    const edicao = await editar(c.rep.id, c.coordenacao);
    expect(edicao.status).toBe(400);
    expect(edicao.body.message).toContain('Esta função é do representante');
    expect((await inativar(c.rep.id, c.rep.colabId)).status).toBe(403);

    expect(await funcoesDe(c.rep.id)).toEqual([c.coordenacao.id]);
    const [f] = await dataSource.query(
      'SELECT gerenciar_turmas AS t FROM roles WHERE id = ?',
      [c.coordenacao.id],
    );
    expect(Number(f.t)).toBe(0);
  }, 30000);

  it('⚠️ outro admin do cursinho não o inativa, não troca nem edita a função dele', async () => {
    const c = await cenario();
    const r = await inativar(c.outroAdmin.id, c.rep.colabId);
    expect(r.status).toBe(403);
    expect(r.body.message).toBe(
      'Só a administração do projeto pode inativar o representante do cursinho.',
    );
    expect((await trocar(c.outroAdmin.id, c.rep.id, c.professor)).status).toBe(
      403,
    );
    expect((await editar(c.outroAdmin.id, c.coordenacao)).status).toBe(400);
    expect(await representanteDe(c.id)).toBe(c.rep.id);
    expect(await funcoesDe(c.rep.id)).toEqual([c.coordenacao.id]);
  }, 30000);

  it('com alterarPermissao, sem ser colaborador: troca a função e inativa; o cursinho fica sem representante', async () => {
    const c = await cenario();
    expect((await trocar(c.plataforma.id, c.rep.id, c.vice)).status).toBe(200);
    expect(await funcoesDe(c.rep.id)).toEqual([c.vice.id]);

    const r = await inativar(c.plataforma.id, c.rep.colabId);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ actived: false, roles: [] });
    expect(await representanteDe(c.id)).toBeNull();
    const [log] = await dataSource.query(
      `SELECT COUNT(*) AS n FROM log_partner WHERE partner_id = ?
        AND description LIKE '%deixou de ser o representante%'`,
      [c.id],
    );
    expect(Number(log.n)).toBe(1);

    // reativar devolve a função, não o cargo
    const volta = await inativar(c.plataforma.id, c.rep.colabId, true);
    expect(volta.body).toMatchObject({ actived: true, funcaoRestaurada: true });
    expect(await representanteDe(c.id)).toBeNull();
  }, 30000);

  it('com alterarPermissao, sem ser colaborador: edita a função que o representante usa', async () => {
    const c = await cenario();
    expect((await editar(c.plataforma.id, c.coordenacao)).status).toBe(200);
    const [f] = await dataSource.query(
      `SELECT gerenciar_turmas AS t, partnerPrepCourseId AS cursinho
       FROM roles WHERE id = ?`,
      [c.coordenacao.id],
    );
    expect({ ...f, t: Number(f.t) }).toEqual({ t: 1, cursinho: c.id });
    // o registro fica no cursinho da função
    const [log] = await dataSource.query(
      `SELECT COUNT(*) AS n FROM log_partner WHERE partner_id = ?
        AND description LIKE '%atualizado%'`,
      [c.id],
    );
    expect(Number(log.n)).toBe(1);
    // perfil da plataforma não é editado por esta rota
    const admin = await roleService.findOneBy({ name: 'admin' });
    expect((await editar(c.plataforma.id, admin)).status).toBe(404);
    expect((await editar(c.outroAdmin.id, admin)).status).toBe(400);
  }, 30000);

  it('com alterarPermissao: continua sem poder inativar a si mesmo', async () => {
    const c = await cenario();
    await atualizarComPerfil(
      userRepository,
      await userRepository.findOneBy({ id: c.rep.id }),
      await roleService.findOneBy({ name: 'admin' }),
    );
    expect((await inativar(c.rep.id, c.rep.colabId)).status).toBe(403);
    expect(await representanteDe(c.id)).toBe(c.rep.id);
    // mas troca a própria função
    expect((await trocar(c.rep.id, c.rep.id, c.vice)).status).toBe(200);
  }, 30000);

  it('colaborador comum: as regras de hoje não mudam, e o representante fica', async () => {
    const c = await cenario();
    expect((await trocar(c.rep.id, c.prof.id, c.vice)).status).toBe(200);
    expect((await editar(c.rep.id, c.vice)).status).toBe(200);
    expect((await inativar(c.rep.id, c.prof.colabId)).status).toBe(200);
    expect(await representanteDe(c.id)).toBe(c.rep.id);
    // quem não gerencia nada continua fora
    expect((await inativar(c.prof.id, c.outroAdmin.colabId)).status).toBe(403);
  }, 30000);

  it('admin de um cursinho não alcança o representante de outro', async () => {
    const [a, b] = [await cenario(), await cenario()];
    const r = await inativar(a.rep.id, b.rep.colabId);
    expect(r.status).toBe(403);
    expect(r.body.message).toContain('não é colaboradora deste cursinho');
    expect((await trocar(a.rep.id, b.rep.id, a.vice)).status).toBe(403);
    expect(await representanteDe(b.id)).toBe(b.rep.id);
  }, 30000);

  it('a lista marca o representante, e o detalhe do admin traz o vínculo dele', async () => {
    const c = await cenario();
    const { body } = await chamar(
      'get',
      '/collaborator?page=1&limit=50',
      c.outroAdmin.id,
    );
    const marcados = body.data.filter(
      (x: { isRepresentative: boolean }) => x.isRepresentative,
    );
    expect(marcados.map((x: { id: string }) => x.id)).toEqual([c.rep.colabId]);

    const rota = `/partner-prep-course/${c.id}`;
    const detalhe = await chamar('get', rota, c.plataforma.id);
    expect(detalhe.body.representative.collaboratorId).toBe(c.rep.colabId);

    const base = await roleService.create({
      name: `Base ${Date.now()}-${Math.random()}`,
      base: true,
    } as any);
    const novo = await chamar(
      'put',
      `/partner-prep-course/representative/${c.id}`,
      c.plataforma.id,
      {
        representative: c.prof.id,
        roleIds: [base.id],
        previousRepresentativeRoleIds: [base.id],
      },
    );
    expect(novo.body).toMatchObject({
      id: c.prof.id,
      collaboratorId: c.prof.colabId,
    });
  }, 30000);
});
