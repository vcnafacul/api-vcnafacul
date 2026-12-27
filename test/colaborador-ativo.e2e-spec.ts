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
import {
  atualizarComPerfil,
  esperarGravacaoDupla,
  perfisDoUsuario,
} from './utils/gravacao-dupla';
import { DataSource, Repository } from 'typeorm';
import { CreateGeoDTOInputFaker } from './faker/create-geo.dto.input.faker';
import { CreateUserDtoInputFaker } from './faker/create-user.dto.input.faker';
import { DADOS_DO_COLABORADOR } from './utils/colaborador';
import { createNestAppTest } from './utils/createNestAppTest';
import { perfilPrincipal } from 'src/modules/user/perfis';
import { criarCursinhoComRepresentante } from './utils/cursinho';

jest.mock('src/shared/services/email/email.service');
jest.mock('src/shared/services/blob/blob-service.ts');
jest.mock('src/shared/services/webhooks/discord.ts');

/**
 * Inativar/reativar colaborador (tickets-documentacao, card 02) contra o MySQL
 * real, com JWT e `PermissionsGuard` de verdade.
 *
 * ⚠️ Antes, a rota não conferia o cursinho: o gestor de um cursinho inativava
 * (e rebaixava para `aluno`) colaborador de outro, o admin ou a si mesmo — e
 * reativar não devolvia a função.
 */
describe('Ativar e inativar colaborador (e2e)', () => {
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

  const ativo = (token: string, colabId: string, body?: object) => {
    const r = request(app.getHttpServer())
      .patch(`/collaborator/${colabId}/active`)
      .set({ Authorization: `Bearer ${token}` });
    return body ? r.send(body) : r;
  };

  const estado = async (colabId: string, userId: string) => {
    const [c] = await dataSource.query(
      // as guardadas moram na lista (a coluna saiu no 09c2); uma só nos testes
      `SELECT actived, (SELECT GROUP_CONCAT(role_id) FROM collaborators_roles_before_inactive WHERE collaborator_id = c.id) AS guardada FROM collaborators c WHERE c.id = ?`,
      [colabId],
    );
    const u = await userRepository.findOneBy({ id: userId });
    return {
      actived: !!Number(c.actived),
      guardada: c.guardada,
      role: perfilPrincipal(u.roles)?.name,
    };
  };

  it('inativar → reativar devolve a função original (gestão, sem ser admin)', async () => {
    const c = await cursinho();
    const gestor = await membro(c.id, c.gestao);
    const prof = await membro(c.id, c.professor);

    const inativou = await ativo(gestor.token, prof.colabId, {
      actived: false,
    }).expect(200);
    // 066/05a: inativado fica sem perfil (era o `aluno`)
    expect(inativou.body).toMatchObject({
      actived: false,
      roles: [],
      funcaoRestaurada: false,
    });
    expect(inativou.body).not.toHaveProperty('role'); // 066/09b: só a lista
    expect(await estado(prof.colabId, prof.userId)).toEqual({
      actived: false,
      guardada: c.professor.id,
      role: undefined,
    });
    await esperarGravacaoDupla(dataSource, prof.userId, null);

    const reativou = await ativo(gestor.token, prof.colabId, {
      actived: true,
    }).expect(200);
    expect(reativou.body).toMatchObject({
      actived: true,
      roles: [expect.objectContaining({ id: c.professor.id })],
      funcaoRestaurada: true,
    });
    expect(await estado(prof.colabId, prof.userId)).toEqual({
      actived: true,
      guardada: null,
      role: c.professor.name,
    });
    await esperarGravacaoDupla(dataSource, prof.userId, c.professor.id);

    const [log] = await dataSource.query(
      `SELECT COUNT(*) AS n FROM log_partner WHERE partner_id = ? AND description LIKE 'Colaborador %'`,
      [c.id],
    );
    expect(Number(log.n)).toBe(2);
  });

  it('excluir sem perfil recomendado: sai sem perfil, na coluna e na users_roles (066/05a)', async () => {
    const c = await cursinho();
    const gestor = await membro(c.id, c.gestao);
    const prof = await membro(c.id, c.professor);

    const { body } = await request(app.getHttpServer())
      .patch(`/collaborator/${prof.colabId}/excluir`)
      .set({ Authorization: `Bearer ${gestor.token}` })
      .send({})
      .expect(200);

    // o client monta a mensagem com `role.name`: nunca `null`
    expect(body.role).toEqual({ id: null, name: 'Sem perfil' });
    await esperarGravacaoDupla(dataSource, prof.userId, null);
    const [saida] = await dataSource.query(
      'SELECT role_given_id AS dada FROM collaborators WHERE id = ?',
      [prof.colabId],
    );
    expect(saida.dada).toBeNull();
  });

  it('excluir funciona em cursinho sem representante (075/01)', async () => {
    const c = await cursinho();
    const gestor = await membro(c.id, c.gestao);
    const prof = await membro(c.id, c.professor);
    await dataSource.query(
      'UPDATE partner_prep_course SET representative = NULL WHERE id = ?',
      [c.id],
    );
    await request(app.getHttpServer())
      .patch(`/collaborator/${prof.colabId}/excluir`)
      .set({ Authorization: `Bearer ${gestor.token}` })
      .send({})
      .expect(200);
    const [saida] = await dataSource.query(
      'SELECT deleted_at FROM collaborators WHERE id = ?',
      [prof.colabId],
    );
    expect(saida.deleted_at).not.toBeNull();
  });

  it('⚠️ excluir que falha depois de gravar o perfil desfaz a coluna e a users_roles (066/01b)', async () => {
    const c = await cursinho();
    const gestor = await membro(c.id, c.gestao);
    const prof = await membro(c.id, c.professor);
    await esperarGravacaoDupla(dataSource, prof.userId, c.professor.id);

    // o último passo da transação (soft delete) falha
    const falha = jest
      .spyOn(Repository.prototype, 'softDelete')
      .mockRejectedValueOnce(new Error('falha no meio'));
    try {
      await request(app.getHttpServer())
        .patch(`/collaborator/${prof.colabId}/excluir`)
        .set({ Authorization: `Bearer ${gestor.token}` })
        .send({})
        .expect(500);
    } finally {
      falha.mockRestore();
    }

    await esperarGravacaoDupla(dataSource, prof.userId, c.professor.id);
  });

  /** O perfil principal é o de menor nome. */
  const principalDe = async (userId: string) => {
    const u = await userRepository.findOneBy({ id: userId });
    return perfilPrincipal(u.roles)?.id as string;
  };

  it('⚠️ escalada com dois perfis: o de admin NÃO é o principal → a gestão não inativa nem exclui (066/02b)', async () => {
    const c = await cursinho();
    const gestor = await membro(c.id, c.gestao);
    const alvo = await membro(c.id, c.aComum);
    await userRepository.definirPerfis(alvo.userId, [c.aComum.id, c.zAdmin.id]);
    expect(await principalDe(alvo.userId)).toBe(c.aComum.id);

    await ativo(gestor.token, alvo.colabId, { actived: false }).expect(403);
    await request(app.getHttpServer())
      .patch(`/collaborator/${alvo.colabId}/excluir`)
      .set({ Authorization: `Bearer ${gestor.token}` })
      .send({})
      .expect(403);
  });

  it('quem pede com dois perfis: o que gerencia colaboradores NÃO é o principal → inativa (066/02b)', async () => {
    const c = await cursinho();
    const gestor = await membro(c.id, c.aComum);
    await userRepository.definirPerfis(gestor.userId, [
      c.aComum.id,
      c.zGestao.id,
    ]);
    expect(await principalDe(gestor.userId)).toBe(c.aComum.id);
    const alvo = await membro(c.id, c.professor);

    await ativo(gestor.token, alvo.colabId, { actived: false }).expect(200);
  });

  it('sem corpo alterna, como o client antigo', async () => {
    const c = await cursinho();
    const gestor = await membro(c.id, c.gestao);
    const prof = await membro(c.id, c.professor);
    await ativo(gestor.token, prof.colabId).expect(200);
    expect((await estado(prof.colabId, prof.userId)).actived).toBe(false);
    await ativo(gestor.token, prof.colabId).expect(200);
    expect(await estado(prof.colabId, prof.userId)).toMatchObject({
      actived: true,
      role: c.professor.name,
    });
  });

  it('⚠️ colaborador de OUTRO cursinho → 403 e nada muda', async () => {
    const A = await cursinho();
    const B = await cursinho();
    const gestorDeA = await membro(A.id, A.gestao);
    const profDeB = await membro(B.id, B.professor);

    await ativo(gestorDeA.token, profDeB.colabId, { actived: false }).expect(
      403,
    );
    expect(await estado(profDeB.colabId, profDeB.userId)).toEqual({
      actived: true,
      guardada: null,
      role: B.professor.name,
    });
  });

  it('⚠️ gestão não inativa a coordenação (admin) do cursinho → 403', async () => {
    const c = await cursinho();
    const gestor = await membro(c.id, c.gestao);
    const coord = await membro(c.id, c.coordenacao);
    const r = await ativo(gestor.token, coord.colabId, {
      actived: false,
    }).expect(403);
    expect(r.body.message).toContain('Só o administrador do cursinho');
    expect((await estado(coord.colabId, coord.userId)).role).toBe(
      c.coordenacao.name,
    );
  });

  it('⚠️ ninguém inativa a si mesmo → 403', async () => {
    const c = await cursinho();
    const coord = await membro(c.id, c.coordenacao);
    await ativo(coord.token, coord.colabId, { actived: false }).expect(403);
    expect((await estado(coord.colabId, coord.userId)).actived).toBe(true);
  });

  it('a coordenação inativa e reativa outra coordenação, que volta como admin', async () => {
    const c = await cursinho();
    const coord = await membro(c.id, c.coordenacao);
    const outra = await membro(c.id, c.coordenacao);
    await ativo(coord.token, outra.colabId, { actived: false }).expect(200);
    await ativo(coord.token, outra.colabId, { actived: true }).expect(200);
    expect((await estado(outra.colabId, outra.userId)).role).toBe(
      c.coordenacao.name,
    );
  });

  it('⚠️ descrição de colaborador de OUTRO cursinho → 404', async () => {
    const A = await cursinho();
    const B = await cursinho();
    const gestorDeA = await membro(A.id, A.gestao);
    const profDeB = await membro(B.id, B.professor);
    await request(app.getHttpServer())
      .patch(`/collaborator/${profDeB.colabId}/description`)
      .set({ Authorization: `Bearer ${gestorDeA.token}` })
      .send({ description: 'invadido' })
      .expect(404);
    await request(app.getHttpServer())
      .patch(`/collaborator/${profDeB.colabId}/description`)
      .set({ Authorization: `Bearer ${(await membro(B.id, B.gestao)).token}` })
      .send({ description: 'do próprio cursinho' })
      .expect(200);
  });

  describe('frentes do colaborador (tickets-documentacao, card 42)', () => {
    const frentes = (token: string, colabId: string) =>
      request(app.getHttpServer())
        .get(`/collaborator/${colabId}/frentes`)
        .set({ Authorization: `Bearer ${token}` });

    it('⚠️ conta sem gerenciar colaboradores (estudante) → 403', async () => {
      const c = await cursinho();
      const prof = await membro(c.id, c.professor);
      const estudante = await novoUsuario();
      const token = await jwtService.signAsync({ user: { id: estudante.id } });
      await frentes(token, prof.colabId).expect(403);
    });

    it('⚠️ gestão de OUTRO cursinho → 404', async () => {
      const A = await cursinho();
      const B = await cursinho();
      const gestorDeA = await membro(A.id, A.gestao);
      const profDeB = await membro(B.id, B.professor);
      await frentes(gestorDeA.token, profDeB.colabId).expect(404);
    });

    it('gestão do próprio cursinho lê as frentes', async () => {
      const c = await cursinho();
      const gestor = await membro(c.id, c.gestao);
      const prof = await membro(c.id, c.professor);
      const r = await frentes(gestor.token, prof.colabId).expect(200);
      expect(r.body).toEqual({
        collaboratorId: prof.colabId,
        frentes: [],
        materias: [],
      });
    });

    it('⚠️ PUT :id/frentes não existe mais (qualquer conta sobrescrevia)', async () => {
      const c = await cursinho();
      const gestor = await membro(c.id, c.gestao);
      const prof = await membro(c.id, c.professor);
      await request(app.getHttpServer())
        .put(`/collaborator/${prof.colabId}/frentes`)
        .set({ Authorization: `Bearer ${gestor.token}` })
        .send({ frenteIds: ['qualquer'] })
        .expect(404);
    });
  });

  // ── tickets/066 07c: inativar, reativar e excluir com vários perfis ──

  describe('vários perfis (066/07c)', () => {
    const tabela = async (userId: string) =>
      (await perfisDoUsuario(dataSource, userId)).tabela.sort();
    const guardadas = async (colabId: string) =>
      (
        await dataSource.query(
          'SELECT role_id AS id FROM collaborators_roles_before_inactive WHERE collaborator_id = ?',
          [colabId],
        )
      )
        .map((r: { id: string }) => r.id)
        .sort();
    const dePlataforma = () =>
      dataSource.getRepository(Role).save({
        name: `plat-${Date.now()}-${Math.random()}`,
        criarQuestao: true,
        isRecommended: true,
      });

    it('2 funções do cursinho: inativar fica sem as duas (guardadas); reativar volta com as duas', async () => {
      const c = await cursinho();
      const coord = await membro(c.id, c.coordenacao);
      const prof = await membro(c.id, c.professor);
      await userRepository.definirPerfis(prof.userId, [
        c.professor.id,
        c.gestao.id,
      ]);

      await ativo(coord.token, prof.colabId, { actived: false }).expect(200);
      expect(await tabela(prof.userId)).toEqual([]);
      expect(await guardadas(prof.colabId)).toEqual(
        [c.professor.id, c.gestao.id].sort(),
      );

      const { body } = await ativo(coord.token, prof.colabId, {
        actived: true,
      }).expect(200);
      expect(body.funcaoRestaurada).toBe(true);
      expect(await tabela(prof.userId)).toEqual(
        [c.professor.id, c.gestao.id].sort(),
      );
      expect(await guardadas(prof.colabId)).toEqual([]);
    });

    it('⚠️ D6: com perfil de plataforma + 1 do cursinho, inativar MANTÉM o de plataforma', async () => {
      const c = await cursinho();
      const coord = await membro(c.id, c.coordenacao);
      const prof = await membro(c.id, c.professor);
      const plat = await dePlataforma();
      await userRepository.definirPerfis(prof.userId, [
        c.professor.id,
        plat.id,
      ]);

      await ativo(coord.token, prof.colabId, { actived: false }).expect(200);
      expect(await tabela(prof.userId)).toEqual([plat.id]);
      await ativo(coord.token, prof.colabId, { actived: true }).expect(200);
      expect(await tabela(prof.userId)).toEqual(
        [c.professor.id, plat.id].sort(),
      );
    });

    it('⚠️ renomear uma guardada (muda quem é a principal por nome) e reativar: volta com as duas', async () => {
      const c = await cursinho();
      const coord = await membro(c.id, c.coordenacao);
      const prof = await membro(c.id, c.professor);
      await userRepository.definirPerfis(prof.userId, [
        c.aComum.id, // "A-comum…" é a principal
        c.professor.id,
      ]);
      await ativo(coord.token, prof.colabId, { actived: false }).expect(200);

      await dataSource
        .getRepository(Role)
        .update({ id: c.aComum.id }, { name: `zz-renomeada ${Date.now()}` });

      await ativo(coord.token, prof.colabId, { actived: true }).expect(200);
      expect(await tabela(prof.userId)).toEqual(
        [c.aComum.id, c.professor.id].sort(),
      );
    });

    it('reativar quando uma das guardadas foi apagada: volta com as que sobraram', async () => {
      const c = await cursinho();
      const coord = await membro(c.id, c.coordenacao);
      const prof = await membro(c.id, c.professor);
      await userRepository.definirPerfis(prof.userId, [
        c.professor.id,
        c.aComum.id,
      ]);
      await ativo(coord.token, prof.colabId, { actived: false }).expect(200);

      await dataSource.getRepository(Role).delete({ id: c.aComum.id });

      const { body } = await ativo(coord.token, prof.colabId, {
        actived: true,
      }).expect(200);
      expect(body.funcaoRestaurada).toBe(true);
      expect(await tabela(prof.userId)).toEqual([c.professor.id]);
    });

    it('excluir sem e com perfil recomendado; ex-membros mostram as duas funções', async () => {
      const c = await cursinho();
      const coord = await membro(c.id, c.coordenacao);
      const semPerfil = await membro(c.id, c.professor);
      await userRepository.definirPerfis(semPerfil.userId, [
        c.professor.id,
        c.gestao.id,
      ]);
      const comPerfil = await membro(c.id, c.professor);
      const plat = await dePlataforma();
      const recomendado = await dePlataforma();
      await userRepository.definirPerfis(comPerfil.userId, [
        c.professor.id,
        plat.id,
      ]);

      await request(app.getHttpServer())
        .patch(`/collaborator/${semPerfil.colabId}/excluir`)
        .set({ Authorization: `Bearer ${coord.token}` })
        .send({})
        .expect(200);
      expect(await tabela(semPerfil.userId)).toEqual([]);

      await request(app.getHttpServer())
        .patch(`/collaborator/${comPerfil.colabId}/excluir`)
        .set({ Authorization: `Bearer ${coord.token}` })
        .send({ roleId: recomendado.id })
        .expect(200);
      // fica com o de plataforma + o recomendado; sai o do cursinho
      expect(await tabela(comPerfil.userId)).toEqual(
        [plat.id, recomendado.id].sort(),
      );
      // guarda só a do cursinho (não a de plataforma)
      expect(await guardadas(comPerfil.colabId)).toEqual([c.professor.id]);

      const { body } = await request(app.getHttpServer())
        .get('/collaborator/ex-membros')
        .set({ Authorization: `Bearer ${coord.token}` })
        .expect(200);
      const ex = body.data.find(
        (m: { id: string }) => m.id === semPerfil.colabId,
      );
      expect(ex.funcoesQueTinha.sort()).toEqual(
        [c.professor.name, c.gestao.name].sort(),
      );
    });
  });
});
