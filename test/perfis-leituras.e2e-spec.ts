import { ForbiddenException, INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import { randomUUID } from 'crypto';
import { AppModule } from 'src/app.module';
import { RoleSeedService } from 'src/db/seeds/1-role.seed';
import { RoleUpdateAdminSeedService } from 'src/db/seeds/2-role-update-admin.seed';
import { ChatService } from 'src/modules/chat/chat.service';
import { EssayService } from 'src/modules/essay/essay.service';
import { GeoRepository } from 'src/modules/geo/geo.repository';
import { GeoService } from 'src/modules/geo/geo.service';
import { LogGeoRepository } from 'src/modules/geo/log-geo/log-geo.repository';
import { Collaborator } from 'src/modules/prepCourse/collaborator/collaborator.entity';
import { CollaboratorRepository } from 'src/modules/prepCourse/collaborator/collaborator.repository';
import { IndicadoresRepository } from 'src/modules/prepCourse/indicadores/indicadores.repository';
import { PartnerPrepCourse } from 'src/modules/prepCourse/partnerPrepCourse/partner-prep-course.entity';
import { PartnerPrepCourseService } from 'src/modules/prepCourse/partnerPrepCourse/partner-prep-course.service';
import { StudentCourseService } from 'src/modules/prepCourse/studentCourse/student-course.service';
import { CentralRepository } from 'src/modules/push/central/central.repository';
import { Permissions } from 'src/modules/role/permissions/permissions';
import { JwtService } from '@nestjs/jwt';
import { Role } from 'src/modules/role/role.entity';
import { User } from 'src/modules/user/user.entity';
import { SEM_PERFIL, UserRepository } from 'src/modules/user/user.repository';
import { UserService } from 'src/modules/user/user.service';
import { FormService } from 'src/modules/vcnafacul-form/form/form.service';
import { EmailService } from 'src/shared/services/email/email.service';
import { DiscordWebhook } from 'src/shared/services/webhooks/discord';
import * as request from 'supertest';
import { CollaboratorService } from 'src/modules/prepCourse/collaborator/collaborator.service';
import { ResumoDoUsuarioService } from 'src/modules/user/resumo/resumo-do-usuario.service';
import { DataSource } from 'typeorm';
import { CreateGeoDTOInputFaker } from './faker/create-geo.dto.input.faker';
import { CreateUserDtoInputFaker } from './faker/create-user.dto.input.faker';
import { createNestAppTest } from './utils/createNestAppTest';

jest.mock('src/shared/services/email/email.service');
jest.mock('src/shared/services/webhooks/discord.ts');

/**
 * tickets/066 02b/02c: cada leitura de perfil com **dois perfis em que só o
 * segundo vale**. O perfil com a permissão tem nome "Z-…" e o comum "A-…":
 * o principal (o que a coluna antiga `users.roleId` guarda) é sempre o comum,
 * então ler a coluna daria o resultado errado e o teste falharia.
 */
describe('Leituras de perfil com dois perfis (066/02b + 02c)', () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let userService: UserService;
  let userRepository: UserRepository;
  let collaboratorRepository: CollaboratorRepository;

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
    userService = moduleFixture.get(UserService);
    userRepository = moduleFixture.get(UserRepository);
    collaboratorRepository = moduleFixture.get(CollaboratorRepository);
    const geoService = moduleFixture.get(GeoService);
    const geoRepository = moduleFixture.get(GeoRepository);
    jest
      .spyOn(geoService, 'create')
      .mockImplementation(async (dto) =>
        geoRepository.create(geoService['convertDtoToDomain'](dto)),
      );
    jest
      .spyOn(moduleFixture.get(LogGeoRepository), 'create')
      .mockImplementation(async () => ({}) as any);

    await app.init();
    await moduleFixture.get(RoleSeedService).seed();
    await moduleFixture.get(RoleUpdateAdminSeedService).seed();
  });

  afterAll(async () => {
    if (app) await app.close();
  }, 30000);

  const perfil = (prefixo: 'A' | 'Z', flags: Partial<Role> = {}) =>
    dataSource
      .getRepository(Role)
      .save({ name: `${prefixo}-${randomUUID()}`, ...flags });

  /** Usuário com [A-comum, Z-com-a-flag]; o principal é o A. */
  async function comDoisPerfis(flags: Partial<Role>) {
    const dto = CreateUserDtoInputFaker();
    await userService.create(dto);
    const u = await userRepository.findOneBy({ email: dto.email });
    const a = await perfil('A');
    const z = await perfil('Z', flags);
    await userRepository.definirPerfis(u.id, [a.id, z.id]);
    const [{ roleId }] = await dataSource.query(
      'SELECT roleId FROM users WHERE id = ?',
      [u.id],
    );
    expect(roleId).toBe(a.id); // a coluna antiga NÃO tem a permissão
    return { u: u as User, a, z };
  }

  /** Só com o perfil comum: a mesma leitura tem de negar. */
  async function soComum() {
    const dto = CreateUserDtoInputFaker();
    await userService.create(dto);
    const u = await userRepository.findOneBy({ email: dto.email });
    await userRepository.definirPerfis(u.id, [(await perfil('A')).id]);
    return u as User;
  }

  /** Último representante criado — quem lê a lista de colaboradores. */
  let representanteId = '';

  async function cursinhoComColaborador(userId: string) {
    const representante = await soComum();
    representanteId = representante.id;
    const geo = await app.get(GeoService).create(CreateGeoDTOInputFaker());
    const { id } = await app
      .get(PartnerPrepCourseService)
      .create(
        { geoId: geo.id, representative: representante.id },
        representante.id,
      );
    await dataSource.getRepository(Collaborator).save(
      Object.assign(new Collaborator(), {
        user: { id: userId } as User,
        partnerPrepCourse: { id } as PartnerPrepCourse,
        actived: true,
      }),
    );
    return id as string;
  }

  const vezes = (lista: string[], id: string) =>
    lista.filter((x) => x === id).length;

  it('push/central: público por perfil alcança a pessoa uma vez', async () => {
    const { u, a, z } = await comDoisPerfis({});
    const central = app.get(CentralRepository);
    expect(
      vezes(
        await central.usuariosDoPublico({
          type: 'roles',
          roleIds: [a.id, z.id],
        }),
        u.id,
      ),
    ).toBe(1);
    expect(
      vezes(
        await central.usuariosDoPublico({ type: 'roles', roleIds: [z.id] }),
        u.id,
      ),
    ).toBe(1);
  });

  it('suporte do projeto: pelo segundo perfil, uma vez', async () => {
    const { u } = await comDoisPerfis({ supportAgent: true });
    expect(vezes(await userRepository.idsDoSuporteDoProjeto(), u.id)).toBe(1);
    const fora = await soComum();
    expect(await userRepository.idsDoSuporteDoProjeto()).not.toContain(fora.id);
  });

  it('validadores do geo: pelo segundo perfil, uma vez', async () => {
    const { u } = await comDoisPerfis({ validarCursinho: true });
    const emails = (await userRepository.getValidatorGeo()).map((x) => x.email);
    expect(vezes(emails, u.email)).toBe(1);
  });

  it('suporte do cursinho e e-mail de nova inscrição: pelo segundo perfil, uma vez', async () => {
    const { u } = await comDoisPerfis({
      partnerPrepSupportAgent: true,
      gerenciarProcessoSeletivo: true,
    });
    const cursinho = await cursinhoComColaborador(u.id);
    expect(
      vezes(
        await collaboratorRepository.idsDoSuporteDoCursinho(cursinho),
        u.id,
      ),
    ).toBe(1);
    const avisados = await collaboratorRepository.findCollaboratorsByPermission(
      Permissions.gerenciarProcessoSeletivo,
      cursinho,
    );
    expect(
      vezes(
        avisados.map((c) => c.user.id),
        u.id,
      ),
    ).toBe(1);
  });

  it('indicadores: pode gerenciar estudantes pelo segundo perfil', async () => {
    const { u } = await comDoisPerfis({ gerenciarEstudantes: true });
    const indicadores = app.get(IndicadoresRepository);
    expect(await indicadores.podeGerenciarEstudantes(u.id)).toBe(true);
    expect(
      await indicadores.podeGerenciarEstudantes((await soComum()).id),
    ).toBe(false);
  });

  it('estudantes: o segundo perfil abre os dados (sem máscara)', async () => {
    const { u } = await comDoisPerfis({
      gerenciarEstudantes: true,
      gerenciarProcessoSeletivo: true,
    });
    const service = app.get(StudentCourseService);
    await expect(service['resolveExportPermissions'](u.id)).resolves.toEqual({
      manager: true,
      admin: true,
    });
    await expect(
      service['resolveExportPermissions']((await soComum()).id),
    ).resolves.toEqual({ manager: false, admin: false });
  });

  it('chat: suporte global pelo segundo perfil (e ganha do cursinho)', async () => {
    const { u } = await comDoisPerfis({ supportAgent: true });
    await expect(
      app.get(ChatService)['escopoDoSuporte'](u.id),
    ).resolves.toEqual({ global: true, partnerPrepId: null });
    const fora = await soComum();
    await expect(
      app.get(ChatService)['escopoDoSuporte'](fora.id),
    ).resolves.toMatchObject({ global: false });
  });

  describe('redação: admin é quem tem algum perfil base ou "admin"', () => {
    const essay = () => app.get(EssayService);
    const cursinhoQualquer = randomUUID();

    it('segundo perfil base → acessa qualquer cursinho', async () => {
      const { u } = await comDoisPerfis({ base: true });
      await expect(
        essay().validatePrepCourseAccess(cursinhoQualquer, u.id),
      ).resolves.toBeUndefined();
    });

    it('só o perfil comum → 403', async () => {
      const u = await soComum();
      await expect(
        essay().validatePrepCourseAccess(cursinhoQualquer, u.id),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('⚠️ admin só na coluna antiga (sem linha na users_roles) → 403', async () => {
      const u = await soComum();
      const admin = await dataSource
        .getRepository(Role)
        .findOneByOrFail({ name: 'admin' });
      await dataSource.query('UPDATE users SET roleId = ? WHERE id = ?', [
        admin.id,
        u.id,
      ]);
      await expect(
        essay().validatePrepCourseAccess(cursinhoQualquer, u.id),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });
  });

  describe('usuário sem nenhum perfil não quebra nem some (066/03)', () => {
    async function semPerfil() {
      const u = await soComum();
      await userRepository.definirPerfis(u.id, []);
      return u;
    }

    it('aparece na listagem admin, no filtro "sem-perfil" e na linha "Sem perfil"', async () => {
      const u = await semPerfil();
      const lista = await userService.findAllByWithRoleName({
        page: 1,
        limit: 10,
        name: u.email,
        roleId: '',
        partnerId: undefined,
      } as any);
      expect(lista.data.map((l) => l.user.id)).toEqual([u.id]);
      expect(lista.data[0]).toMatchObject({
        roleId: null,
        roleName: '',
        roles: [],
      });

      const filtrada = await userService.findAllByWithRoleName({
        page: 1,
        limit: 10,
        name: u.email,
        roleId: SEM_PERFIL,
      } as any);
      expect(filtrada.data.map((l) => l.user.id)).toEqual([u.id]);
      const comPerfil = await soComum();
      const outra = await userService.findAllByWithRoleName({
        page: 1,
        limit: 10,
        name: comPerfil.email,
        roleId: SEM_PERFIL,
      } as any);
      expect(outra.data).toEqual([]);

      const linhas = await userRepository.aggregateUsersByRole();
      const linha = linhas.find((l) => l.name === 'Sem perfil');
      expect(Number(linha?.total)).toBeGreaterThanOrEqual(1);
    });

    it('loga com roles [] e roleId null, inclusive no refresh', async () => {
      const u = await semPerfil();
      const jwt = app.get(JwtService);
      const sessao = await userService.emitirSessao(
        await userRepository.findOneBy({ id: u.id }),
      );
      expect(jwt.decode(sessao.access_token)).toMatchObject({
        roles: [],
        roleId: null,
      });
      const renovada = await userService.refresh(sessao.refresh_token);
      expect(jwt.decode(renovada.access_token)).toMatchObject({
        roles: [],
        roleId: null,
      });
    });

    it('colaborador sem perfil aparece na lista do cursinho, com role "Sem perfil" (nunca null, 05a) e roles []', async () => {
      const u = await semPerfil();
      await cursinhoComColaborador(u.id);
      const { data } = await app.get(CollaboratorService).getCollaborator({
        page: 1,
        limit: 50,
        userId: representanteId,
      } as any);
      const linha = data.find((c) => c.user.id === u.id);
      expect(linha?.user).toMatchObject({
        role: { id: null, name: 'Sem perfil' },
        roles: [],
      });
    });

    it('⚠️ rota com PermissionsGuard (HTTP): sem perfil → 403; com o perfil → 200', async () => {
      const u = await semPerfil();
      const token = await app.get(JwtService).signAsync({ user: { id: u.id } });
      const listarPerfis = () =>
        request(app.getHttpServer())
          .get('/role')
          .set({ Authorization: `Bearer ${token}` });
      await listarPerfis().expect(403);
      // controle: a mesma pessoa, com um perfil que dá a permissão, passa
      const comPermissao = await perfil('Z', { alterarPermissao: true });
      await userRepository.definirPerfis(u.id, [comPermissao.id]);
      await listarPerfis().expect(200);
    });

    it('066/05a (A3): o suporte contata sem perfil, `aluno` e `estudante`; não quem tem permissão', async () => {
      const chat = app.get(ChatService);
      const escopo = jest
        .spyOn(
          chat as unknown as { escopoDoSuporte: () => Promise<unknown> },
          'escopoDoSuporte',
        )
        .mockResolvedValue({ global: true, partnerPrepId: null });
      const comPerfil = async (nome: string, flags: Partial<Role> = {}) => {
        const u = await soComum();
        const role =
          (await dataSource.getRepository(Role).findOneBy({ name: nome })) ??
          (await dataSource.getRepository(Role).save({ name: nome, ...flags }));
        await userRepository.definirPerfis(u.id, [role.id]);
        return u;
      };
      // Mensagem vazia: a checagem do alvo vem antes, e assim nada vai ao Firestore.
      const contatar = (userId: string) =>
        chat.initiateConversation('suporte', 'Suporte', userId, '   ');
      try {
        for (const alvo of [
          await semPerfil(),
          await comPerfil('aluno'),
          await comPerfil('estudante', { visualizarMinhasInscricoes: true }),
        ]) {
          await expect(contatar(alvo.id)).rejects.toThrow('Mensagem vazia');
        }
        const { u: gestor } = await comDoisPerfis({
          gerenciarEstudantes: true,
        });
        await expect(contatar(gestor.id)).rejects.toThrow(
          'Apenas estudantes podem ser contatados',
        );
      } finally {
        escopo.mockRestore();
      }
    });

    it('⚠️ chat: sem perfil é estudante, não 401', async () => {
      const u = await semPerfil();
      await expect(
        app.get(ChatService).resolveActor(u.id),
      ).resolves.toMatchObject({ actorType: 'student' });
    });

    it('saídas com dois perfis: roles na listagem e funcoes no resumo, o primeiro é o principal', async () => {
      const { u, a, z } = await comDoisPerfis({});
      const lista = await userService.findAllByWithRoleName({
        page: 1,
        limit: 10,
        name: u.email,
        roleId: '',
      } as any);
      expect(lista.data[0]).toMatchObject({
        roleId: a.id,
        roleName: a.name,
        roles: [
          { id: a.id, name: a.name },
          { id: z.id, name: z.name },
        ],
      });
      const resumo = await app.get(ResumoDoUsuarioService).resumo(u.id);
      expect(resumo.conta).toMatchObject({
        funcao: { id: a.id, nome: a.name },
        funcoes: [
          { id: a.id, nome: a.name },
          { id: z.id, nome: z.name },
        ],
      });
    });
  });
});
