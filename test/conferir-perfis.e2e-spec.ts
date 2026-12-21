import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import { randomUUID } from 'crypto';
import { AppModule } from 'src/app.module';
import { RoleSeedService } from 'src/db/seeds/1-role.seed';
import { RoleUpdateAdminSeedService } from 'src/db/seeds/2-role-update-admin.seed';
import { GeoRepository } from 'src/modules/geo/geo.repository';
import { GeoService } from 'src/modules/geo/geo.service';
import { LogGeoRepository } from 'src/modules/geo/log-geo/log-geo.repository';
import { Collaborator } from 'src/modules/prepCourse/collaborator/collaborator.entity';
import { PartnerPrepCourse } from 'src/modules/prepCourse/partnerPrepCourse/partner-prep-course.entity';
import { PartnerPrepCourseService } from 'src/modules/prepCourse/partnerPrepCourse/partner-prep-course.service';
import { User } from 'src/modules/user/user.entity';
import { FormService } from 'src/modules/vcnafacul-form/form/form.service';
import { CreateGeoDTOInputFaker } from './faker/create-geo.dto.input.faker';
import { Role } from 'src/modules/role/role.entity';
import { UserRepository } from 'src/modules/user/user.repository';
import { UserService } from 'src/modules/user/user.service';
import { EmailService } from 'src/shared/services/email/email.service';
import { DiscordWebhook } from 'src/shared/services/webhooks/discord';
import { DataSource } from 'typeorm';
import {
  conferirPerfis,
  corrigirForaDoCursinho,
  corrigirPerfis,
} from '../scripts/conferir-perfis';
import { CreateUserDtoInputFaker } from './faker/create-user.dto.input.faker';
import { createNestAppTest } from './utils/createNestAppTest';
import { perfisDoUsuario } from './utils/gravacao-dupla';

jest.mock('src/shared/services/email/email.service');
jest.mock('src/shared/services/webhooks/discord.ts');

/**
 * tickets/066 04: o script que confere a fase 1 (coluna antiga × users_roles)
 * e corrige. Cada teste olha só os seus usuários (`userIds`): a base de teste
 * tem gente de outras suítes, inclusive com dois perfis.
 */
describe('scripts/conferir-perfis (066/04)', () => {
  let app: INestApplication;
  let ds: DataSource;
  let userService: UserService;
  let userRepository: UserRepository;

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
    ds = moduleFixture.get(DataSource);
    userService = moduleFixture.get(UserService);
    userRepository = moduleFixture.get(UserRepository);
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

  const perfil = (flags: Partial<Role> = {}) =>
    ds.getRepository(Role).save({ name: `cp-${randomUUID()}`, ...flags });

  async function usuario() {
    const dto = CreateUserDtoInputFaker();
    await userService.create(dto);
    return (await userRepository.findOneBy({ email: dto.email })).id;
  }

  it('sem diferença: coluna e tabela iguais (gravação dupla)', async () => {
    const id = await usuario();
    const r = await conferirPerfis(ds, { userIds: [id] });
    expect(r).toEqual({ usuarios: 1, divergencias: [], comVariosPerfis: 0 });
  });

  it('⚠️ coluna gravada sem a tabela (código antigo no deploy): aparece, com permissões diferentes', async () => {
    const id = await usuario();
    const admin = await perfil({ alterarPermissao: true });
    await ds.query('UPDATE users SET roleId = ? WHERE id = ?', [admin.id, id]);

    const { divergencias } = await conferirPerfis(ds, { userIds: [id] });
    expect(divergencias).toEqual([
      expect.objectContaining({
        userId: id,
        coluna: admin.id,
        permissoesDiferentes: true,
      }),
    ]);
  });

  it('--corrigir: dry-run não grava; --apply refaz a tabela pela coluna', async () => {
    const id = await usuario();
    const outro = await perfil();
    await ds.query('UPDATE users SET roleId = ? WHERE id = ?', [outro.id, id]);

    await expect(
      corrigirPerfis(ds, { aplicar: false, userIds: [id] }),
    ).resolves.toEqual({ corrigidos: [id] });
    expect((await perfisDoUsuario(ds, id)).tabela).not.toEqual([outro.id]);

    await corrigirPerfis(ds, { aplicar: true, userIds: [id] });
    expect(await perfisDoUsuario(ds, id)).toEqual({
      coluna: outro.id,
      tabela: [outro.id],
    });
    expect((await conferirPerfis(ds, { userIds: [id] })).divergencias).toEqual(
      [],
    );
  });

  it('⚠️ --corrigir recusa se alguém tem 2+ perfis (a coluna deixa de ser a verdade)', async () => {
    const id = await usuario();
    const [a, b] = await Promise.all([perfil(), perfil()]);
    await userRepository.definirPerfis(id, [a.id, b.id]);

    await expect(
      corrigirPerfis(ds, { aplicar: true, userIds: [id] }),
    ).rejects.toThrow(/2\+ perfis/);
    expect((await perfisDoUsuario(ds, id)).tabela).toHaveLength(2);
  });

  it('permissões iguais com perfis diferentes: diverge, mas sem "permissões diferentes"', async () => {
    const id = await usuario();
    const [a, b] = await Promise.all([
      perfil({ alterarPermissao: true }),
      perfil({ alterarPermissao: true }),
    ]);
    await userRepository.definirPerfis(id, [a.id]);
    await ds.query('UPDATE users SET roleId = ? WHERE id = ?', [b.id, id]);
    const { divergencias } = await conferirPerfis(ds, { userIds: [id] });
    expect(divergencias).toEqual([
      expect.objectContaining({ userId: id, permissoesDiferentes: false }),
    ]);
  });

  it('coluna vazia com a tabela preenchida: aparece, e --corrigir --apply esvazia a tabela', async () => {
    const id = await usuario();
    await ds.query('UPDATE users SET roleId = NULL WHERE id = ?', [id]);
    const { divergencias } = await conferirPerfis(ds, { userIds: [id] });
    expect(divergencias).toEqual([
      expect.objectContaining({ userId: id, coluna: null }),
    ]);
    await corrigirPerfis(ds, { aplicar: true, userIds: [id] });
    expect(await perfisDoUsuario(ds, id)).toEqual({ coluna: null, tabela: [] });
  });

  it('mais de um lote: ninguém pulado nem repetido', async () => {
    const ids = await Promise.all([usuario(), usuario(), usuario()]);
    const r = await conferirPerfis(ds, { userIds: ids, tamanhoDoLote: 1 });
    expect(r.usuarios).toBe(3);
    expect(r.divergencias).toEqual([]);
  });

  /** Cursinho novo, com um perfil dele. */
  async function cursinhoComPerfil() {
    const representante = await usuario();
    const geo = await app.get(GeoService).create(CreateGeoDTOInputFaker());
    const { id } = await app
      .get(PartnerPrepCourseService)
      .create({ geoId: geo.id, representative: representante }, representante);
    const doCursinho = await ds.getRepository(Role).save({
      name: `cp-cursinho-${randomUUID()}`,
      partnerPrepCourse: { id },
    } as Partial<Role>);
    return { cursinho: id as string, doCursinho };
  }

  const colaboradorDe = (
    userId: string,
    cursinho: string,
    extra: Partial<Collaborator> = {},
  ) =>
    ds.getRepository(Collaborator).save(
      Object.assign(new Collaborator(), {
        user: { id: userId } as User,
        partnerPrepCourse: { id: cursinho } as PartnerPrepCourse,
        actived: true,
        ...extra,
      }),
    );

  it('--corrigir-d4: fora do cursinho e ex-membro → aluno; colaborador ativo e inativo ficam', async () => {
    const [fora, ativo, inativo, exMembro] = await Promise.all([
      usuario(),
      usuario(),
      usuario(),
      usuario(),
    ]);
    const { cursinho, doCursinho } = await cursinhoComPerfil();
    for (const id of [fora, ativo, inativo, exMembro]) {
      await userRepository.definirPerfis(id, [doCursinho.id]);
    }
    await colaboradorDe(ativo, cursinho);
    await colaboradorDe(inativo, cursinho, { actived: false });
    const ex = await colaboradorDe(exMembro, cursinho, { actived: false });
    await ds.getRepository(Collaborator).softDelete({ id: ex.id });
    const escopo = { userIds: [fora, ativo, inativo, exMembro] };

    const registrados: string[] = [];
    const seco = await corrigirForaDoCursinho(ds, {
      aplicar: false,
      ...escopo,
      log: (c) => registrados.push(c.userId),
    });
    expect(seco.casos.map((c) => c.userId).sort()).toEqual(
      [fora, exMembro].sort(),
    );
    expect(seco.casos[0]).toMatchObject({
      roleId: doCursinho.id,
      coluna: doCursinho.id,
    });
    expect(registrados.sort()).toEqual([fora, exMembro].sort());
    expect((await perfisDoUsuario(ds, fora)).coluna).toBe(doCursinho.id);

    await corrigirForaDoCursinho(ds, { aplicar: true, ...escopo });
    const aluno = await ds
      .getRepository(Role)
      .findOneByOrFail({ name: 'aluno' });
    for (const id of [fora, exMembro]) {
      expect(await perfisDoUsuario(ds, id)).toEqual({
        coluna: aluno.id,
        tabela: [aluno.id],
      });
    }
    for (const id of [ativo, inativo]) {
      expect(await perfisDoUsuario(ds, id)).toEqual({
        coluna: doCursinho.id,
        tabela: [doCursinho.id],
      });
    }
  });

  it('⚠️ --corrigir-d4 recusa se alguém tem 2+ perfis (apagaria o de plataforma)', async () => {
    const id = await usuario();
    const { doCursinho } = await cursinhoComPerfil();
    const plataforma = await perfil({ alterarPermissao: true });
    await userRepository.definirPerfis(id, [doCursinho.id, plataforma.id]);

    await expect(
      corrigirForaDoCursinho(ds, { aplicar: true, userIds: [id] }),
    ).rejects.toThrow(/2\+ perfis/);
    expect((await perfisDoUsuario(ds, id)).tabela).toHaveLength(2);
  });
});
