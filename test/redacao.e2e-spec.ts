import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import { randomUUID } from 'crypto';
import { AppModule } from 'src/app.module';
import { Essay } from 'src/modules/essay/entities/essay.entity';
import { EssayReview } from 'src/modules/essay/entities/essay-review.entity';
import { EssayTheme } from 'src/modules/essay/entities/essay-theme.entity';
import { EssayInputType } from 'src/modules/essay/enums/essay-input-type.enum';
import { EssayStatus } from 'src/modules/essay/enums/essay-status.enum';
import { ReviewType } from 'src/modules/essay/enums/review-type.enum';
import { GeoRepository } from 'src/modules/geo/geo.repository';
import { GeoService } from 'src/modules/geo/geo.service';
import { StatusApplication } from 'src/modules/prepCourse/studentCourse/enums/stastusApplication';
import { StudentCourse } from 'src/modules/prepCourse/studentCourse/student-course.entity';
import { Role } from 'src/modules/role/role.entity';
import { User } from 'src/modules/user/user.entity';
import { UserRepository } from 'src/modules/user/user.repository';
import { UserService } from 'src/modules/user/user.service';
import { FormService } from 'src/modules/vcnafacul-form/form/form.service';
import { EmailService } from 'src/shared/services/email/email.service';
import { DiscordWebhook } from 'src/shared/services/webhooks/discord';
import * as request from 'supertest';
import { DataSource } from 'typeorm';
import { CreateGeoDTOInputFaker } from './faker/create-geo.dto.input.faker';
import { CreateUserDtoInputFaker } from './faker/create-user.dto.input.faker';
import { createNestAppTest } from './utils/createNestAppTest';
import { criarCursinhoComRepresentante } from './utils/cursinho';

jest.mock('src/shared/services/email/email.service');
jest.mock('src/shared/services/webhooks/discord.ts');

/** O que a redação mostra do autor e do revisor (tickets/073 00). */
const CAMPOS_DA_PESSOA = ['email', 'firstName', 'id', 'lastName'];

describe('Redação (e2e)', () => {
  let app: INestApplication;
  let ds: DataSource;

  beforeAll(async () => {
    const modulo: TestingModule = await Test.createTestingModule({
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
    app = createNestAppTest(modulo);
    ds = modulo.get(DataSource);
    await app.init();
  });

  afterAll(async () => {
    if (app) await app.close();
  }, 30000);

  async function usuario(flags?: Partial<Role>): Promise<User> {
    const dto = CreateUserDtoInputFaker();
    dto.email = `${randomUUID()}@teste.com`;
    const u = await app.get(UserService).createUser(dto);
    if (flags) {
      const r = await ds
        .getRepository(Role)
        .save({ name: randomUUID(), ...flags });
      await app.get(UserRepository).definirPerfis(u.id, [r.id]);
    }
    return u;
  }

  async function cursinho() {
    const revisor = await usuario({ revisarRedacoes: true });
    const geo = await app
      .get(GeoRepository)
      .create(
        app.get(GeoService)['convertDtoToDomain'](CreateGeoDTOInputFaker()),
      );
    const { id } = await criarCursinhoComRepresentante(app, geo.id, revisor.id);
    return { id, revisor };
  }

  const matricula = (
    aluno: User,
    cursinhoId: string,
    applicationStatus = StatusApplication.Enrolled,
  ) =>
    ds.getRepository(StudentCourse).save({
      userId: aluno.id,
      firstName: 'Ana',
      lastName: 'da Matrícula',
      birthday: new Date('2000-01-01'),
      cpf: '529.982.247-25',
      email: aluno.email,
      partnerPrepCourse: { id: cursinhoId },
      applicationStatus,
    } as any);

  const tema = (criador: User) =>
    ds.getRepository(EssayTheme).save({
      title: 'Tema',
      motivationalText: 'texto',
      weekStart: new Date(),
      weekEnd: new Date(),
      createdBy: criador.id,
    });

  async function get(u: User, rota: string) {
    const token = await app
      .get(JwtService)
      .signAsync({ user: { id: u.id }, roles: [] });
    return request(app.getHttpServer())
      .get(rota)
      .set({ Authorization: `Bearer ${token}` });
  }

  it('do autor e do revisor saem só id, nome e e-mail, em todas as rotas', async () => {
    const { id, revisor } = await cursinho();
    const aluno = await usuario();
    await matricula(aluno, id);
    const geral = await usuario({ revisarTodasRedacoes: true });
    const essay = await ds.getRepository(Essay).save({
      userId: aluno.id,
      themeId: (await tema(revisor)).id,
      title: 'Título',
      text: 'texto',
      inputType: EssayInputType.TYPED,
      status: EssayStatus.REVIEWED,
      submittedAt: new Date(),
    });
    const notas = Object.fromEntries(
      [1, 2, 3, 4, 5].flatMap((n) => [
        [`comp${n}Score`, 100],
        [`comp${n}Feedback`, 'ok'],
        [`comp${n}Suggestion`, 'ok'],
      ]),
    );
    await ds.getRepository(EssayReview).save({
      ...notas,
      essayId: essay.id,
      reviewType: ReviewType.HUMAN,
      reviewerId: revisor.id,
      totalScore: 500,
      generalComment: 'ok',
    } as any);

    const respostas = {
      minhas: await get(aluno, '/essay/my'),
      minha: await get(aluno, `/essay/${essay.id}`),
      doRevisor: await get(revisor, `/essay/${essay.id}`),
      correcoes: await get(revisor, `/essay/${essay.id}/reviews`),
      doCursinho: await get(revisor, '/essay/my-cursinho'),
      porCursinho: await get(revisor, `/essay/prep-course/${id}`),
      todas: await get(geral, '/essay/all?page=1&limit=100'),
    };
    for (const [nome, r] of Object.entries(respostas)) {
      expect([nome, r.status]).toEqual([nome, 200]);
    }

    const revisores = [
      respostas.minhas.body.data[0].reviews[0].reviewer,
      respostas.minha.body.reviews[0].reviewer,
      respostas.doRevisor.body.reviews[0].reviewer,
      respostas.correcoes.body[0].reviewer,
    ];
    revisores.forEach((r) => {
      expect(Object.keys(r).sort()).toEqual(CAMPOS_DA_PESSOA);
      // a tela acha a correção do revisor logado pelo e-mail
      expect(r.email).toBe(revisor.email);
    });

    const autores = [
      respostas.doCursinho,
      respostas.porCursinho,
      respostas.todas,
    ].map((r) => r.body.data.find((e: Essay) => e.id === essay.id).user);
    autores.forEach((a) => {
      expect(Object.keys(a).sort()).toEqual(CAMPOS_DA_PESSOA);
      expect(a.email).toBe(aluno.email);
    });
  }, 30000);
});
