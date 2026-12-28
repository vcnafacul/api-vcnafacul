import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import { randomUUID } from 'crypto';
import { AppModule } from 'src/app.module';
import { UserNicknameRequired1798476112162 } from 'src/db/migrations/1798476112162-user_nickname_required';
import { ChatService } from 'src/modules/chat/chat.service';
import { StatusApplication } from 'src/modules/prepCourse/studentCourse/enums/stastusApplication';
import { StudentCourse } from 'src/modules/prepCourse/studentCourse/student-course.entity';
import { User } from 'src/modules/user/user.entity';
import { UserService } from 'src/modules/user/user.service';
import { EmailService } from 'src/shared/services/email/email.service';
import { DiscordWebhook } from 'src/shared/services/webhooks/discord';
import * as request from 'supertest';
import { DataSource } from 'typeorm';
import { CreateUserDtoInputFaker } from './faker/create-user.dto.input.faker';
import { createNestAppTest } from './utils/createNestAppTest';

jest.mock('src/shared/services/email/email.service');
jest.mock('src/shared/services/webhooks/discord.ts');

describe('Apelido (tickets/073)', () => {
  let app: INestApplication;
  let ds: DataSource;

  beforeAll(async () => {
    const modulo: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
      providers: [EmailService, ConfigService],
    })
      .overrideProvider(DiscordWebhook)
      .useValue({ sendMessage: jest.fn() })
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = createNestAppTest(modulo);
    ds = modulo.get(DataSource);
    await app.init();
  });

  afterAll(async () => {
    if (app) await app.close();
  }, 30000);

  const dados = (extra: object = {}) => ({
    ...CreateUserDtoInputFaker(),
    email: `${randomUUID()}@teste.com`,
    ...extra,
  });
  /** Conta antiga: a nova não guarda o nome (05b). */
  const criar = async (extra: object = {}) => {
    const u = await app
      .get(UserService)
      .createUser(dados({ nickname: 'Maria', ...extra }));
    await ds.getRepository(User).update(u.id, { firstName: 'Maria' });
    return Object.assign(u, { firstName: 'Maria' });
  };
  const ler = (id: string) => ds.getRepository(User).findOneBy({ id });
  const put = async (id: string, corpo: object) =>
    request(app.getHttpServer())
      .put('/user')
      .set({
        Authorization: `Bearer ${await app
          .get(JwtService)
          .signAsync({ user: { id }, roles: [] })}`,
      })
      .send(corpo);

  describe('cadastro', () => {
    const cadastrar = (corpo: object) =>
      request(app.getHttpServer()).post('/user').send(corpo);
    const apelido = async (email: string) =>
      (await ds.getRepository(User).findOneBy({ email })).nickname;

    it('grava o apelido escolhido, sem espaços nas pontas, e aceita repetido', async () => {
      for (let i = 0; i < 2; i++) {
        const dto = dados({ nickname: '  Mari  ' });
        await cadastrar(dto).expect(201);
        expect(await apelido(dto.email)).toBe('Mari');
      }
    }, 30000);

    const minimo = (extra: object = {}) => {
      const { email, password, password_confirmation } = dados();
      return {
        email,
        password,
        password_confirmation,
        nickname: 'Mari',
        lgpd: true,
        isAtLeast14: true,
        ...extra,
      };
    };
    const PESSOAIS = {
      firstName: 'Maria',
      lastName: 'Silva',
      socialName: 'João',
      phone: '11955554444',
      gender: 2,
      birthday: '2000-01-01',
      state: 'SP',
      city: 'Campinas',
      about: 'oi',
    };

    it('mínimo (05b): só apelido, termos e 14 anos cria a conta', async () => {
      const dto = minimo();
      await cadastrar(dto).expect(201);
      expect(await apelido(dto.email)).toBe('Mari');
    }, 30000);

    it('⚠️ os dados pessoais que vierem no corpo não são gravados (05b)', async () => {
      const dto = minimo({ ...PESSOAIS, googleId: 'g-1' });
      await cadastrar(dto).expect(201);
      const conta = await ds.getRepository(User).findOneBy({
        email: dto.email,
      });
      const vazios = [...Object.keys(PESSOAIS), 'googleId'].map((c) => [
        c,
        conta[c],
      ]);
      expect(vazios).toEqual(vazios.map(([c]) => [c, null]));
      expect(conta).toMatchObject({ nickname: 'Mari', useSocialName: false });
    }, 30000);

    it.each([
      ['sem apelido', { nickname: undefined }],
      ['sem apelido, só com o nome', { nickname: undefined, ...PESSOAIS }],
      ['sem aceitar os termos', { lgpd: false }],
      ['sem dizer a idade', { isAtLeast14: undefined }],
      [
        'só com o nascimento de adulto',
        { isAtLeast14: undefined, birthday: '2000-01-01' },
      ],
      ['caixa dos 14 anos desmarcada', { isAtLeast14: false }],
    ])('%s → 400, sem criar a conta', async (_, extra) => {
      const dto = minimo(extra);
      await cadastrar(dto).expect(400);
      expect(await ds.getRepository(User).countBy({ email: dto.email })).toBe(
        0,
      );
      // o cadastro feito na inscrição de um cursinho
      await request(app.getHttpServer())
        .post(`/student-course/user/${randomUUID()}`)
        .send(dto)
        .expect(400);
      expect(await ds.getRepository(User).countBy({ email: dto.email })).toBe(
        0,
      );
    });

    it.each([
      ['só espaços', '   '],
      ['1 letra', ' a '],
      ['mais de 30', 'a'.repeat(31)],
    ])('%s → 400', async (_, nickname) => {
      await cadastrar(dados({ nickname })).expect(400);
    });
  });

  it('o e-mail de redefinir senha chama pelo apelido (07a)', async () => {
    const u = await criar({ nickname: 'Mari' });
    const enviar = jest
      .spyOn(app.get(UserService)['emailService'], 'sendForgotPasswordMail')
      .mockResolvedValue(undefined);
    await app.get(UserService).forgotPassword(u.email);
    expect(enviar).toHaveBeenCalledWith('Mari', u.email, expect.any(String));
    enviar.mockRestore();
  }, 30000);

  it('a conversa do chat abre com o apelido e o e-mail da conta (12a)', async () => {
    const u = await criar({ nickname: 'Mari' });
    const abrir = jest
      .spyOn(app.get(ChatService, { strict: false }), 'openConversation')
      .mockResolvedValue({ id: 'c1' });
    const { access_token } = await app.get(UserService).emitirSessao(u);
    const metadata = {
      page: '/x',
      userAgent: 'UA',
      device: 'desktop',
      browser: 'chrome',
    };
    await request(app.getHttpServer())
      .post('/chat/conversation/open')
      .set({ Authorization: `Bearer ${access_token}` })
      .send({ metadata })
      .expect(201);
    expect(abrir.mock.calls[0].slice(0, 2)).toEqual([
      u.id,
      { userName: 'Mari', userEmail: u.email },
    ]);
    abrir.mockRestore();
  }, 30000);

  it('⚠️ token (login e refresh) e /user/me: só id, e-mail e apelido (073/08)', async () => {
    const u = await criar({ nickname: 'Mari' });
    // conta antiga: as colunas pessoais ainda estão preenchidas
    expect(u).toMatchObject({ firstName: 'Maria' });
    const conta = { id: u.id, email: u.email, nickname: 'Mari' };
    const usuarioDe = (token: string) =>
      (app.get(JwtService).decode(token) as any).user;

    const { access_token, refresh_token } = await app
      .get(UserService)
      .emitirSessao(u);
    expect(usuarioDe(access_token)).toEqual(conta);
    const renovada = await app.get(UserService).refresh(refresh_token);
    expect(usuarioDe(renovada.access_token)).toEqual(conta);

    const { body } = await request(app.getHttpServer())
      .get('/user/me')
      .set({ Authorization: `Bearer ${access_token}` })
      .expect(200);
    expect(body).toEqual({
      ...conta,
      collaborator: false,
      profiles: expect.any(Array),
      cadastroBloqueado: false,
    });
  }, 30000);

  describe('PUT /user', () => {
    it('troca o apelido; igual ao atual → 304', async () => {
      const u = await criar();
      expect((await put(u.id, { nickname: ' Mari ' })).status).toBe(200);
      expect((await ler(u.id)).nickname).toBe('Mari');
      expect((await put(u.id, { nickname: 'Mari' })).status).toBe(304);
    }, 30000);

    it.each([
      ['sem apelido', { firstName: 'Bia' }],
      ['só espaços', { nickname: ' ' }],
      ['mais de 30', { nickname: 'a'.repeat(31) }],
    ])(
      '%s → 400, nada muda',
      async (_, corpo) => {
        const u = await criar();
        expect((await put(u.id, corpo)).status).toBe(400);
        expect(await ler(u.id)).toMatchObject({
          nickname: 'Maria',
          firstName: 'Maria',
        });
      },
      30000,
    );

    it('⚠️ com matrícula ativa troca o apelido; os dados pessoais do corpo são descartados', async () => {
      const u = await criar();
      await ds.getRepository(StudentCourse).save({
        userId: u.id,
        firstName: 'Maria',
        lastName: 'Silva',
        birthday: new Date('2000-01-01'),
        cpf: '529.982.247-25',
        email: u.email,
        applicationStatus: StatusApplication.Enrolled,
      });
      const r = await put(u.id, { nickname: 'Mari', firstName: 'Bia' });
      expect(r.status).toBe(200);
      expect(await ler(u.id)).toMatchObject({
        nickname: 'Mari',
        firstName: 'Maria',
      });
    }, 30000);
  });

  it('⚠️ migration: preenche quem está sem apelido, não troca o escolhido, e a coluna fica obrigatória', async () => {
    const casos: [object, string][] = [
      [{ firstName: 'Maria' }, 'Maria'],
      [{ firstName: '  Ana  ' }, 'Ana'],
      [{ firstName: 'Maria', socialName: 'João', useSocialName: true }, 'João'],
      [
        { firstName: 'Maria', socialName: 'João', useSocialName: false },
        'Maria',
      ],
      [{ firstName: 'Maria', socialName: '  ', useSocialName: true }, 'Maria'],
      [{ firstName: 'Maria', socialName: null, useSocialName: true }, 'Maria'],
      [{ firstName: 'É'.repeat(40) }, 'É'.repeat(30)],
      [{ firstName: `${'a'.repeat(29)} bc` }, 'a'.repeat(29)],
      [{ firstName: null }, 'Usuário'],
      [{ firstName: '  ', nickname: '' }, 'Usuário'],
    ];
    const migration = new UserNicknameRequired1798476112162();
    const qr = ds.createQueryRunner();
    const ids: string[] = [];
    let escolhido: User;
    try {
      await migration.down(qr);
      for (const [caso] of casos) {
        const { id } = await criar();
        await ds.getRepository(User).update(id, {
          useSocialName: false,
          nickname: null,
          ...caso,
        });
        ids.push(id);
      }
      escolhido = await criar({ nickname: 'Mari' });
    } finally {
      await migration.up(qr);
      await qr.release();
    }

    const apelidos = await Promise.all(
      ids.map(async (id) => (await ler(id)).nickname),
    );
    expect(apelidos).toEqual(casos.map(([, esperado]) => esperado));
    expect((await ler(escolhido.id)).nickname).toBe('Mari');
    await expect(
      ds.getRepository(User).update(escolhido.id, { nickname: null }),
    ).rejects.toThrow(/nickname/);
  }, 60000);
});
