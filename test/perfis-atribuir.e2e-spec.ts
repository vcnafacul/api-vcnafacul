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
import { PartnerPrepCourse } from 'src/modules/prepCourse/partnerPrepCourse/partner-prep-course.entity';
import { PartnerPrepCourseService } from 'src/modules/prepCourse/partnerPrepCourse/partner-prep-course.service';
import { Role } from 'src/modules/role/role.entity';
import { RoleService } from 'src/modules/role/role.service';
import { UserRepository } from 'src/modules/user/user.repository';
import { UserService } from 'src/modules/user/user.service';
import { FormService } from 'src/modules/vcnafacul-form/form/form.service';
import { EmailService } from 'src/shared/services/email/email.service';
import { DiscordWebhook } from 'src/shared/services/webhooks/discord';
import * as request from 'supertest';
import { DADOS_DO_COLABORADOR } from './utils/colaborador';
import { atualizarComPerfil, perfisDoUsuario } from './utils/gravacao-dupla';
import { DataSource } from 'typeorm';
import { CreateGeoDTOInputFaker } from './faker/create-geo.dto.input.faker';
import { CreateUserDtoInputFaker } from './faker/create-user.dto.input.faker';
import { createNestAppTest } from './utils/createNestAppTest';
import { criarCursinhoComRepresentante } from './utils/cursinho';

jest.mock('src/shared/services/email/email.service');
jest.mock('src/shared/services/blob/blob-service.ts');
jest.mock('src/shared/services/webhooks/discord.ts');

/**
 * tickets/066 07a: vários perfis por atribuição, cada lado (cursinho ×
 * plataforma) mexendo só no seu (D6), contra o MySQL real.
 */
describe('Vários perfis: atribuir (066/07a)', () => {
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

  const novoUsuario = async () => {
    const dto = CreateUserDtoInputFaker();
    await userService.create(dto);
    return userRepository.findOneBy({ email: dto.email });
  };

  /** Um cursinho com as funções Coordenação (admin), Gestão e Professor. */
  async function cursinho() {
    const representante = await novoUsuario();
    await atualizarComPerfil(
      userRepository,
      representante,
      await roleService.findOneBy({ name: 'admin' }),
    );
    const geo = await geoService.create(CreateGeoDTOInputFaker());
    const { id } = await criarCursinhoComRepresentante(
      app,
      geo.id,
      representante.id,
    );
    const funcao = (nome: string, permissoes: object) =>
      partnerPrepCourseService.createRole(
        {
          name: `${nome} ${Date.now()}-${Math.random()}`,
          base: false,
          ...permissoes,
        } as any,
        representante.id,
      ) as Promise<Role>;
    return {
      id,
      coordenacao: await funcao('Coordenação', {
        gerenciarColaboradores: true,
        gerenciarPermissoesCursinho: true,
      }),
      gestao: await funcao('Gestão', { gerenciarColaboradores: true }),
      professor: await funcao('Professor', {}),
      // tickets/066: nomes que garantem a ordem do perfil principal (menor nome)
      aComum: await funcao('A-comum', {}),
      zAdmin: await funcao('Z-admin', {
        gerenciarColaboradores: true,
        gerenciarPermissoesCursinho: true,
      }),
      zGestao: await funcao('Z-gestao', { gerenciarColaboradores: true }),
    };
  }

  /** Colaborador ativo do cursinho, com a função dada, e o token dele. */
  async function membro(cursinhoId: string, funcao: Role) {
    const user = await novoUsuario();
    await atualizarComPerfil(userRepository, user, funcao);
    const colab = await dataSource.getRepository(Collaborator).save(
      Object.assign(new Collaborator(), {
        ...DADOS_DO_COLABORADOR,
        user,
        partnerPrepCourse: { id: cursinhoId } as PartnerPrepCourse,
        actived: true,
      }),
    );
    const token = await jwtService.signAsync({ user: { id: user.id } });
    return { userId: user.id, colabId: colab.id, token };
  }

  /** Plataforma: um perfil sem cursinho, com uma flag para não ser "vazio". */
  const dePlataforma = () =>
    dataSource.getRepository(Role).save({
      name: `plat-${Date.now()}-${Math.random()}`,
      criarQuestao: true,
    });

  const atribuir = (token: string, body: object) =>
    request(app.getHttpServer())
      .patch('/partner-prep-course/collaborator-role')
      .set({ Authorization: `Bearer ${token}` })
      .send(body);

  const comoAdmin = async () => {
    const u = await novoUsuario();
    await atualizarComPerfil(
      userRepository,
      u,
      await roleService.findOneBy({ name: 'admin' }),
    );
    return jwtService.signAsync({ user: { id: u.id } });
  };
  const daPlataforma = (token: string, body: object) =>
    request(app.getHttpServer())
      .patch('/user/updateRole')
      .set({ Authorization: `Bearer ${token}` })
      .send(body);

  const perfis = async (userId: string) =>
    (await perfisDoUsuario(dataSource, userId)).tabela.sort();

  it('dá 2 funções do cursinho e devolve a lista', async () => {
    const c = await cursinho();
    const coord = await membro(c.id, c.coordenacao);
    const alvo = await membro(c.id, c.professor);

    const { body } = await atribuir(coord.token, {
      userId: alvo.userId,
      roleIds: [c.professor.id, c.gestao.id],
    }).expect(200);

    expect(await perfis(alvo.userId)).toEqual(
      [c.professor.id, c.gestao.id].sort(),
    );
    expect(body.roles.map((r: { id: string }) => r.id).sort()).toEqual(
      [c.professor.id, c.gestao.id].sort(),
    );
  });

  it.each([
    ['de outro cursinho', 'outro'],
    ['de plataforma', 'plataforma'],
  ])('⚠️ função %s na lista ❌ 403 e nada muda', async (_, tipo) => {
    const c = await cursinho();
    const coord = await membro(c.id, c.coordenacao);
    const alvo = await membro(c.id, c.professor);
    const estranha =
      tipo === 'outro' ? (await cursinho()).professor : await dePlataforma();

    await atribuir(coord.token, {
      userId: alvo.userId,
      roleIds: [c.gestao.id, estranha.id],
    }).expect(403);
    expect(await perfis(alvo.userId)).toEqual([c.professor.id]);
  });

  it.each([
    ['repetida', (c: { gestao: Role }) => [c.gestao.id, c.gestao.id]],
    // 6 DIFERENTES: iguais cairiam no "repetido" e o teto de 5 não rodaria
    [
      'com 6 diferentes',
      (c: Record<string, Role>) =>
        [
          c.coordenacao,
          c.gestao,
          c.professor,
          c.aComum,
          c.zAdmin,
          c.zGestao,
        ].map((r) => r.id),
    ],
  ])('lista %s ❌ 400', async (_, lista) => {
    const c = await cursinho();
    const coord = await membro(c.id, c.coordenacao);
    const alvo = await membro(c.id, c.professor);
    await atribuir(coord.token, {
      userId: alvo.userId,
      roleIds: lista(c),
    }).expect(400);
    expect(await perfis(alvo.userId)).toEqual([c.professor.id]);
  });

  it('⚠️ D6: o coordenador troca as do cursinho e o perfil de plataforma FICA; o admin troca os de plataforma e a do cursinho FICA', async () => {
    const c = await cursinho();
    const coord = await membro(c.id, c.coordenacao);
    const alvo = await membro(c.id, c.professor);
    const plat = await dePlataforma();
    await userRepository.definirPerfis(alvo.userId, [c.professor.id, plat.id]);

    await atribuir(coord.token, {
      userId: alvo.userId,
      roleIds: [c.gestao.id],
    }).expect(200);
    expect(await perfis(alvo.userId)).toEqual([c.gestao.id, plat.id].sort());

    // lista vazia: tira só as do cursinho
    await atribuir(coord.token, { userId: alvo.userId, roleIds: [] }).expect(
      200,
    );
    expect(await perfis(alvo.userId)).toEqual([plat.id]);

    await atribuir(coord.token, {
      userId: alvo.userId,
      roleIds: [c.professor.id],
    }).expect(200);
    const plat2 = await dePlataforma();
    const admin = await comoAdmin();
    await daPlataforma(admin, {
      userId: alvo.userId,
      roleIds: [plat2.id],
    }).expect(200);
    expect(await perfis(alvo.userId)).toEqual(
      [c.professor.id, plat2.id].sort(),
    );
  });

  it('⚠️ admin dando perfil de cursinho pelo PATCH /user/updateRole ❌ 400', async () => {
    const c = await cursinho();
    const alvo = await membro(c.id, c.professor);
    const admin = await comoAdmin();
    await daPlataforma(admin, {
      userId: alvo.userId,
      roleIds: [c.gestao.id],
    }).expect(400);
    expect(await perfis(alvo.userId)).toEqual([c.professor.id]);
  });

  it('066/09b: PATCH /user/updateRole só com o `roleId` antigo (perfil de plataforma) ❌ 400 e nada muda', async () => {
    const c = await cursinho();
    const alvo = await membro(c.id, c.professor);
    const admin = await comoAdmin();
    const plat = await dePlataforma();
    // antes do 09b isto dava 200 e o alvo ganhava `plat`
    await daPlataforma(admin, { userId: alvo.userId, roleId: plat.id }).expect(
      400,
    );
    expect(await perfis(alvo.userId)).toEqual([c.professor.id]);
  });

  it('⚠️ escalada: quem só gerencia colaboradores não dá lista que CONTENHA função de admin, nem mexe em quem tem ALGUM perfil de admin', async () => {
    const c = await cursinho();
    const gestor = await membro(c.id, c.gestao);
    const alvo = await membro(c.id, c.professor);

    await atribuir(gestor.token, {
      userId: alvo.userId,
      roleIds: [c.aComum.id, c.zAdmin.id],
    }).expect(403);

    const adminDoCursinho = await membro(c.id, c.aComum);
    await userRepository.definirPerfis(adminDoCursinho.userId, [
      c.aComum.id,
      c.zAdmin.id,
    ]);
    await atribuir(gestor.token, {
      userId: adminDoCursinho.userId,
      roleIds: [c.professor.id],
    }).expect(403);
    expect(await perfis(adminDoCursinho.userId)).toEqual(
      [c.aComum.id, c.zAdmin.id].sort(),
    );
  });

  /** Roda `antes` entre a conferência de fora e a transação (corrida). */
  function noMeio(antes: () => Promise<unknown>) {
    const original = userRepository.definirPerfisNoEscopo.bind(userRepository);
    return jest
      .spyOn(userRepository, 'definirPerfisNoEscopo')
      .mockImplementationOnce(async (...args) => {
        await antes();
        return original(...args);
      });
  }

  it('⚠️ corrida: o alvo virou admin entre a leitura e a escrita → quem só gerencia colaboradores recebe 403 e a função de admin FICA', async () => {
    const c = await cursinho();
    const gestor = await membro(c.id, c.gestao);
    const alvo = await membro(c.id, c.professor);
    const espiao = noMeio(() =>
      userRepository.definirPerfis(alvo.userId, [c.zAdmin.id]),
    );
    try {
      await atribuir(gestor.token, {
        userId: alvo.userId,
        roleIds: [c.aComum.id],
      }).expect(403);
    } finally {
      espiao.mockRestore();
    }
    expect(await perfis(alvo.userId)).toEqual([c.zAdmin.id]);
  });

  it('⚠️ corrida: o alvo virou representante entre a leitura e a escrita → 403 e a função FICA (077/04)', async () => {
    const c = await cursinho();
    const coord = await membro(c.id, c.coordenacao);
    const alvo = await membro(c.id, c.professor);
    const espiao = noMeio(() =>
      dataSource.query(
        'UPDATE partner_prep_course SET representative = ? WHERE id = ?',
        [alvo.userId, c.id],
      ),
    );
    try {
      await atribuir(coord.token, {
        userId: alvo.userId,
        roleIds: [c.gestao.id],
      }).expect(403);
    } finally {
      espiao.mockRestore();
    }
    expect(await perfis(alvo.userId)).toEqual([c.professor.id]);
  });

  it('⚠️ corrida: o alvo foi inativado entre a leitura e a escrita → 403, sem função gravada', async () => {
    const c = await cursinho();
    const coord = await membro(c.id, c.coordenacao);
    const alvo = await membro(c.id, c.professor);
    const espiao = noMeio(async () => {
      await dataSource.query(
        'UPDATE collaborators SET actived = 0 WHERE id = ?',
        [alvo.colabId],
      );
      await userRepository.definirPerfis(alvo.userId, []);
    });
    try {
      await atribuir(coord.token, {
        userId: alvo.userId,
        roleIds: [c.gestao.id],
      }).expect(403);
    } finally {
      espiao.mockRestore();
    }
    expect(await perfis(alvo.userId)).toEqual([]);
  });

  it('066/09b: o `roleId` antigo (sem `roleIds`) ❌ 400 e não muda nada', async () => {
    const c = await cursinho();
    const coord = await membro(c.id, c.coordenacao);
    const alvo = await membro(c.id, c.professor);
    await atribuir(coord.token, {
      userId: alvo.userId,
      roleId: c.gestao.id,
    }).expect(400);
    expect(await perfis(alvo.userId)).toEqual([c.professor.id]);
  });
});
