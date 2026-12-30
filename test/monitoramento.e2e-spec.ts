import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import { randomInt, randomUUID } from 'crypto';
import { AppModule } from 'src/app.module';
import { DiscordWebhook } from 'src/shared/services/webhooks/discord';
import { HttpServiceAxiosFactory } from 'src/shared/services/axios/http-service-axios.factory';
import * as request from 'supertest';
import { DataSource } from 'typeorm';
import { inserirColaborador } from './utils/colaborador';
import { createNestAppTest } from './utils/createNestAppTest';

jest.mock('src/shared/services/webhooks/discord.ts');
jest.mock('src/shared/services/email/email.service');

/**
 * Monitoramento por cursinho (tickets/044). Banco de verdade: o recorte é SQL,
 * e um filtro esquecido conta a plataforma inteira. Cada teste usa um cursinho
 * novo, porque os números ficam em cache por cursinho.
 */
describe('Monitoramento por cursinho (e2e)', () => {
  let app: INestApplication;
  let db: DataSource;
  let jwt: JwtService;
  // ms-simulado de mentira (card 05): só as rotas do monitoramento respondem
  const msGet = jest.fn();

  const ids = {
    users: [] as string[],
    roles: [] as string[],
    geos: [] as string[],
    cursinhos: [] as string[],
    inscricoes: [] as string[],
    alunos: [] as string[],
    colaboradores: [] as string[],
  };

  beforeAll(async () => {
    const mod: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(DiscordWebhook)
      .useValue({ sendMessage: jest.fn() })
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .overrideProvider(HttpServiceAxiosFactory)
      .useValue({
        create: () => ({
          get: msGet,
          post: jest.fn(),
          put: jest.fn(),
          patch: jest.fn(),
          delete: jest.fn(),
        }),
      })
      .compile();
    app = createNestAppTest(mod);
    await app.init();
    db = mod.get(DataSource);
    jwt = mod.get(JwtService);
  });

  afterAll(async () => {
    const apaga = async (tabela: string, lista: string[]) => {
      if (lista.length)
        await db.query(`DELETE FROM ${tabela} WHERE id IN (?)`, [lista]);
    };
    await apaga('collaborators', ids.colaboradores);
    await apaga('student_course', ids.alunos);
    await apaga('inscription_course', ids.inscricoes);
    // users → roles (FK roleId) → cursinho (FK roles.partnerPrepCourseId)
    await apaga('users', ids.users);
    await apaga('roles', ids.roles);
    await apaga('partner_prep_course', ids.cursinhos);
    await apaga('geolocations', ids.geos);
    if (app) await app.close();
  });

  // ---- massa mínima, por SQL ----

  const usuario = async (
    permissoes: string[] = [],
    extra: { lastAccess?: string } = {},
  ) => {
    const id = randomUUID();
    let roleId: string | null = null;
    if (permissoes.length) {
      roleId = randomUUID();
      await db.query(
        `INSERT INTO roles (id, name${permissoes.map((p) => `, ${p}`).join('')})
         VALUES (?, ?${permissoes.map(() => ', 1').join('')})`,
        [roleId, `mon-${roleId.slice(0, 8)}`],
      );
      ids.roles.push(roleId);
    }
    await db.query(
      `INSERT INTO users (id, email, nickname, firstName, lastName, gender, birthday, phone, state, city, lgpd, lastAccess)
       VALUES (?, ?, 'Ana', 'Ana', 'Teste', 0, '2000-01-01', '11', 'SP', 'SP', 1, ?)`,
      [id, `${id}@teste.com`, extra.lastAccess ?? null],
    );
    // tickets/066: o perfil mora na users_roles
    if (roleId)
      await db.query(
        'INSERT INTO users_roles (user_id, role_id) VALUES (?, ?)',
        [id, roleId],
      );
    ids.users.push(id);
    return id;
  };

  const cursinho = async (nome = 'Cursinho') => {
    const geo = randomUUID();
    await db.query(
      `INSERT INTO geolocations (id, latitude, longitude, name, cep, state, city, neighborhood, street,
         user_fullname, user_phone, user_connection, user_email)
       VALUES (?, 0, 0, ?, '0', 'SP', 'SP', 'b', 'r', 'u', '1', 'c', 'e@e')`,
      [geo, nome],
    );
    ids.geos.push(geo);
    const id = randomUUID();
    await db.query(
      `INSERT INTO partner_prep_course (id, geo_id) VALUES (?, ?)`,
      [id, geo],
    );
    ids.cursinhos.push(id);
    return id;
  };

  const processo = async (
    cursinhoId: string,
    {
      isTest = false,
      inicio = '2026-01-10',
      fim = '2026-02-10',
      nome = 'P',
      excluido = false,
    } = {},
  ) => {
    const id = randomUUID();
    await db.query(
      `INSERT INTO inscription_course (id, name, start_date, end_date, expected_opening, partner_prep_course_id, is_test, deleted_at)
       VALUES (?, ?, ?, ?, 10, ?, ?, ?)`,
      [
        id,
        nome,
        inicio,
        fim,
        cursinhoId,
        isTest ? 1 : 0,
        excluido ? new Date() : null,
      ],
    );
    ids.inscricoes.push(id);
    return id;
  };

  const inscricao = async (
    cursinhoId: string,
    processoId: string,
    {
      userId,
      matricula = false,
      excluida = false,
      criadaEm,
    }: {
      userId?: string;
      matricula?: boolean;
      excluida?: boolean;
      criadaEm?: string;
    } = {},
  ) => {
    const id = randomUUID();
    const uid = userId ?? (await usuario());
    await db.query(
      `INSERT INTO student_course (id, first_name, last_name, birthday, cpf, email, user_id, partner_prep_course_id, inscriptionCourseId,
         applicationStatus, cod_enrolled, deleted_at, created_at)
       VALUES (?, 'Aluno', 'Teste', '2000-01-01', '000', 'a@a', ?, ?, ?, 'Em Análise', ?, ?, ?)`,
      [
        id,
        uid,
        cursinhoId,
        processoId,
        matricula ? String(randomInt(3e7, 1e8)) : null,
        excluida ? new Date() : null,
        criadaEm ?? new Date(),
      ],
    );
    ids.alunos.push(id);
    return uid;
  };

  const colaborador = async (
    cursinhoId: string,
    userId: string,
    desligado = false,
  ) => {
    ids.colaboradores.push(
      await inserirColaborador(db, {
        userId,
        cursinhoId,
        excluidoEm: desligado ? new Date() : null,
      }),
    );
  };

  const bearer = async (userId: string) =>
    `Bearer ${await jwt.signAsync({ user: { id: userId } })}`;

  let admin: string;
  let adminComEstudantes: string;
  beforeAll(async () => {
    admin = await bearer(await usuario(['criar_questao']));
    adminComEstudantes = await bearer(
      await usuario(['criar_questao', 'visualizar_estudantes']),
    );
  });

  const get = (rota: string, auth?: string) => {
    const r = request(app.getHttpServer()).get(rota);
    return auth ? r.set('Authorization', auth) : r;
  };

  describe('resumo (card 01)', () => {
    it('sem token 401; sem permissão 403; cursinho inexistente 404; id inválido 400', async () => {
      const A = await cursinho();
      await get(`/monitoramento/resumo?cursinhoId=${A}`).expect(401);
      const semPermissao = await bearer(await usuario());
      await get(`/monitoramento/resumo?cursinhoId=${A}`, semPermissao).expect(
        403,
      );
      await get(
        `/monitoramento/resumo?cursinhoId=${randomUUID()}`,
        admin,
      ).expect(404);
      await get(`/monitoramento/resumo?cursinhoId=abc`, admin).expect(400);
    });

    it('conta só o cursinho, sem teste e sem excluídos', async () => {
      const A = await cursinho();
      const B = await cursinho();
      const p1 = await processo(A);
      const teste = await processo(A, { isTest: true });
      await processo(A, { excluido: true });
      const pB = await processo(B);
      await inscricao(A, p1, { matricula: true });
      await inscricao(A, p1);
      await inscricao(A, p1, { excluida: true, matricula: true });
      await inscricao(A, teste, { matricula: true });
      await inscricao(B, pB, { matricula: true });

      const res = await get(
        `/monitoramento/resumo?cursinhoId=${A}`,
        admin,
      ).expect(200);
      expect(res.body).toEqual({
        processosNaoTeste: 1,
        processosTotal: 2,
        inscricoesNaoTeste: 2,
        matriculasNaoTeste: 1,
      });
    });
  });

  describe('estudantes (card 01)', () => {
    it('exige visualizarEstudantes', async () => {
      const A = await cursinho();
      await get(`/monitoramento/estudantes?cursinhoId=${A}`, admin).expect(403);
      const res = await get(
        `/monitoramento/estudantes?cursinhoId=${A}`,
        adminComEstudantes,
      ).expect(200);
      expect(res.body).toEqual({ estudantesAtendidos: 0, estudantesAtivos: 0 });
    });
  });

  describe('usuários do cursinho (card 02)', () => {
    it('último acesso: colaboradores ativos × estudantes não teste, sem duplicar', async () => {
      const A = await cursinho();
      const B = await cursinho();
      const p = await processo(A);
      const teste = await processo(A, { isTest: true });

      // março: 1 colaborador ativo (que também é estudante), 1 desligado, 1 de outro cursinho
      const colabEstudante = await usuario([], {
        lastAccess: '2026-03-05 10:00:00',
      });
      await colaborador(A, colabEstudante);
      await inscricao(A, p, { userId: colabEstudante });
      await colaborador(
        A,
        await usuario([], { lastAccess: '2026-03-06 10:00:00' }),
        true,
      );
      await colaborador(
        B,
        await usuario([], { lastAccess: '2026-03-07 10:00:00' }),
      );
      // inativo no A e ativo no B: o acesso é do B (tickets/077 02)
      const inativoNoA = await usuario([], {
        lastAccess: '2026-03-08 10:00:00',
      });
      ids.colaboradores.push(
        await inserirColaborador(db, {
          userId: inativoNoA,
          cursinhoId: A,
          ativo: false,
        }),
      );
      await colaborador(B, inativoNoA);

      // maio: estudante com duas inscrições no A conta 1; estudante só de teste não conta
      const duasInscricoes = await usuario([], {
        lastAccess: '2026-05-02 10:00:00',
      });
      await inscricao(A, p, { userId: duasInscricoes });
      await inscricao(A, p, { userId: duasInscricoes });
      await inscricao(A, teste, {
        userId: await usuario([], { lastAccess: '2026-05-03 10:00:00' }),
      });

      const res = await get(
        `/monitoramento/ultimo-acesso?cursinhoId=${A}&groupBy=month`,
        admin,
      ).expect(200);
      expect(res.body).toEqual([
        { period: '2026-03', colaboradores: 1, estudantes: 1 },
        { period: '2026-04', colaboradores: 0, estudantes: 0 },
        { period: '2026-05', colaboradores: 0, estudantes: 1 },
      ]);
    });

    it('cursinho sem acesso nenhum → lista vazia', async () => {
      const A = await cursinho();
      const res = await get(
        `/monitoramento/ultimo-acesso?cursinhoId=${A}`,
        admin,
      ).expect(200);
      expect(res.body).toEqual([]);
    });

    it('por perfil: só os papéis do cursinho', async () => {
      const A = await cursinho();
      const roleA = randomUUID();
      await db.query(
        `INSERT INTO roles (id, name, partnerPrepCourseId) VALUES (?, ?, ?)`,
        [roleA, `Professor ${roleA.slice(0, 8)}`, A],
      );
      ids.roles.push(roleA);
      for (let i = 0; i < 2; i++) {
        const u = await usuario();
        await db.query(`DELETE FROM users_roles WHERE user_id = ?`, [u]);
        await db.query(
          `INSERT INTO users_roles (user_id, role_id) VALUES (?, ?)`,
          [u, roleA],
        );
      }
      const res = await get(
        `/monitoramento/usuarios-por-perfil?cursinhoId=${A}`,
        admin,
      ).expect(200);
      expect(res.body).toEqual([
        { name: `Professor ${roleA.slice(0, 8)}`, total: '2' },
      ]);
    });
  });

  describe('processos (card 03)', () => {
    it('inscrições por período: só o cursinho', async () => {
      const A = await cursinho();
      const B = await cursinho();
      const pA = await processo(A);
      const pB = await processo(B);
      await inscricao(A, pA, { criadaEm: '2026-03-10 10:00:00' });
      await inscricao(A, pA, { criadaEm: '2026-03-11 10:00:00' });
      await inscricao(B, pB, { criadaEm: '2026-03-12 10:00:00' });
      const res = await get(
        `/monitoramento/inscricoes-por-periodo?cursinhoId=${A}&groupBy=month`,
        admin,
      ).expect(200);
      const marco = res.body.find(
        (r: { period: string }) => r.period === '2026-03',
      );
      expect(marco.totalInscriptions).toBe(2);
    });

    it('últimos processos do cursinho: sem teste nem excluído, com inscrições e matrículas', async () => {
      const A = await cursinho('Cursinho Monitorado');
      const antigo = await processo(A, {
        nome: 'Antigo',
        inicio: '2025-01-10',
        fim: '2025-02-10',
      });
      const recente = await processo(A, {
        nome: 'Recente',
        inicio: '2026-01-10',
        fim: '2026-02-10',
      });
      await processo(A, {
        nome: 'Teste',
        isTest: true,
        inicio: '2026-06-01',
        fim: '2026-06-30',
      });
      await processo(A, {
        nome: 'Excluído',
        excluido: true,
        inicio: '2026-07-01',
        fim: '2026-07-30',
      });
      await inscricao(A, recente, { matricula: true });
      await inscricao(A, recente);
      await inscricao(A, recente, { excluida: true, matricula: true });

      const res = await get(
        `/monitoramento/ultimos-processos?cursinhoId=${A}`,
        admin,
      ).expect(200);
      expect(res.body.map((p: { nome: string }) => p.nome)).toEqual([
        'Recente',
        'Antigo',
      ]);
      expect(res.body[0]).toMatchObject({
        id: recente,
        cursinho: { id: A, nome: 'Cursinho Monitorado' },
        situacao: 'encerrado',
        inscricoes: 2,
        matriculas: 1,
      });
      expect(res.body[1]).toMatchObject({
        id: antigo,
        inscricoes: 0,
        matriculas: 0,
      });
    });

    it('global: processos de vários cursinhos, com o nome; limite validado', async () => {
      const A = await cursinho('Global A');
      const B = await cursinho('Global B');
      await processo(A, {
        nome: 'Futuro A',
        inicio: '2099-01-01',
        fim: '2099-02-01',
      });
      await processo(B, {
        nome: 'Futuro B',
        inicio: '2098-01-01',
        fim: '2098-02-01',
      });
      const res = await get(
        `/monitoramento/ultimos-processos?limite=2`,
        admin,
      ).expect(200);
      expect(res.body).toHaveLength(2);
      expect(res.body[0]).toMatchObject({
        nome: 'Futuro A',
        cursinho: { nome: 'Global A' },
        situacao: 'futuro',
      });
      expect(res.body[1].cursinho.nome).toBe('Global B');
      await get(`/monitoramento/ultimos-processos?limite=0`, admin).expect(400);
      await get(`/monitoramento/ultimos-processos?limite=51`, admin).expect(
        400,
      );
      await get(`/monitoramento/ultimos-processos`).expect(401);
    });
  });

  describe('simulados (card 05)', () => {
    it('repassa ao ms; cursinho inexistente 404 sem chamar o ms; ms fora → 502', async () => {
      const A = await cursinho();
      msGet.mockResolvedValueOnce({ historicTotal: 7, historicCompleted: 5 });
      const res = await get(
        `/monitoramento/simulados/resumo?cursinhoId=${A}`,
        admin,
      ).expect(200);
      expect(res.body).toEqual({ historicTotal: 7, historicCompleted: 5 });
      expect(msGet).toHaveBeenLastCalledWith(
        `v1/monitoramento/historico/resumo?cursinhoId=${A}`,
      );

      msGet.mockClear();
      await get(
        `/monitoramento/simulados/resumo?cursinhoId=${randomUUID()}`,
        admin,
      ).expect(404);
      expect(msGet).not.toHaveBeenCalled();

      const B = await cursinho();
      msGet.mockRejectedValueOnce(new Error('ECONNREFUSED'));
      await get(
        `/monitoramento/simulados/por-periodo?cursinhoId=${B}&groupBy=month`,
        admin,
      ).expect(502);
      // o erro não ficou no cache: a próxima chamada vai ao ms de novo
      msGet.mockResolvedValueOnce([]);
      await get(
        `/monitoramento/simulados/por-periodo?cursinhoId=${B}&groupBy=month`,
        admin,
      ).expect(200);

      await get(`/monitoramento/simulados/por-tipo?cursinhoId=${B}`).expect(
        401,
      );
    });
  });
});
