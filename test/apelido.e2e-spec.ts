import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import { randomUUID } from 'crypto';
import { AppModule } from 'src/app.module';
import { UserNickname1798393905686 } from 'src/db/migrations/1798393905686-user_nickname';
import { ChatService } from 'src/modules/chat/chat.service';
import { StatusApplication } from 'src/modules/prepCourse/studentCourse/enums/stastusApplication';
import { StudentCourse } from 'src/modules/prepCourse/studentCourse/student-course.entity';
import { apelidoPadrao } from 'src/modules/user/nickname';
import { User } from 'src/modules/user/user.entity';
import { UserService } from 'src/modules/user/user.service';
import { EmailService } from 'src/shared/services/email/email.service';
import { DiscordWebhook } from 'src/shared/services/webhooks/discord';
import * as request from 'supertest';
import { DataSource, QueryRunner } from 'typeorm';
import { CreateUserDtoInputFaker } from './faker/create-user.dto.input.faker';
import { createNestAppTest } from './utils/createNestAppTest';

jest.mock('src/shared/services/email/email.service');
jest.mock('src/shared/services/webhooks/discord.ts');

describe('Apelido (tickets/073 05a)', () => {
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
    socialName: undefined as string | undefined,
    ...extra,
  });
  /** Conta antiga: a nova não guarda o nome (05b). */
  const criar = async (extra: object = {}) => {
    const u = await app
      .get(UserService)
      .createUser(dados({ firstName: 'Maria', ...extra }));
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

    it('⚠️ client antigo, sem apelido: usa o nome social ou o primeiro nome', async () => {
      const semSocial = dados({ firstName: 'Maria' });
      const comSocial = dados({ firstName: 'Maria', socialName: 'João' });
      await cadastrar(semSocial).expect(201);
      await cadastrar(comSocial).expect(201);
      expect(await apelido(semSocial.email)).toBe('Maria');
      expect(await apelido(comSocial.email)).toBe('João');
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
      ['sem apelido e sem nome', { nickname: undefined }],
      ['sem aceitar os termos', { lgpd: false }],
      ['sem dizer a idade', { isAtLeast14: undefined }],
      ['caixa dos 14 anos desmarcada', { isAtLeast14: false }],
      [
        'caixa desmarcada, mesmo com nascimento de adulto',
        { isAtLeast14: false, birthday: '2000-01-01' },
      ],
      [
        'client antigo com menos de 14',
        { isAtLeast14: undefined, birthday: new Date().toISOString() },
      ],
    ])('%s → 400, sem criar a conta', async (_, extra) => {
      const dto = minimo(extra);
      await cadastrar(dto).expect(400);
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

  it('o token e o /user/me levam o apelido', async () => {
    const u = await criar({ nickname: 'Mari' });
    const { access_token } = await app.get(UserService).emitirSessao(u);
    const { user } = app.get(JwtService).decode(access_token) as any;
    expect(user).toMatchObject({ nickname: 'Mari', firstName: 'Maria' });

    const { body } = await request(app.getHttpServer())
      .get('/user/me')
      .set({ Authorization: `Bearer ${access_token}` })
      .expect(200);
    expect(body.nickname).toBe('Mari');
  }, 30000);

  describe('PUT /user', () => {
    it('troca só o apelido; vazio ou longo → 400', async () => {
      const u = await criar();
      expect((await put(u.id, { nickname: ' Mari ' })).status).toBe(200);
      expect(await ler(u.id)).toMatchObject({
        nickname: 'Mari',
        firstName: 'Maria',
      });
      expect((await put(u.id, { nickname: ' ' })).status).toBe(400);
      expect((await put(u.id, { nickname: 'a'.repeat(31) })).status).toBe(400);
    }, 30000);

    it('⚠️ client antigo troca o nome: o apelido que veio do nome acompanha', async () => {
      const u = await criar();
      await put(u.id, { firstName: 'Bia', useSocialName: false });
      expect((await ler(u.id)).nickname).toBe('Bia');
      await put(u.id, { socialName: 'Leo', useSocialName: true });
      expect((await ler(u.id)).nickname).toBe('Leo');
    }, 30000);

    it('o apelido escolhido não muda com o nome', async () => {
      const u = await criar({ nickname: 'Mari' });
      await put(u.id, { firstName: 'Bia', useSocialName: false });
      expect((await ler(u.id)).nickname).toBe('Mari');
    }, 30000);

    it('com matrícula ativa: só o apelido passa', async () => {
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
      expect((await put(u.id, { nickname: 'Mari' })).status).toBe(200);
      const misto = await put(u.id, { nickname: 'Outra', firstName: 'Bia' });
      expect(misto.status).toBe(403);
      expect(await ler(u.id)).toMatchObject({
        nickname: 'Mari',
        firstName: 'Maria',
      });
    }, 30000);
  });

  it('valor inicial da migration: mesma regra da api, sem trocar o já escolhido', async () => {
    const casos = [
      { firstName: 'Maria' },
      { firstName: '  Ana  ' },
      { firstName: 'Maria', socialName: 'João', useSocialName: true },
      { firstName: 'Maria', socialName: 'João', useSocialName: false },
      { firstName: 'Maria', socialName: '  ', useSocialName: true },
      { firstName: 'Maria', socialName: null, useSocialName: true },
      { firstName: 'É'.repeat(40) },
      { firstName: `${'a'.repeat(29)} bc` },
    ];
    const ids: string[] = [];
    for (const caso of casos) {
      const { id } = await criar();
      await ds
        .getRepository(User)
        .update(id, { useSocialName: false, ...caso, nickname: null });
      ids.push(id);
    }
    const escolhido = await criar({ nickname: 'Mari' });

    const sqls: string[] = [];
    await new UserNickname1798393905686().up({
      query: async (sql: string) => sqls.push(sql),
    } as unknown as QueryRunner);
    const preencher = sqls.find((s) => s.startsWith('UPDATE'));
    await ds.query(preencher);
    await ds.query(preencher); // idempotente

    for (const [i, id] of ids.entries()) {
      const u = await ler(id);
      expect([i, u.nickname]).toEqual([i, apelidoPadrao(u)]);
      expect(u.nickname).toBeTruthy();
    }
    expect((await ler(ids[2])).nickname).toBe('João');
    expect((await ler(escolhido.id)).nickname).toBe('Mari');
  }, 60000);
});
