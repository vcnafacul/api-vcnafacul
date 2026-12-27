import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import { randomUUID } from 'crypto';
import { AppModule } from 'src/app.module';
import { DiscordWebhook } from 'src/shared/services/webhooks/discord';
import * as request from 'supertest';
import { DataSource } from 'typeorm';
import { inserirColaborador } from './utils/colaborador';
import { createNestAppTest } from './utils/createNestAppTest';

jest.mock('src/shared/services/webhooks/discord.ts');
jest.mock('src/shared/services/email/email.service');
jest.mock('src/shared/services/blob/blob-service.ts');

/**
 * tickets/081 — as rotas que gravam no MySQL recusam corpo fora do formato.
 */
describe('Corpo validado nas rotas que gravam (e2e)', () => {
  let app: INestApplication;
  let db: DataSource;
  let auth: string;
  let processo: string;
  let aluno: string;
  let role: string;

  beforeAll(async () => {
    const mod: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(DiscordWebhook)
      .useValue({ sendMessage: jest.fn() })
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = createNestAppTest(mod);
    await app.init();
    db = mod.get(DataSource);

    await cursinhoComAluno(); // o outro cursinho
    const meu = await cursinhoComAluno();
    ({ processo, aluno } = meu);
    role = randomUUID();
    await db.query(
      `INSERT INTO roles (id, name, gerenciar_processo_seletivo,
         gerenciar_estudantes, gerenciar_temas, gerenciar_turmas)
       VALUES (?, ?, 1, 1, 1, 1)`,
      [role, `corpo-${role}`],
    );
    const gestor = await usuario();
    await db.query('INSERT INTO users_roles (user_id, role_id) VALUES (?, ?)', [
      gestor,
      role,
    ]);
    await inserirColaborador(db, { userId: gestor, cursinhoId: meu.id });
    auth = `Bearer ${await mod.get(JwtService).signAsync({ user: { id: gestor } })}`;
  }, 60000);

  afterAll(async () => {
    if (app) await app.close();
  }, 30000);

  async function usuario() {
    const id = randomUUID();
    await db.query(
      `INSERT INTO users (id, email, firstName, lastName, gender, birthday,
         phone, state, city, lgpd)
       VALUES (?, ?, 'Ana', 'Teste', 0, '2000-01-01', '11', 'SP', 'SP', 1)`,
      [id, `${id}@teste.com`],
    );
    return id;
  }

  async function cursinhoComAluno() {
    const [geo, id, processo, aluno] = Array.from({ length: 4 }, randomUUID);
    await db.query(
      `INSERT INTO geolocations (id, latitude, longitude, name, cep, state,
         city, neighborhood, street, user_fullname, user_phone,
         user_connection, user_email)
       VALUES (?, 0, 0, 'C', '0', 'SP', 'SP', 'b', 'r', 'u', '1', 'c', 'e@e')`,
      [geo],
    );
    await db.query(
      'INSERT INTO partner_prep_course (id, geo_id) VALUES (?, ?)',
      [id, geo],
    );
    await db.query(
      `INSERT INTO inscription_course (id, name, start_date, end_date,
         expected_opening, partner_prep_course_id)
       VALUES (?, 'P', '2026-01-10', '2026-02-10', 10, ?)`,
      [processo, id],
    );
    await db.query(
      `INSERT INTO student_course (id, first_name, last_name, birthday, cpf,
         email, user_id, partner_prep_course_id, inscriptionCourseId,
         applicationStatus)
       VALUES (?, 'Aluno', 'T', '2000-01-01', '0', 'a@a', ?, ?, ?, 'Em Análise')`,
      [aluno, await usuario(), id, processo],
    );
    return { id, processo, aluno };
  }

  const patch = (rota: string, corpo: object) =>
    request(app.getHttpServer())
      .patch(rota)
      .set({ Authorization: auth })
      .send(corpo);

  /** Tudo o que estas rotas gravam. */
  const estado = async () => [
    await db.query('SELECT * FROM student_course ORDER BY id'),
    await db.query('SELECT * FROM inscription_course ORDER BY id'),
    await db.query('SELECT COUNT(*) AS n FROM log_student'),
    await db.query('SELECT ai_enabled FROM essay_settings'),
  ];

  const objeto = { x: 1 };
  const casos: [string, () => object, string[]][] = [
    [
      '/student-course/update-is-free',
      () => ({ idStudentCourse: aluno, isFree: false }),
      ['idStudentCourse', 'isFree'],
    ],
    [
      '/student-course/update-select-enrolled',
      () => ({ idStudentCourse: aluno, enrolled: true }),
      ['idStudentCourse', 'enrolled'],
    ],
    [
      '/student-course/reset-student',
      () => ({ studentId: aluno }),
      ['studentId'],
    ],
    [
      '/student-course/reject-student',
      () => ({ studentId: aluno, reason: 'x' }),
      ['studentId', 'reason'],
    ],
    [
      '/student-course/enrollment-cancelled',
      () => ({ studentId: aluno, reason: 'x' }),
      ['studentId', 'reason'],
    ],
    [
      '/student-course/active-enrolled',
      () => ({ studentId: aluno }),
      ['studentId'],
    ],
    [
      '/student-course/profile-image',
      () => ({ studentId: aluno }),
      ['studentId'],
    ],
    [
      '/student-course/declared-interest',
      () => ({ studentId: aluno }),
      ['studentId', 'areaInterest', 'selectedCourses'],
    ],
    [
      '/student-course/declaration-documents',
      () => ({ studentId: aluno }),
      ['studentId'],
    ],
    [
      '/student-course/declaration-photo',
      () => ({ studentId: aluno }),
      ['studentId'],
    ],
    [
      '/inscription-course/update-waiting-list',
      () => ({ id: processo, studentId: aluno, waitingList: true }),
      ['id', 'studentId', 'waitingList'],
    ],
    [
      '/inscription-course/update-order-waiting-list',
      () => ({ id: processo, studentsId: [aluno] }),
      ['id', 'studentsId'],
    ],
    ['/essay/settings', () => ({ aiEnabled: true }), ['aiEnabled']],
  ];

  it.each(casos)(
    'PATCH %s: corpo fora do formato → 400 e nada muda',
    async (rota, valido, campos) => {
      const antes = await estado();
      const respostas: Record<string, number> = {};
      const opcionais = ['reason', 'areaInterest', 'selectedCourses'];
      for (const campo of campos) {
        const comObjeto = { ...valido(), [campo]: objeto };
        respostas[`${campo}: objeto`] = (await patch(rota, comObjeto)).status;
        if (opcionais.includes(campo)) continue;
        const semCampo = { ...valido(), [campo]: undefined };
        respostas[`${campo}: falta`] = (await patch(rota, semCampo)).status;
      }
      if (campos.includes('studentsId')) {
        const lista = { ...valido(), studentsId: [aluno, objeto] };
        respostas['lista com objeto'] = (await patch(rota, lista)).status;
      }
      expect({
        respostas: Object.entries(respostas).filter(([, s]) => s !== 400),
        mudou: JSON.stringify(await estado()) !== JSON.stringify(antes),
      }).toEqual({ respostas: [], mudou: false });
    },
    30000,
  );

  it('o corpo que a tela envia continua valendo', async () => {
    const enviar = async (rota: string, corpo: object) =>
      expect([rota, (await patch(rota, corpo)).status]).toEqual([rota, 200]);
    const linha = async () =>
      (
        await db.query(
          'SELECT isFree, waitingList, applicationStatus AS status FROM student_course WHERE id = ?',
          [aluno],
        )
      )[0];

    await enviar('/student-course/update-is-free', {
      idStudentCourse: aluno,
      isFree: false,
    });
    expect((await linha()).isFree).toBe(0);
    await enviar('/inscription-course/update-waiting-list', {
      id: processo,
      studentId: aluno,
      waitingList: true,
    });
    expect((await linha()).waitingList).toBe(1);
    await enviar('/inscription-course/update-order-waiting-list', {
      id: processo,
      studentsId: [aluno],
    });
    // o motivo é opcional na tela: vai vazio
    await enviar('/student-course/reject-student', {
      studentId: aluno,
      reason: '',
    });
    expect((await linha()).status).toBe('Indeferido');
    await enviar('/student-course/reset-student', { studentId: aluno });
    expect((await linha()).status).toBe('Em Análise');
  }, 30000);

  it('parâmetro de consulta fora do formato não encontra nada', async () => {
    const achou = await db.query('SELECT 1 FROM student_course WHERE id = ?', [
      objeto,
    ]);
    expect(achou).toEqual([]);
  });

  it('GET /auditLog/ms/:id não existe mais', async () => {
    const { status } = await request(app.getHttpServer()).get(
      '/auditLog/ms/652f1c0000000000000000aa',
    );
    expect(status).toBe(404);
  });

  describe('campos de texto dos cadastros', () => {
    const enviar = (metodo: 'post' | 'put' | 'patch', rota: string, corpo) =>
      request(app.getHttpServer())
        [metodo](rota)
        .set({ Authorization: auth })
        .send(corpo);
    const recusados = async (...args: Parameters<typeof enviar>) => {
      const r = await enviar(...args);
      return [r.status, JSON.stringify(r.body.message)] as const;
    };
    /** Faz 18 daqui a dois dias: ainda é menor. */
    const quaseDezoito = () => {
      const d = new Date();
      d.setFullYear(d.getFullYear() - 18);
      d.setDate(d.getDate() + 2);
      return d.toISOString().slice(0, 10);
    };

    it.each([
      [
        'put',
        '/user',
        ['firstName', 'lastName', 'phone', 'state', 'city', 'about'],
        { useSocialName: false },
      ],
      ['patch', '/class', ['description'], { id: 'x' }],
      ['patch', '/inscription-course', ['description'], { id: 'x' }],
      ['post', '/student-course', ['whatsapp'], {}],
      [
        'post',
        '/geo/report-map-home',
        ['updatedBy', 'address', 'contact', 'other'],
        { entityId: 'x', message: 'x' },
      ],
    ] as const)('%s %s recusa %j fora do formato', async (...caso) => {
      const [metodo, rota, campos, resto] = caso;
      for (const campo of campos) {
        const corpo = { ...resto, [campo]: objeto };
        const [status, mensagem] = await recusados(metodo, rota, corpo);
        expect([campo, status]).toEqual([campo, 400]);
        expect(mensagem).toContain(`${campo} must be`);
      }
    });

    it('confere o responsável de quem ainda não fez 18; de adulto, ignora', async () => {
      const corpo = { legalGuardian: { cpf: '1' }, birthday: quaseDezoito() };
      const menor = await recusados('post', '/student-course', corpo);
      expect(menor[1]).toContain('legalGuardian.fullName');
      expect(menor[1]).toContain('legalGuardian.Invalid CPF');
      const adulto = { ...corpo, birthday: '2000-01-01' };
      const r = await recusados('post', '/student-course', adulto);
      expect(r[1]).not.toContain('legalGuardian');
    });

    it('perfis e listas: valor que não é texto → 400 e nada muda', async () => {
      const perfis = () => db.query('SELECT * FROM users_roles');
      const antes = await perfis();
      const casosDeId: [string, object, string][] = [
        ['/user/updateRole', { userId: 0, roleIds: [] }, 'userId'],
        [
          '/student-course/declaration-survey',
          { areaInterest: [1] },
          'areaInterest',
        ],
      ];
      await db.query('UPDATE roles SET alterar_permissao = 1 WHERE id = ?', [
        role,
      ]);
      for (const [rota, corpo, campo] of casosDeId) {
        const r = await recusados('patch', rota, corpo);
        expect([rota, r[0]]).toEqual([rota, 400]);
        expect(r[1]).toContain(`${campo} must be`);
      }
      expect(await perfis()).toEqual(antes);
    });

    it('o que a tela envia vazio continua valendo', async () => {
      const perfil = { firstName: 'Bia', about: null, useSocialName: false };
      expect((await enviar('put', '/user', perfil)).status).toBe(200);
      const datas = { startDate: '2026-01-10', endDate: '2099-01-10' };
      await db.query(
        'UPDATE inscription_course SET end_date = ? WHERE id = ?',
        [datas.endDate, processo],
      );
      const processoSemTexto = { id: processo, description: '', ...datas };
      expect(
        (await enviar('patch', '/inscription-course', processoSemTexto)).status,
      ).toBe(200);
      const [, mapa] = await recusados('post', '/geo/report-map-home', {
        updatedBy: '',
        message: 'x',
      });
      expect(mapa).not.toContain('updatedBy');
    });
  });
});
