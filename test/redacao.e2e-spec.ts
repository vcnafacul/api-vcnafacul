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
const CAMPOS_DO_AUTOR = ['email', 'firstName', 'id', 'lastName'];
const CAMPOS_DO_REVISOR = [...CAMPOS_DO_AUTOR, 'name'];

const notas = Object.fromEntries(
  [1, 2, 3, 4, 5].flatMap((n) => [
    [`comp${n}Score`, 100],
    [`comp${n}Feedback`, 'ok'],
    [`comp${n}Suggestion`, 'ok'],
  ]),
);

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
  ): Promise<StudentCourse> =>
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

  const bearer = async (u: User) => ({
    Authorization: `Bearer ${await app
      .get(JwtService)
      .signAsync({ user: { id: u.id }, roles: [] })}`,
  });
  const get = async (u: User, rota: string) =>
    request(app.getHttpServer())
      .get(rota)
      .set(await bearer(u));
  const escrever = async (u: User, themeId: string) =>
    request(app.getHttpServer())
      .post('/essay')
      .set(await bearer(u))
      .send({ themeId, title: 'Título', text: 'texto' });
  const enviar = async (u: User, id: string) =>
    request(app.getHttpServer())
      .post(`/essay/${id}/submit`)
      .set(await bearer(u))
      .send({ title: 'Título', text: 'texto' });
  const corrigir = async (u: User, id: string) =>
    request(app.getHttpServer())
      .post(`/essay/${id}/review`)
      .set(await bearer(u))
      .send({ ...notas, totalScore: 500, generalComment: 'ok' });
  const ids = (r: request.Response) => r.body.data.map((e: Essay) => e.id);

  it('do autor e do revisor saem só id, nome e e-mail, em todas as rotas', async () => {
    const { id, revisor } = await cursinho();
    const aluno = await usuario();
    const { id: studentCourseId } = await matricula(aluno, id);
    const geral = await usuario({ revisarTodasRedacoes: true });
    const essay = await ds.getRepository(Essay).save({
      studentCourseId,
      themeId: (await tema(revisor)).id,
      title: 'Título',
      text: 'texto',
      inputType: EssayInputType.TYPED,
      status: EssayStatus.REVIEWED,
      submittedAt: new Date(),
    });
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
    // as listas levam só quem revisou, para não oferecer "Revisar" de novo
    const doRevisor = { id: revisor.id, email: revisor.email };
    [respostas.doCursinho, respostas.porCursinho, respostas.todas].forEach(
      (r) =>
        expect(
          r.body.data.find((e: Essay) => e.id === essay.id).reviews[0].reviewer,
        ).toEqual(doRevisor),
    );
    const [{ nome }] = await ds.query(
      `SELECT CONCAT(first_name, ' ', last_name) AS nome
       FROM collaborators WHERE user_id = ?`,
      [revisor.id],
    );
    revisores.forEach((r) => {
      expect(Object.keys(r).sort()).toEqual(CAMPOS_DO_REVISOR);
      // o nome de colaborador, também nos campos do client antigo (073/07a)
      expect([r.name, r.firstName, r.lastName]).toEqual([nome, nome, '']);
      // a tela acha a correção do revisor logado pelo e-mail
      expect(r.email).toBe(revisor.email);
    });

    const autores = [
      respostas.doCursinho,
      respostas.porCursinho,
      respostas.todas,
    ].map((r) => r.body.data.find((e: Essay) => e.id === essay.id).user);
    autores.forEach((a) => {
      expect(Object.keys(a).sort()).toEqual(CAMPOS_DO_AUTOR);
      expect(a).toMatchObject({
        id: aluno.id,
        firstName: 'Ana',
        lastName: 'da Matrícula',
        email: aluno.email,
      });
    });
  }, 30000);

  it('correção de alguém do projeto: o apelido (073/07a)', async () => {
    const { id, revisor } = await cursinho();
    const aluno = await usuario();
    const { id: studentCourseId } = await matricula(aluno, id);
    const doProjeto = await usuario();
    await ds.query('UPDATE users SET nickname = ? WHERE id = ?', [
      'Apelido',
      doProjeto.id,
    ]);
    const essay = await ds.getRepository(Essay).save({
      studentCourseId,
      themeId: (await tema(revisor)).id,
      title: 'Título',
      text: 'texto',
      inputType: EssayInputType.TYPED,
      status: EssayStatus.REVIEWED,
      submittedAt: new Date(),
    });
    await ds.getRepository(EssayReview).save({
      ...notas,
      essayId: essay.id,
      reviewType: ReviewType.HUMAN,
      reviewerId: doProjeto.id,
      totalScore: 500,
      generalComment: 'ok',
    } as any);

    const { body } = await get(aluno, `/essay/${essay.id}`);
    expect(body.reviews[0].reviewer.name).toBe('Apelido');
  }, 30000);

  describe('a redação é do estudante (tickets/073 11)', () => {
    it('inscrito em dois cursinhos: só o da matrícula vê a redação, uma vez', async () => {
      const a = await cursinho();
      const b = await cursinho();
      const aluno = await usuario();
      await matricula(aluno, a.id, StatusApplication.UnderReview);
      const ativa = await matricula(aluno, b.id);

      const criada = await escrever(aluno, (await tema(b.revisor)).id);
      expect(criada.status).toBe(201);
      expect(criada.body.studentCourseId).toBe(ativa.id);
      const essayId = criada.body.id;
      expect((await enviar(aluno, essayId)).status).toBe(201);

      const doB = await get(b.revisor, '/essay/my-cursinho');
      expect(ids(doB)).toEqual([essayId]);
      expect(doB.body.total).toBe(1);
      expect((await get(b.revisor, `/essay/${essayId}`)).status).toBe(200);

      expect(ids(await get(a.revisor, '/essay/my-cursinho'))).toEqual([]);
      expect((await get(a.revisor, `/essay/${essayId}`)).status).toBe(403);
    }, 30000);

    it('trocou de cursinho: refaz o tema, vê as duas, e cada cursinho fica com a sua', async () => {
      const a = await cursinho();
      const b = await cursinho();
      const aluno = await usuario();
      const { id: themeId } = await tema(a.revisor);
      const antiga = await matricula(aluno, a.id);
      const primeira = (await escrever(aluno, themeId)).body.id;
      await enviar(aluno, primeira);
      expect((await escrever(aluno, themeId)).status).toBe(409);
      const temas = async () =>
        (await get(aluno, '/essay/theme/available')).body.map(
          (t: EssayTheme) => t.id,
        );
      expect(await temas()).not.toContain(themeId);

      await ds
        .getRepository(StudentCourse)
        .update(antiga.id, { applicationStatus: StatusApplication.Rejected });
      expect((await escrever(aluno, themeId)).status).toBe(403);
      await matricula(aluno, b.id);

      expect(await temas()).toContain(themeId);
      const segunda = (await escrever(aluno, themeId)).body.id;
      expect((await enviar(aluno, segunda)).status).toBe(201);

      const minhas = await get(aluno, '/essay/my');
      expect(ids(minhas).sort()).toEqual([primeira, segunda].sort());
      expect(minhas.body.total).toBe(2);
      expect(ids(await get(a.revisor, '/essay/my-cursinho'))).toEqual([
        primeira,
      ]);
      expect(ids(await get(b.revisor, '/essay/my-cursinho'))).toEqual([
        segunda,
      ]);
    }, 30000);

    it('outro aluno não abre nem envia; a busca é por nome do estudante ou e-mail', async () => {
      const { id, revisor } = await cursinho();
      const aluno = await usuario();
      await matricula(aluno, id);
      const intruso = await usuario();
      await matricula(intruso, id);
      const essayId = (await escrever(aluno, (await tema(revisor)).id)).body.id;

      expect((await get(intruso, `/essay/${essayId}`)).status).toBe(403);
      expect((await enviar(intruso, essayId)).status).toBe(404);

      const buscar = async (texto: string) =>
        ids(
          await get(
            revisor,
            `/essay/my-cursinho?search=${encodeURIComponent(texto)}`,
          ),
        );
      expect(await buscar('Ana da Matr')).toEqual([essayId]);
      expect(await buscar(aluno.email)).toEqual([essayId]);
      expect(await buscar('nome-que-não-existe')).toEqual([]);
    }, 30000);

    it('rascunho da matrícula antiga vai para a ativa no envio', async () => {
      const a = await cursinho();
      const b = await cursinho();
      const aluno = await usuario();
      const antiga = await matricula(aluno, a.id);
      const essayId = (await escrever(aluno, (await tema(a.revisor)).id)).body
        .id;
      await ds
        .getRepository(StudentCourse)
        .update(antiga.id, { applicationStatus: StatusApplication.Rejected });
      const ativa = await matricula(aluno, b.id);

      expect((await enviar(aluno, essayId)).status).toBe(201);
      const salva = await ds.getRepository(Essay).findOneBy({ id: essayId });
      expect(salva.studentCourseId).toBe(ativa.id);
      expect(salva.status).toBe(EssayStatus.SUBMITTED);
      expect(ids(await get(a.revisor, '/essay/my-cursinho'))).toEqual([]);
      expect(ids(await get(b.revisor, '/essay/my-cursinho'))).toEqual([
        essayId,
      ]);
    }, 30000);

    it('imagem, edição e correção: só o dono e o revisor do cursinho', async () => {
      const a = await cursinho();
      const b = await cursinho();
      const aluno = await usuario();
      const { id: studentCourseId } = await matricula(aluno, a.id);
      const intruso = await usuario();
      await matricula(intruso, a.id);
      jest
        .spyOn(app.get('BlobService', { strict: false }), 'getFile')
        .mockResolvedValue({ buffer: 'aW1n', contentType: 'image/png' });
      const { id } = await ds.getRepository(Essay).save({
        studentCourseId,
        themeId: (await tema(a.revisor)).id,
        inputType: EssayInputType.UPLOADED,
        imageKey: 'chave',
        mimeType: 'image/png',
        status: EssayStatus.SUBMITTED,
        submittedAt: new Date(),
      });

      const imagem = async (u: User) =>
        (await get(u, `/essay/${id}/image`)).status;
      expect(await imagem(aluno)).toBe(200);
      expect(await imagem(a.revisor)).toBe(200);
      expect(await imagem(intruso)).toBe(403);
      expect(await imagem(b.revisor)).toBe(403);

      const editar = await request(app.getHttpServer())
        .patch(`/essay/${id}`)
        .set(await bearer(intruso))
        .send({ themeId: randomUUID(), title: 'x', text: 'y' });
      expect(editar.status).toBe(404);
      expect((await get(b.revisor, `/essay/${id}/reviews`)).status).toBe(403);
      expect((await corrigir(b.revisor, id)).status).toBe(403);
    }, 30000);

    it('corrigida: o e-mail vai para a conta, com o nome social da matrícula', async () => {
      const { id, revisor } = await cursinho();
      const aluno = await usuario();
      const m = await matricula(aluno, id);
      await ds.getRepository(StudentCourse).update(m.id, {
        socialName: 'Bia',
        useSocialName: true,
        email: 'antigo@teste.com',
      });
      const essayId = (await escrever(aluno, (await tema(revisor)).id)).body.id;
      await enviar(aluno, essayId);

      const enviados = jest.spyOn(
        app.get(EmailService, { strict: false }),
        'sendEssayReviewEmail',
      );
      enviados.mockClear();
      enviados.mockResolvedValue(undefined);
      expect((await corrigir(revisor, essayId)).status).toBe(201);
      expect(JSON.stringify(enviados.mock.calls)).toContain(aluno.email);
      expect(JSON.stringify(enviados.mock.calls)).toContain('Bia');
      // quem corrigiu: o nome de colaborador, e não o apelido (073/07a)
      expect(enviados.mock.calls[0][1].reviewerName).toBe(
        `${revisor.nickname} Silva`,
      );

      const lista = await get(revisor, '/essay/my-cursinho');
      expect(lista.body.data[0].user).toMatchObject({
        firstName: 'Bia',
        email: aluno.email,
      });
    }, 30000);
  });
});
