import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import { randomUUID } from 'crypto';
import { AppModule } from 'src/app.module';
import { AvisoDeAberturaTask } from 'src/modules/prepCourse/eventoSimulado/aviso-de-abertura.task';
import { ProvasDoMsService } from 'src/modules/prepCourse/eventoSimulado/provas-do-ms.service';
import { PushService } from 'src/modules/push/push.service';
import { StudentCourseRepository } from 'src/modules/prepCourse/studentCourse/student-course.repository';
import { ProvaNosEventosRepository } from 'src/modules/simulado/prova/cursinho/prova-nos-eventos.repository';
import { DiscordWebhook } from 'src/shared/services/webhooks/discord';
import * as request from 'supertest';
import { DataSource } from 'typeorm';
import { inserirColaborador } from './utils/colaborador';
import { createNestAppTest } from './utils/createNestAppTest';

jest.mock('src/shared/services/webhooks/discord.ts');
jest.mock('src/shared/services/email/email.service');

/**
 * Eventos de simulado (tickets/026). Banco, JWT e permissões de verdade; só o
 * ms é dublê (as provas e o cursinho dono de cada uma).
 */
describe('Eventos de simulado (e2e)', () => {
  let app: INestApplication;
  let db: DataSource;
  let jwt: JwtService;
  /**
   * O simulado (único) de uma prova falsa: 24 caracteres, como um id do Mongo —
   * a inscrição guarda o simulado numa coluna de 24 (tickets/039).
   */
  const simDe = (provaId: string) => provaId.split('').reverse().join('');
  const provasNoMs = new Map<
    string,
    {
      nome: string;
      cursinhoId: string;
      completa?: boolean;
      // tickets/039: sem `simulados`, um só (`simDe(id)`, com o nome da prova).
      simulados?: { simuladoId: string; nome: string }[];
    }
  >();
  // Push "ligado" e sem FCM: guarda para quem e o quê seria enviado.
  const push = {
    garantirHabilitado: jest.fn(),
    sendToUsers: jest.fn().mockResolvedValue({ enviados: 0, falhas: 0 }),
  };
  let aviso: AvisoDeAberturaTask;
  // simuladoId → quem "fez" pelo cartão (o ms é dublê).
  const participantes = new Map<string, string[]>();

  const ids = {
    users: [] as string[],
    roles: [] as string[],
    geos: [] as string[],
    cursinhos: [] as string[],
    colaboradores: [] as string[],
    alunos: [] as string[],
    eventos: [] as string[],
  };

  beforeAll(async () => {
    const mod: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(DiscordWebhook)
      .useValue({ sendMessage: jest.fn() })
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .overrideProvider(PushService)
      .useValue(push)
      .overrideProvider(ProvasDoMsService)
      .useValue({
        buscar: async (id: string) => {
          const p = provasNoMs.get(id);
          // Card 38: completa por padrão; `prova(..., false)` cria incompleta.
          if (!p) return null;
          const simulados = p.simulados ?? [
            { simuladoId: simDe(id), nome: p.nome },
          ];
          return {
            id,
            completa: true,
            ...p,
            simulados,
            simuladoIds: simulados.map((s) => s.simuladoId),
          };
        },
        participantesPorCartao: async (simuladoIds: string[]) =>
          Object.fromEntries(
            simuladoIds.map((s) => [s, participantes.get(s) ?? []]),
          ),
      })
      .compile();
    app = createNestAppTest(mod);
    await app.init();
    db = mod.get(DataSource);
    jwt = mod.get(JwtService);
    aviso = mod.get(AvisoDeAberturaTask);
  });

  afterAll(async () => {
    const apaga = async (tabela: string, lista: string[]) => {
      if (lista.length)
        await db.query(`DELETE FROM ${tabela} WHERE id IN (?)`, [lista]);
    };
    await apaga('simulado_evento', ids.eventos);
    await apaga('student_course', ids.alunos);
    await apaga('collaborators', ids.colaboradores);
    await apaga('partner_prep_course', ids.cursinhos);
    await apaga('geolocations', ids.geos);
    await apaga('users', ids.users);
    await apaga('roles', ids.roles);
    if (app) await app.close();
  });

  // ---- massa mínima, por SQL ----

  const usuario = async (permissoes: string[] = []) => {
    const id = randomUUID();
    let roleId: string | null = null;
    if (permissoes.length) {
      roleId = randomUUID();
      await db.query(
        `INSERT INTO roles (id, name${permissoes.map((p) => `, ${p}`).join('')})
         VALUES (?, ?${permissoes.map(() => ', 1').join('')})`,
        [roleId, `evento-${roleId.slice(0, 8)}`],
      );
      ids.roles.push(roleId);
    }
    await db.query(
      `INSERT INTO users (id, email, firstName, lastName, gender, birthday, phone, state, city, lgpd)
       VALUES (?, ?, 'Ana', 'Teste', 0, '2000-01-01', '11', 'SP', 'SP', 1)`,
      [id, `${id}@teste.com`],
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

  const cursinho = async () => {
    const geo = randomUUID();
    await db.query(
      `INSERT INTO geolocations (id, latitude, longitude, name, cep, state, city, neighborhood, street,
         user_fullname, user_phone, user_connection, user_email)
       VALUES (?, 0, 0, 'Cursinho', '0', 'SP', 'SP', 'b', 'r', 'u', '1', 'c', 'e@e')`,
      [geo],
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

  const colaborador = async (cursinhoId: string, permissoes: string[]) => {
    const u = await usuario(permissoes);
    ids.colaboradores.push(
      await inserirColaborador(db, { userId: u, cursinhoId }),
    );
    return u;
  };

  const prova = (cursinhoId: string, nome: string, completa = true) => {
    const id = randomUUID().replace(/-/g, '').slice(0, 24);
    provasNoMs.set(id, { nome, cursinhoId, completa });
    return id;
  };

  const bearer = async (userId: string) =>
    `Bearer ${await jwt.signAsync({ user: { id: userId } })}`;

  const corpo = (provaIds: string[], over = {}) => ({
    nome: 'Simulado de outubro',
    descricao: 'Sábado, 8h',
    inscricoesDe: new Date(Date.now() - 60_000).toISOString(),
    inscricoesAte: new Date(Date.now() + 86_400_000).toISOString(),
    provaIds,
    ...over,
  });

  describe('gestão pelo cursinho (card 02)', () => {
    let A: string;
    let gestor: string;
    let leitor: string;
    let ingles: string;
    let espanhol: string;

    beforeAll(async () => {
      A = await cursinho();
      gestor = await colaborador(A, ['cadastrar_provas_cursinho']);
      leitor = await colaborador(A, ['visualizar_provas_cursinho']);
      ingles = prova(A, 'Simulado Inglês');
      espanhol = prova(A, 'Simulado Espanhol');
    });

    it('cria, lista (com status) e exclui', async () => {
      const criado = await request(app.getHttpServer())
        .post('/eventos-simulado/cursinho')
        .set('Authorization', await bearer(gestor))
        .send(corpo([ingles, espanhol]))
        .expect(201);
      ids.eventos.push(criado.body.id);
      expect(criado.body).toMatchObject({
        nome: 'Simulado de outubro',
        status: 'aberto',
        provas: [
          { provaId: ingles, nome: 'Simulado Inglês', inscritos: 0 },
          { provaId: espanhol, nome: 'Simulado Espanhol', inscritos: 0 },
        ],
      });

      const lista = await request(app.getHttpServer())
        .get('/eventos-simulado/cursinho')
        .set('Authorization', await bearer(leitor))
        .expect(200);
      expect(lista.body.map((e: { id: string }) => e.id)).toContain(
        criado.body.id,
      );

      await request(app.getHttpServer())
        .delete(`/eventos-simulado/cursinho/${criado.body.id}`)
        .set('Authorization', await bearer(gestor))
        .expect(204);
      const depois = await request(app.getHttpServer())
        .get('/eventos-simulado/cursinho')
        .set('Authorization', await bearer(gestor))
        .expect(200);
      expect(depois.body.map((e: { id: string }) => e.id)).not.toContain(
        criado.body.id,
      );
    });

    it('só ver provas → não cria (403)', async () => {
      await request(app.getHttpServer())
        .post('/eventos-simulado/cursinho')
        .set('Authorization', await bearer(leitor))
        .send(corpo([ingles]))
        .expect(403);
    });

    it('prova de outro cursinho e janela invertida → 400; sem provas → 400', async () => {
      const B = await cursinho();
      const deB = prova(B, 'Prova do B');
      const auth = await bearer(gestor);
      for (const c of [
        corpo([ingles, deB]),
        corpo([ingles], {
          inscricoesAte: new Date(Date.now() - 86_400_000).toISOString(),
        }),
        corpo([]),
      ]) {
        await request(app.getHttpServer())
          .post('/eventos-simulado/cursinho')
          .set('Authorization', auth)
          .send(c)
          .expect(400);
      }
    });

    it('⚠️ gestor do B não enxerga nem mexe no evento do A', async () => {
      const criado = await request(app.getHttpServer())
        .post('/eventos-simulado/cursinho')
        .set('Authorization', await bearer(gestor))
        .send(corpo([ingles]))
        .expect(201);
      ids.eventos.push(criado.body.id);

      const B = await cursinho();
      const gestorB = await colaborador(B, ['cadastrar_provas_cursinho']);
      const authB = await bearer(gestorB);
      const listaB = await request(app.getHttpServer())
        .get('/eventos-simulado/cursinho')
        .set('Authorization', authB)
        .expect(200);
      expect(listaB.body).toEqual([]);
      await request(app.getHttpServer())
        .put(`/eventos-simulado/cursinho/${criado.body.id}`)
        .set('Authorization', authB)
        .send(corpo([ingles]))
        .expect(404); // o evento é do A: para o B, ele não existe
      await request(app.getHttpServer())
        .delete(`/eventos-simulado/cursinho/${criado.body.id}`)
        .set('Authorization', authB)
        .expect(404);
    });

    it('tirar do evento a prova com inscritos → 409', async () => {
      const criado = await request(app.getHttpServer())
        .post('/eventos-simulado/cursinho')
        .set('Authorization', await bearer(gestor))
        .send(corpo([ingles, espanhol]))
        .expect(201);
      ids.eventos.push(criado.body.id);
      const aluno = await usuario();
      await db.query(
        `INSERT INTO simulado_evento_inscricao (id, evento_id, user_id, prova_id) VALUES (?, ?, ?, ?)`,
        [randomUUID(), criado.body.id, aluno, espanhol],
      );

      const r = await request(app.getHttpServer())
        .put(`/eventos-simulado/cursinho/${criado.body.id}`)
        .set('Authorization', await bearer(gestor))
        .send(corpo([ingles]))
        .expect(409);
      expect(r.body.message).toContain('Há alunos inscritos nesta prova');

      await request(app.getHttpServer())
        .put(`/eventos-simulado/cursinho/${criado.body.id}`)
        .set('Authorization', await bearer(gestor))
        .send(corpo([espanhol], { nome: 'Renomeado' }))
        .expect(200);
    });
  });

  describe('ajustes do card 38', () => {
    let A: string;
    let gestor: string;

    beforeAll(async () => {
      A = await cursinho();
      gestor = await colaborador(A, ['cadastrar_provas_cursinho']);
    });

    it('11 provas → 400 em português', async () => {
      const onze = Array.from({ length: 11 }, (_, i) => prova(A, `P${i}`));
      const r = await request(app.getHttpServer())
        .post('/eventos-simulado/cursinho')
        .set('Authorization', await bearer(gestor))
        .send(corpo(onze))
        .expect(400);
      expect(JSON.stringify(r.body.message)).toContain(
        'Máximo de 10 provas por evento.',
      );
    });

    it('prova incompleta → 400', async () => {
      const r = await request(app.getHttpServer())
        .post('/eventos-simulado/cursinho')
        .set('Authorization', await bearer(gestor))
        .send(corpo([prova(A, 'Incompleta', false)]))
        .expect(400);
      expect(r.body.message).toBe('Só dá para usar provas completas.');
    });

    it('⚠️ excluir com inscritos: o aluno recebe o aviso na central e no push', async () => {
      const p = prova(A, 'Simulado Natureza');
      const criado = await request(app.getHttpServer())
        .post('/eventos-simulado/cursinho')
        .set('Authorization', await bearer(gestor))
        .send(corpo([p], { nome: 'Simulado cancelado de teste' }))
        .expect(201);
      ids.eventos.push(criado.body.id);
      const aluno = await usuario();
      await db.query(
        `INSERT INTO simulado_evento_inscricao (id, evento_id, user_id, prova_id) VALUES (?, ?, ?, ?)`,
        [randomUUID(), criado.body.id, aluno, p],
      );
      push.sendToUsers.mockClear();

      await request(app.getHttpServer())
        .delete(`/eventos-simulado/cursinho/${criado.body.id}`)
        .set('Authorization', await bearer(gestor))
        .expect(204);

      const central = await db.query(
        'SELECT titulo FROM notificacao_do_usuario WHERE user_id = ?',
        [aluno],
      );
      expect(central).toEqual([
        { titulo: '❌ Simulado cancelado: Simulado cancelado de teste' },
      ]);
      expect(push.sendToUsers).toHaveBeenCalledWith(
        [aluno],
        expect.objectContaining({ tag: `evento-${criado.body.id}` }),
      );
    });
  });

  describe('prova nos eventos (card 41)', () => {
    it('⚠️ lista só eventos vivos com a prova, e renomeia a cópia do nome', async () => {
      const A = await cursinho();
      const gestor = await colaborador(A, ['cadastrar_provas_cursinho']);
      const p = prova(A, 'Prova que vai mudar de nome');
      const vivo = await request(app.getHttpServer())
        .post('/eventos-simulado/cursinho')
        .set('Authorization', await bearer(gestor))
        .send(corpo([p], { nome: 'Evento vivo' }))
        .expect(201);
      const excluido = await request(app.getHttpServer())
        .post('/eventos-simulado/cursinho')
        .set('Authorization', await bearer(gestor))
        .send(corpo([p], { nome: 'Evento excluído' }))
        .expect(201);
      ids.eventos.push(vivo.body.id, excluido.body.id);
      await request(app.getHttpServer())
        .delete(`/eventos-simulado/cursinho/${excluido.body.id}`)
        .set('Authorization', await bearer(gestor))
        .expect(204);
      const repo = app.get(ProvaNosEventosRepository);

      expect(await repo.eventosComProva(p)).toEqual(['Evento vivo']);
      expect(await repo.eventosComProva('64b0000000000000000000ff')).toEqual(
        [],
      );

      await repo.renomearProva(p, 'Nome novo');
      const lista = await request(app.getHttpServer())
        .get('/eventos-simulado/cursinho')
        .set('Authorization', await bearer(gestor))
        .expect(200);
      const evento = lista.body.find(
        (e: { id: string }) => e.id === vivo.body.id,
      );
      expect(evento.provas[0].nome).toBe('Nome novo');

      // tickets/039: o evento guardou os simulados ao salvar, e o nome deles
      // acompanha o da prova.
      const [linha] = await db.query(
        'SELECT simulados FROM simulado_evento_prova WHERE evento_id = ? AND prova_id = ?',
        [vivo.body.id, p],
      );
      expect(JSON.parse(linha.simulados)).toEqual([
        { simuladoId: simDe(p), nome: 'Nome novo' },
      ]);
    });
  });

  describe('inscrição do aluno (card 03)', () => {
    let A: string;
    let ingles: string;
    let espanhol: string;
    let aberto: string;
    let agendado: string;

    const aluno = async (cursinhoId: string, status = 'Matriculado') => {
      const u = await usuario();
      const id = randomUUID();
      await db.query(
        // tickets/068: a matrícula leva o nome do usuário, como na inscrição.
        `INSERT INTO student_course (id, first_name, last_name, birthday, cpf, email, user_id, partner_prep_course_id, applicationStatus)
         SELECT ?, u.firstName, u.lastName, u.birthday, '000', 'a@a', u.id, ?, ? FROM users u WHERE u.id = ?`,
        [id, cursinhoId, status, u],
      );
      ids.alunos.push(id);
      return u;
    };

    beforeAll(async () => {
      A = await cursinho();
      const gestor = await colaborador(A, ['cadastrar_provas_cursinho']);
      ingles = prova(A, 'Simulado Inglês');
      espanhol = prova(A, 'Simulado Espanhol');
      const auth = await bearer(gestor);
      const r1 = await request(app.getHttpServer())
        .post('/eventos-simulado/cursinho')
        .set('Authorization', auth)
        .send(corpo([ingles, espanhol]))
        .expect(201);
      aberto = r1.body.id;
      const r2 = await request(app.getHttpServer())
        .post('/eventos-simulado/cursinho')
        .set('Authorization', auth)
        .send(
          corpo([ingles], {
            nome: 'Futuro',
            inscricoesDe: new Date(Date.now() + 86_400_000).toISOString(),
            inscricoesAte: new Date(Date.now() + 2 * 86_400_000).toISOString(),
          }),
        )
        .expect(201);
      agendado = r2.body.id;
      ids.eventos.push(aberto, agendado);
    });

    const meus = async (u: string) =>
      (
        await request(app.getHttpServer())
          .get('/eventos-simulado/meus')
          .set('Authorization', await bearer(u))
          .expect(200)
      ).body;

    it('matriculado vê só o evento aberto; se inscreve, troca e desiste', async () => {
      const u = await aluno(A);
      const auth = await bearer(u);
      const visiveis = await meus(u);
      expect(visiveis.map((e: { id: string }) => e.id)).toEqual([aberto]);
      expect(visiveis[0].minhaProvaId).toBeNull();

      const r1 = await request(app.getHttpServer())
        .put(`/eventos-simulado/${aberto}/inscricao`)
        .set('Authorization', auth)
        .send({ provaId: ingles })
        .expect(200);
      expect(r1.body.resultado).toBe('nova');

      const r2 = await request(app.getHttpServer())
        .put(`/eventos-simulado/${aberto}/inscricao`)
        .set('Authorization', auth)
        .send({ provaId: espanhol })
        .expect(200);
      expect(r2.body.resultado).toBe('troca');
      expect((await meus(u))[0].minhaProvaId).toBe(espanhol);

      const [{ total }] = await db.query(
        'SELECT COUNT(*) AS total FROM simulado_evento_inscricao WHERE evento_id = ? AND user_id = ?',
        [aberto, u],
      );
      expect(Number(total)).toBe(1);

      await request(app.getHttpServer())
        .delete(`/eventos-simulado/${aberto}/inscricao`)
        .set('Authorization', auth)
        .expect(204);
      expect((await meus(u))[0].minhaProvaId).toBeNull();
    });

    it('tickets/039: prova com dois simulados vira duas opções; o aluno escolhe e troca a língua', async () => {
      const hex = () => randomUUID().replace(/-/g, '').slice(0, 24);
      const dia1 = prova(A, 'Enem Dia 1');
      const [sIng, sEsp] = [hex(), hex()];
      provasNoMs.get(dia1)!.simulados = [
        { simuladoId: sIng, nome: 'Enem Dia 1 Inglês' },
        { simuladoId: sEsp, nome: 'Enem Dia 1 Espanhol' },
      ];
      const gestor = await colaborador(A, ['cadastrar_provas_cursinho']);
      const ev = await request(app.getHttpServer())
        .post('/eventos-simulado/cursinho')
        .set('Authorization', await bearer(gestor))
        .send(corpo([dia1], { nome: 'Evento do Dia 1' }))
        .expect(201);
      ids.eventos.push(ev.body.id);

      const u = await aluno(A);
      const auth = await bearer(u);
      const doEvento = (await meus(u)).find(
        (e: { id: string }) => e.id === ev.body.id,
      );
      expect(doEvento.opcoes).toEqual([
        { provaId: dia1, simuladoId: sIng, nome: 'Enem Dia 1 Inglês' },
        { provaId: dia1, simuladoId: sEsp, nome: 'Enem Dia 1 Espanhol' },
      ]);

      // Só a prova, sem dizer a língua: não dá para saber qual.
      await request(app.getHttpServer())
        .put(`/eventos-simulado/${ev.body.id}/inscricao`)
        .set('Authorization', auth)
        .send({ provaId: dia1 })
        .expect(400);

      const r1 = await request(app.getHttpServer())
        .put(`/eventos-simulado/${ev.body.id}/inscricao`)
        .set('Authorization', auth)
        .send({ provaId: dia1, simuladoId: sEsp })
        .expect(200);
      expect(r1.body.resultado).toBe('nova');
      expect(r1.body.evento.meuSimuladoId).toBe(sEsp);

      const r2 = await request(app.getHttpServer())
        .put(`/eventos-simulado/${ev.body.id}/inscricao`)
        .set('Authorization', auth)
        .send({ provaId: dia1, simuladoId: sIng })
        .expect(200);
      expect(r2.body.resultado).toBe('troca');

      const [linha] = await db.query(
        'SELECT prova_id, simulado_id FROM simulado_evento_inscricao WHERE evento_id = ? AND user_id = ?',
        [ev.body.id, u],
      );
      expect(linha).toEqual({ prova_id: dia1, simulado_id: sIng });

      // Card 04: a lista do cursinho quebra a prova por simulado.
      const lista = await request(app.getHttpServer())
        .get('/eventos-simulado/cursinho')
        .set('Authorization', await bearer(gestor))
        .expect(200);
      const doDia1 = lista.body.find(
        (e: { id: string }) => e.id === ev.body.id,
      );
      expect(doDia1.provas).toEqual([
        {
          provaId: dia1,
          nome: 'Enem Dia 1',
          inscritos: 1,
          simulados: [
            { simuladoId: sIng, nome: 'Enem Dia 1 Inglês', inscritos: 1 },
            { simuladoId: sEsp, nome: 'Enem Dia 1 Espanhol', inscritos: 0 },
          ],
        },
      ]);
    });

    it('evento agendado (fora da janela) → 404', async () => {
      const u = await aluno(A);
      await request(app.getHttpServer())
        .put(`/eventos-simulado/${agendado}/inscricao`)
        .set('Authorization', await bearer(u))
        .send({ provaId: ingles })
        .expect(404);
    });

    it.each([
      ['inscrito não matriculado', 'Em Análise'],
      ['matrícula cancelada', 'Matrícula Cancelada'],
    ])('%s: não vê e recebe 403', async (_n, status) => {
      const u = await aluno(A, status);
      expect(await meus(u)).toEqual([]);
      await request(app.getHttpServer())
        .put(`/eventos-simulado/${aberto}/inscricao`)
        .set('Authorization', await bearer(u))
        .send({ provaId: ingles })
        .expect(403);
    });

    it('matriculado de outro cursinho: não vê e recebe 403', async () => {
      const B = await cursinho();
      const u = await aluno(B);
      expect(await meus(u)).toEqual([]);
      await request(app.getHttpServer())
        .put(`/eventos-simulado/${aberto}/inscricao`)
        .set('Authorization', await bearer(u))
        .send({ provaId: ingles })
        .expect(403);
    });

    it('prova que não é do evento → 400; deslogado → 401', async () => {
      const u = await aluno(A);
      await request(app.getHttpServer())
        .put(`/eventos-simulado/${aberto}/inscricao`)
        .set('Authorization', await bearer(u))
        .send({ provaId: '64b000000000000000000999' })
        .expect(400);
      await request(app.getHttpServer())
        .get('/eventos-simulado/meus')
        .expect(401);
    });
  });

  describe('push do evento (card 04)', () => {
    const matricular = async (cursinhoId: string, status = 'Matriculado') => {
      const u = await usuario();
      const id = randomUUID();
      await db.query(
        // tickets/068: a matrícula leva o nome do usuário, como na inscrição.
        `INSERT INTO student_course (id, first_name, last_name, birthday, cpf, email, user_id, partner_prep_course_id, applicationStatus)
         SELECT ?, u.firstName, u.lastName, u.birthday, '000', 'a@a', u.id, ?, ? FROM users u WHERE u.id = ?`,
        [id, cursinhoId, status, u],
      );
      ids.alunos.push(id);
      return u;
    };

    const criarEvento = async (
      gestor: string,
      provaIds: string[],
      over = {},
    ) => {
      const r = await request(app.getHttpServer())
        .post('/eventos-simulado/cursinho')
        .set('Authorization', await bearer(gestor))
        .send(corpo(provaIds, over))
        .expect(201);
      ids.eventos.push(r.body.id);
      return r.body.id as string;
    };

    const avisosDo = (eventoId: string) =>
      push.sendToUsers.mock.calls.filter(
        ([, p]) => p.tag === `evento-${eventoId}`,
      );

    it('⚠️ abertura: uma vez só, mesmo com duas rodadas em paralelo, e só para matriculados', async () => {
      const A = await cursinho();
      const gestor = await colaborador(A, ['cadastrar_provas_cursinho']);
      const matriculado = await matricular(A);
      await matricular(A, 'Em Análise');
      const deOutro = await matricular(await cursinho());
      const eventoId = await criarEvento(gestor, [prova(A, 'Prova')]);

      await Promise.all([aviso.avisar(), aviso.avisar()]);
      await aviso.avisar();

      const avisos = avisosDo(eventoId);
      expect(avisos).toHaveLength(1);
      expect(avisos[0][0]).toEqual([matriculado]);
      expect(avisos[0][0]).not.toContain(deOutro);
    });

    it('editar a janela depois do aviso não reenvia; agendado não avisa', async () => {
      const A = await cursinho();
      const gestor = await colaborador(A, ['cadastrar_provas_cursinho']);
      await matricular(A);
      const p = prova(A, 'Prova');
      const aberto = await criarEvento(gestor, [p]);
      const futuro = await criarEvento(gestor, [p], {
        inscricoesDe: new Date(Date.now() + 86_400_000).toISOString(),
        inscricoesAte: new Date(Date.now() + 2 * 86_400_000).toISOString(),
      });
      await aviso.avisar();

      await request(app.getHttpServer())
        .put(`/eventos-simulado/cursinho/${aberto}`)
        .set('Authorization', await bearer(gestor))
        .send(
          corpo([p], {
            inscricoesAte: new Date(Date.now() + 5 * 86_400_000).toISOString(),
          }),
        )
        .expect(200);
      await aviso.avisar();

      expect(avisosDo(aberto)).toHaveLength(1);
      expect(avisosDo(futuro)).toHaveLength(0);
    });

    it('confirmação: nova e troca enviam para o aluno; igual e desistência não', async () => {
      const A = await cursinho();
      const gestor = await colaborador(A, ['cadastrar_provas_cursinho']);
      const en = prova(A, 'Simulado Inglês');
      const es = prova(A, 'Simulado Espanhol');
      const eventoId = await criarEvento(gestor, [en, es]);
      const u = await matricular(A);
      const auth = await bearer(u);
      const confirmacoes = () =>
        push.sendToUsers.mock.calls.filter(
          ([, p]) => p.tag === `inscricao-${eventoId}`,
        );
      const inscrever = (provaId: string) =>
        request(app.getHttpServer())
          .put(`/eventos-simulado/${eventoId}/inscricao`)
          .set('Authorization', auth)
          .send({ provaId })
          .expect(200);

      await inscrever(en);
      await inscrever(en);
      await inscrever(es);
      await request(app.getHttpServer())
        .delete(`/eventos-simulado/${eventoId}/inscricao`)
        .set('Authorization', auth)
        .expect(204);

      expect(confirmacoes().map(([para, p]) => [para, p.title])).toEqual([
        [[u], '✅ Inscrição confirmada'],
        [[u], '🔁 Prova alterada'],
      ]);
    });

    it('⚠️ push fora do ar não derruba a inscrição', async () => {
      const A = await cursinho();
      const gestor = await colaborador(A, ['cadastrar_provas_cursinho']);
      const eventoId = await criarEvento(gestor, [prova(A, 'Prova')]);
      const u = await matricular(A);
      push.sendToUsers.mockRejectedValueOnce(new Error('FCM fora'));
      await request(app.getHttpServer())
        .put(`/eventos-simulado/${eventoId}/inscricao`)
        .set('Authorization', await bearer(u))
        .send({})
        .expect(200);
    });
  });

  describe('engajamento (card 05)', () => {
    it('inscritos por prova, quem fez, quem faltou e quem fez sem se inscrever', async () => {
      const A = await cursinho();
      const gestor = await colaborador(A, ['cadastrar_provas_cursinho']);
      const leitor = await colaborador(A, ['visualizar_provas_cursinho']);
      const en = prova(A, 'Simulado Inglês');
      const es = prova(A, 'Simulado Espanhol');
      const criado = await request(app.getHttpServer())
        .post('/eventos-simulado/cursinho')
        .set('Authorization', await bearer(gestor))
        .send(corpo([en, es]))
        .expect(201);
      ids.eventos.push(criado.body.id);

      const matricular = async () => {
        const u = await usuario();
        const id = randomUUID();
        await db.query(
          `INSERT INTO student_course (id, first_name, last_name, birthday, cpf, email, user_id, partner_prep_course_id, applicationStatus)
           SELECT ?, u.firstName, u.lastName, u.birthday, '000', 'a@a', u.id, ?, 'Matriculado' FROM users u WHERE u.id = ?`,
          [id, A, u],
        );
        ids.alunos.push(id);
        return u;
      };
      const [veio, faltou, semInscricao] = [
        await matricular(),
        await matricular(),
        await matricular(),
      ];
      for (const [u, p] of [
        [veio, en],
        [faltou, es],
      ]) {
        await request(app.getHttpServer())
          .put(`/eventos-simulado/${criado.body.id}/inscricao`)
          .set('Authorization', await bearer(u))
          .send({ provaId: p })
          .expect(200);
      }
      participantes.set(simDe(en), [veio, semInscricao]);

      const r = await request(app.getHttpServer())
        .get(`/eventos-simulado/cursinho/${criado.body.id}/engajamento`)
        .set('Authorization', await bearer(leitor))
        .expect(200);

      expect(r.body.porProva).toEqual([
        expect.objectContaining({
          provaId: en,
          nome: 'Simulado Inglês',
          inscritos: 1,
          fizeram: 1,
          trocaram: 0,
          naoVieram: 0,
          // tickets/039: prova de um simulado — uma linha, igual à da prova.
          simulados: [
            {
              simuladoId: simDe(en),
              nome: 'Simulado Inglês',
              inscritos: 1,
              fizeram: 1,
              trocaram: 0,
              naoVieram: 0,
            },
          ],
        }),
        expect.objectContaining({
          provaId: es,
          nome: 'Simulado Espanhol',
          inscritos: 1,
          fizeram: 0,
          trocaram: 0,
          naoVieram: 1,
        }),
      ]);
      expect(r.body).toMatchObject({
        totalInscritos: 2,
        inscritosQueFizeram: 1,
        engajamento: 0.5,
      });
      expect(
        r.body.inscritos.map((i: { fez: boolean }) => i.fez).sort(),
      ).toEqual([false, true]);
      expect(r.body.fizeramSemInscricao).toEqual([
        { nome: 'Ana Teste', provaId: en, simuladoId: simDe(en) },
      ]);
    });

    it('nome vem da matrícula mais recente NESTE cursinho; sem matrícula, o apelido (068/03b, 073/07a)', async () => {
      const A = await cursinho();
      const B = await cursinho();
      const gestor = await colaborador(A, ['cadastrar_provas_cursinho']);
      const leitor = await colaborador(A, ['visualizar_provas_cursinho']);
      const en = prova(A, 'Simulado Inglês');
      const criado = await request(app.getHttpServer())
        .post('/eventos-simulado/cursinho')
        .set('Authorization', await bearer(gestor))
        .send(corpo([en]))
        .expect(201);
      ids.eventos.push(criado.body.id);

      const matricula = async (
        u: string,
        cursinhoId: string,
        nome: string,
        criadaEm: string,
        status = 'Matriculado',
      ) => {
        const id = randomUUID();
        await db.query(
          `INSERT INTO student_course (id, first_name, last_name, birthday, cpf, email, user_id,
             partner_prep_course_id, applicationStatus, created_at)
           VALUES (?, ?, 'Matricula', '2000-01-01', '000', 'a@a', ?, ?, ?, ?)`,
          [id, nome, u, cursinhoId, status, criadaEm],
        );
        ids.alunos.push(id);
      };
      const soNoOutro = await usuario();
      await db.query('UPDATE users SET nickname = ? WHERE id = ?', [
        'Apelido',
        soNoOutro,
      ]);
      await matricula(soNoOutro, B, 'DoOutroCursinho', '2026-01-01');
      const duas = await usuario();
      await matricula(duas, A, 'Antiga', '2025-01-01', 'Matrícula Encerrada');
      await matricula(duas, A, 'Nova', '2026-02-01');
      const corrigida = await usuario();
      await matricula(corrigida, A, 'Corrigida', '2026-01-01');

      participantes.set(simDe(en), [soNoOutro, duas, corrigida]);
      const r = await request(app.getHttpServer())
        .get(`/eventos-simulado/cursinho/${criado.body.id}/engajamento`)
        .set('Authorization', await bearer(leitor))
        .expect(200);

      const nomes = (r.body.fizeramSemInscricao as { nome: string }[])
        .map((f) => f.nome)
        .sort();
      expect(nomes).toEqual([
        'Apelido',
        'Corrigida Matricula',
        'Nova Matricula',
      ]);

      // o chat de cursinho usa a mesma regra (073/07a)
      const matriculas = app.get(StudentCourseRepository, { strict: false });
      expect(await matriculas.findNomeNoCursinho(duas, A)).toBe(
        'Nova Matricula',
      );
      expect(await matriculas.findNomeNoCursinho(soNoOutro, A)).toBeNull();
      await db.query(
        `UPDATE student_course SET social_name = 'Social', use_social_name = 1
         WHERE user_id = ?`,
        [corrigida],
      );
      expect(await matriculas.findNomeNoCursinho(corrigida, A)).toBe(
        'Social Matricula',
      );
    });
  });
});
