import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import { randomUUID } from 'crypto';
import { AppModule } from 'src/app.module';
import { RoleSeedService } from 'src/db/seeds/1-role.seed';
import { RoleUpdateAdminSeedService } from 'src/db/seeds/2-role-update-admin.seed';
import { Role } from 'src/modules/role/role.entity';
import { UserRepository } from 'src/modules/user/user.repository';
import { UserService } from 'src/modules/user/user.service';
import { EmailService } from 'src/shared/services/email/email.service';
import { DiscordWebhook } from 'src/shared/services/webhooks/discord';
import * as request from 'supertest';
import { DataSource } from 'typeorm';
import { CreateUserDtoInputFaker } from './faker/create-user.dto.input.faker';
import { createNestAppTest } from './utils/createNestAppTest';

jest.mock('src/shared/services/email/email.service');
jest.mock('src/shared/services/webhooks/discord.ts');

/**
 * tickets/066 02a: a permissão vem da `users_roles` — vale se **algum** perfil
 * a dá. ⚠️ Com o `PermissionsGuard` REAL (o `user.e2e` o substitui).
 */
describe('Permissões efetivas pela users_roles (066/02a)', () => {
  let app: INestApplication;
  let jwtService: JwtService;
  let userService: UserService;
  let userRepository: UserRepository;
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
    dataSource = moduleFixture.get(DataSource);
    await app.init();
    await moduleFixture.get(RoleSeedService).seed();
    await moduleFixture.get(RoleUpdateAdminSeedService).seed();
  });

  afterAll(async () => {
    if (app) await app.close();
  }, 30000);

  const perfil = (nome: string, permissoes: Partial<Role> = {}) =>
    dataSource
      .getRepository(Role)
      .save({ name: `${nome} ${randomUUID().slice(0, 8)}`, ...permissoes });

  async function usuario() {
    const dto = CreateUserDtoInputFaker();
    await userService.create(dto);
    const u = await userRepository.findOneBy({ email: dto.email });
    const token = await jwtService.signAsync({ user: { id: u.id } });
    return { u, token };
  }

  // GET /role exige alterarPermissao
  const listarPerfis = (token: string) =>
    request(app.getHttpServer())
      .get('/role')
      .set({ Authorization: `Bearer ${token}` });

  it('⚠️ dois perfis, só o segundo com a permissão → passa', async () => {
    const { u, token } = await usuario();
    const sem = await perfil('A sem');
    const com = await perfil('B com', { alterarPermissao: true });

    await userRepository.definirPerfis(u.id, [sem.id]);
    await listarPerfis(token).expect(403);

    await userRepository.definirPerfis(u.id, [sem.id, com.id]);
    await listarPerfis(token).expect(200);
  }, 30000);

  it('sem perfil nenhum → 403', async () => {
    const { u, token } = await usuario();
    await userRepository.definirPerfis(u.id, []);
    await listarPerfis(token).expect(403);
  }, 30000);

  it('⚠️ a permissão segue a users_roles, não a coluna antiga', async () => {
    const { u, token } = await usuario();
    const com = await perfil('C com', { alterarPermissao: true });
    // só a coluna (que o 09c1 ainda grava, para um rollback): não dá permissão
    await dataSource.query('UPDATE users SET roleId = ? WHERE id = ?', [
      com.id,
      u.id,
    ]);
    await listarPerfis(token).expect(403);
  }, 30000);

  it('token: roles é a união e roleId é o perfil principal', async () => {
    const { u } = await usuario();
    const a = await perfil('A token', { gerenciarEstudantes: true });
    const b = await perfil('B token', { gerenciarTurmas: true });
    await userRepository.definirPerfis(u.id, [b.id, a.id]);

    const sessao = await userService.emitirSessao(
      await userRepository.findOneBy({ id: u.id }),
    );
    const claims = jwtService.decode(sessao.access_token) as {
      roles: string[];
      roleId?: string;
    };
    expect(claims.roles).toEqual(
      expect.arrayContaining(['gerenciarEstudantes', 'gerenciarTurmas']),
    );
    // 066/09b: o claim do perfil único saiu
    expect(claims.roleId).toBeUndefined();

    // o refresh (a cada 15 min) devolve o mesmo
    const renovada = await userService.refresh(sessao.refresh_token);
    const renovados = jwtService.decode(renovada.access_token) as {
      roles: string[];
      roleId?: string;
    };
    expect(renovados.roles).toEqual(
      expect.arrayContaining(['gerenciarEstudantes', 'gerenciarTurmas']),
    );
    expect(renovados.roleId).toBeUndefined();
  }, 30000);
});
