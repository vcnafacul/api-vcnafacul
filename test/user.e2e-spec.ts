import { faker } from '@faker-js/faker/locale/af_ZA';
import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import { AppModule } from 'src/app.module';
import { RoleSeedService } from 'src/db/seeds/1-role.seed';
import { RoleUpdateAdminSeedService } from 'src/db/seeds/2-role-update-admin.seed';
import { HasEmailDtoInput } from 'src/modules/user/dto/has-email.dto.input';
import { LoginDtoInput } from 'src/modules/user/dto/login.dto.input';
import { UserRepository } from 'src/modules/user/user.repository';
import { PermissionsGuard } from 'src/shared/guards/permission.guard';
import { EmailService } from 'src/shared/services/email/email.service';
import { DiscordWebhook } from 'src/shared/services/webhooks/discord';
import * as request from 'supertest';
import { randomUUID } from 'crypto';
import { Role } from 'src/modules/role/role.entity';
import { gravarPerfis } from 'src/modules/user/perfis';
import { UserService } from 'src/modules/user/user.service';
import { DataSource } from 'typeorm';
import { esperarGravacaoDupla } from './utils/gravacao-dupla';

jest.mock('src/shared/services/webhooks/discord.ts');
import { CreateUserDtoInputFaker } from './faker/create-user.dto.input.faker';
import { createNestAppTest } from './utils/createNestAppTest';
import { PropositoDoToken } from 'src/shared/auth/token-de-email';

describe('User e2e', () => {
  let app: INestApplication;
  let emailService: EmailService;
  let roleSeedService: RoleSeedService;
  let roleUpdateAdminSeedService: RoleUpdateAdminSeedService;
  let userRepository: UserRepository;
  let dataSource: DataSource;
  let userService: UserService;
  let jwtService: JwtService;

  beforeEach(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
      providers: [EmailService, ConfigService],
    })
      .overrideProvider(DiscordWebhook)
      .useValue({ sendMessage: jest.fn() })
      .overrideGuard(PermissionsGuard) // Here we are replacing the guard with a mock
      .useValue({
        canActivate: jest.fn(() => true),
      })
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .overrideProvider(EmailService)
      .useValue({
        sendCreateUser: jest.fn(),
      })
      .compile();

    app = createNestAppTest(moduleFixture);
    emailService = moduleFixture.get<EmailService>(EmailService);
    roleSeedService = moduleFixture.get<RoleSeedService>(RoleSeedService);
    roleUpdateAdminSeedService = moduleFixture.get<RoleUpdateAdminSeedService>(
      RoleUpdateAdminSeedService,
    );
    userRepository = moduleFixture.get<UserRepository>(UserRepository);
    dataSource = moduleFixture.get<DataSource>(DataSource);
    userService = moduleFixture.get<UserService>(UserService);
    jwtService = moduleFixture.get<JwtService>(JwtService);

    await app.init();
    await roleSeedService.seed();
    await roleUpdateAdminSeedService.seed();
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  it('should create a user', async () => {
    const newUser = CreateUserDtoInputFaker();
    await request(app.getHttpServer()).post('/user').send(newUser).expect(201);
    expect(emailService.sendCreateUser).toHaveBeenCalledTimes(1);
  }, 30000);

  describe('gravação dupla do perfil (066/01b)', () => {
    const aluno = () =>
      dataSource.getRepository(Role).findOneByOrFail({ name: 'aluno' });
    const admin = () =>
      dataSource.getRepository(Role).findOneByOrFail({ name: 'admin' });
    const criar = async () => {
      const dto = CreateUserDtoInputFaker();
      await request(app.getHttpServer()).post('/user').send(dto).expect(201);
      return userRepository.findOneBy({ email: dto.email });
    };

    it('066/05a: conta nova nasce sem perfil — nem na coluna, nem na users_roles', async () => {
      const user = await criar();
      await esperarGravacaoDupla(dataSource, user.id, null);
    }, 30000);

    it('updateRole: troca nas duas', async () => {
      const user = await criar();
      const perfil = await admin();
      await userService.updateRole(user.id, perfil.id);
      await esperarGravacaoDupla(dataSource, user.id, perfil.id);
    }, 30000);

    it('updateRole com perfil que não existe: 404 e nada muda', async () => {
      const user = await criar();
      const perfil = await admin();
      await userService.updateRole(user.id, perfil.id);
      await expect(
        userService.updateRole(user.id, randomUUID()),
      ).rejects.toMatchObject({ status: 404 });
      await esperarGravacaoDupla(dataSource, user.id, perfil.id);
    }, 30000);

    it('⚠️ save do usuário lido antes da troca de perfil não volta a coluna ao perfil velho', async () => {
      const user = await criar();
      const lidoAntes = await userRepository.findOneBy({ id: user.id });
      const perfil = await admin();
      await userService.updateRole(user.id, perfil.id);

      lidoAntes.firstName = 'Nome Novo';
      await userRepository.update(lidoAntes);
      await userRepository.updateLastAcess(lidoAntes);

      await esperarGravacaoDupla(dataSource, user.id, perfil.id);
      const depois = await userRepository.findOneBy({ id: user.id });
      expect(depois.firstName).toBe('Nome Novo');
      expect(depois.lastAccess).not.toBeNull();
    }, 30000);

    it('⚠️ gravarPerfis segue a transação de quem chama: falha depois desfaz as duas', async () => {
      const user = await criar();
      const perfil = await admin();
      await expect(
        dataSource.transaction(async (m) => {
          await gravarPerfis(m, user.id, [perfil.id]);
          throw new Error('falha no meio');
        }),
      ).rejects.toThrow('falha no meio');
      await esperarGravacaoDupla(dataSource, user.id, null);
    }, 30000);

    it('066/05a: conta nova sem perfil faz login, e o token é igual ao de quem é aluno', async () => {
      const dto = CreateUserDtoInputFaker();
      await request(app.getHttpServer()).post('/user').send(dto).expect(201);
      const user = await userRepository.findOneBy({ email: dto.email });
      user.emailConfirmSended = null;
      await userRepository.update(user);

      const entrar = async () => {
        const { body } = await request(app.getHttpServer())
          .post('/user/login')
          .send({ email: dto.email, password: dto.password })
          .expect(200);
        await request(app.getHttpServer())
          .get('/user/me')
          .set({ Authorization: `Bearer ${body.access_token}` })
          .expect(200);
        return jwtService.decode(body.access_token);
      };

      const semPerfil = await entrar();
      expect(semPerfil.roles).toEqual([]);
      expect(semPerfil.roleId).toBeNull();

      const perfilAluno = await aluno();
      await userRepository.definirPerfis(user.id, [perfilAluno.id]);
      const comAluno = await entrar();
      // só o claim `roleId` muda (A1: o `aluno` não tem permissão)
      expect(comAluno.roles).toEqual(semPerfil.roles);
      expect(comAluno.profiles).toEqual(semPerfil.profiles);
      expect(comAluno.roleId).toBe(perfilAluno.id);
    }, 30000);
  });

  it('should not create a user with the same email', async () => {
    const newUser = CreateUserDtoInputFaker();
    await request(app.getHttpServer()).post('/user').send(newUser).expect(201);
    await request(app.getHttpServer()).post('/user').send(newUser).expect(400); //409 is the status code for conflict
    expect(emailService.sendCreateUser).toHaveBeenCalledTimes(1);
  });

  it('should not create a user with different password and password_confirmation', async () => {
    const newUser = CreateUserDtoInputFaker();
    newUser.password_confirmation = faker.internet.password();
    await request(app.getHttpServer())
      .post('/user')
      .send(newUser)
      .expect(409)
      .expect((res) => {
        expect(res.body).toEqual({
          statusCode: 409,
          message: 'As senhas não coincidem',
        });
      });
    expect(emailService.sendCreateUser).toHaveBeenCalledTimes(0);
  });

  it('should confirm email', async () => {
    const newUser = CreateUserDtoInputFaker();
    await request(app.getHttpServer()).post('/user').send(newUser).expect(201);
    const user = await userRepository.findOneBy({ email: newUser.email });

    const token = await jwtService.signAsync(
      // ⚠️ Com o propósito — é o que o `create` assina (card 01 do convite).
      { user: { id: user.id }, typ: PropositoDoToken.confirmarEmail },
      { expiresIn: '2h' },
    );

    await request(app.getHttpServer())
      .patch(`/user/confirmemail`)
      .set({
        Authorization: `Bearer ${token}`,
      })
      .expect(200)
      .expect((res) => {
        expect(res.body).toHaveProperty('access_token');
      });
  }, 30000);

  it('⚠️ token de LOGIN não confirma email, e token de email não é login', async () => {
    /*
      Card 01 de `convite-de-colaborador`: os tokens de email eram assinados
      igual ao de login, e o link valia como credencial em qualquer rota.
    */
    const newUser = CreateUserDtoInputFaker();
    await request(app.getHttpServer()).post('/user').send(newUser).expect(201);
    const user = await userRepository.findOneBy({ email: newUser.email });

    const deLogin = await jwtService.signAsync({ user: { id: user.id } });
    await request(app.getHttpServer())
      .patch(`/user/confirmemail`)
      .set({ Authorization: `Bearer ${deLogin}` })
      .expect(401);

    const deEmail = await jwtService.signAsync({
      user: { id: user.id },
      typ: PropositoDoToken.confirmarEmail,
    });
    await request(app.getHttpServer())
      .get(`/user/me`)
      .set({ Authorization: `Bearer ${deEmail}` })
      .expect(401);
  }, 30000);

  it('should throw an error if user not found', () => {
    const loginInput: LoginDtoInput = {
      email: 'notfound@example.com',
      password: 'password123',
    };
    return request(app.getHttpServer())
      .post('/user/login')
      .send(loginInput)
      .expect(404);
  }, 30000);

  it('should throw an error if password is invalid', async () => {
    const newUser = CreateUserDtoInputFaker();
    await request(app.getHttpServer()).post('/user').send(newUser).expect(201);

    const loginInput: LoginDtoInput = {
      email: newUser.email,
      password: 'wrongpassword',
    };
    await request(app.getHttpServer())
      .post('/user/login')
      .send(loginInput)
      .expect(409)
      .expect({ statusCode: 409, message: 'password invalid' });
  });

  it('should throw an error if email is not confirmed', async () => {
    const newUser = CreateUserDtoInputFaker();
    await request(app.getHttpServer()).post('/user').send(newUser).expect(201);

    const loginInput: LoginDtoInput = {
      email: newUser.email,
      password: newUser.password,
    };
    await request(app.getHttpServer())
      .post('/user/login')
      .send(loginInput)
      .expect(401)
      .expect({ statusCode: 401, message: 'waiting email validation' });
  });

  it('should throw an error if email confirmation sent less than 2 hours ago', async () => {
    const newUser = CreateUserDtoInputFaker();
    await request(app.getHttpServer()).post('/user').send(newUser).expect(201);

    const user = await userRepository.findOneBy({ email: newUser.email });
    user.emailConfirmSended = new Date(); // Simulate recent email sent
    await userRepository.create(user);

    const loginInput: LoginDtoInput = {
      email: newUser.email,
      password: newUser.password,
    };
    await request(app.getHttpServer())
      .post('/user/login')
      .send(loginInput)
      .expect(401)
      .expect({ statusCode: 401, message: 'waiting email validation' });
  });

  it('should return access token on successful login', async () => {
    const newUser = CreateUserDtoInputFaker();
    await request(app.getHttpServer()).post('/user').send(newUser).expect(201);

    const user = await userRepository.findOneBy({ email: newUser.email });
    user.emailConfirmSended = null; // Simulate email not sent
    await userRepository.create(user);

    const loginInput: LoginDtoInput = {
      email: newUser.email,
      password: newUser.password,
    };
    await request(app.getHttpServer())
      .post('/user/login')
      .send(loginInput)
      .expect(200)
      .expect((res) => {
        expect(res.body).toHaveProperty('access_token');
      });
  });

  it('should say that email not exist', async () => {
    const dto: HasEmailDtoInput = {
      email: faker.internet.email(),
    };
    await request(app.getHttpServer())
      .post('/user/hasemail')
      .send(dto)
      .expect(200)
      .expect((res) => {
        expect(res.body).toBe(false);
      });
  });

  it('should say that email exist', async () => {
    const newUser = CreateUserDtoInputFaker();
    await request(app.getHttpServer()).post('/user').send(newUser).expect(201);

    const dto: HasEmailDtoInput = {
      email: newUser.email,
    };
    await request(app.getHttpServer())
      .post('/user/hasemail')
      .send(dto)
      .expect(400);
  });
});
