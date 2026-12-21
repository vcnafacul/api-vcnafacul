/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * ⚠️ DEMO LOCAL (gravação de vídeo) — NÃO COMMITAR.
 *
 * Mock do ms-simulado para UMA turma ("Turma Noite 2026"): relatório por
 * cartão, questões, série do estudante, detalhe e agregados mensais.
 * Ligado só com `MOCK_SIMULADO_DEMO=1` (scripts/seed-demo/.env.seed-demo).
 * Tudo determinístico (hash FNV-1a): recarregar a tela mostra os mesmos números.
 */
import { NotFoundException } from '@nestjs/common';
import { EntityManager } from 'typeorm';

export const mockAtivo = () => process.env.MOCK_SIMULADO_DEMO === '1';

const NOME_DA_TURMA = () =>
  process.env.MOCK_SIMULADO_TURMA ?? 'Turma Noite 2026';

// ---------------------------------------------------------------- hash

function fnv(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  // finalizador (murmur3 fmix32): o FNV puro quase não mexe nos bits altos
  // quando só o fim da string muda, e os sorteios saíam correlacionados.
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35) >>> 0;
  h ^= h >>> 16;
  return h >>> 0;
}

/** Determinístico em [0, 1). */
function h(...partes: (string | number)[]): number {
  return fnv(partes.join('|')) / 0x100000000;
}

function hex24(...partes: (string | number)[]): string {
  const base = partes.join('|');
  return [0, 1, 2]
    .map((i) => fnv(`${base}#${i}`).toString(16).padStart(8, '0'))
    .join('');
}

const clamp = (v: number, min: number, max: number) =>
  Math.min(max, Math.max(min, v));

// ---------------------------------------------------------------- dados fixos

interface SimuladoMock {
  id: string;
  nome: string;
  data: string; // AAAA-MM-DD
  base: number;
}

export const SIMULADOS_MOCK: SimuladoMock[] = [
  {
    id: '6a1d0c0e5f2b4a0001000001',
    nome: 'Simulado ENEM 1 — Junho',
    data: '2026-06-13',
    base: 0.45,
  },
  {
    id: '6a1d0c0e5f2b4a0001000002',
    nome: 'Simulado ENEM 2 — Agosto',
    data: '2026-08-15',
    base: 0.57,
  },
  {
    id: '6a1d0c0e5f2b4a0001000003',
    nome: 'Simulado ENEM 3 — Outubro',
    data: '2026-10-17',
    base: 0.68,
  },
];

const MAT = { id: '6a1d0c0e5f2b4a0003000001', nome: 'Matemática' };
const POR = { id: '6a1d0c0e5f2b4a0003000002', nome: 'Português' };
const BIO = { id: '6a1d0c0e5f2b4a0003000003', nome: 'Biologia' };
const HIS = { id: '6a1d0c0e5f2b4a0003000004', nome: 'História' };

const ALG = { id: '6a1d0c0e5f2b4a0004000001', nome: 'Álgebra' };
const GEO = { id: '6a1d0c0e5f2b4a0004000002', nome: 'Geometria' };
const INT = { id: '6a1d0c0e5f2b4a0004000003', nome: 'Interpretação de Texto' };
const GRA = { id: '6a1d0c0e5f2b4a0004000004', nome: 'Gramática' };
const ECO = { id: '6a1d0c0e5f2b4a0004000005', nome: 'Ecologia' };
const GEN = { id: '6a1d0c0e5f2b4a0004000006', nome: 'Genética' };
const BRR = { id: '6a1d0c0e5f2b4a0004000007', nome: 'Brasil República' };

interface QuestaoMock {
  numero: number;
  questaoId: string;
  gabarito: string;
  facilidade: number;
  materia: { id: string; nome: string };
  frente: { id: string; nome: string };
}

const q = (
  numero: number,
  gabarito: string,
  facilidade: number,
  materia: { id: string; nome: string },
  frente: { id: string; nome: string },
): QuestaoMock => ({
  numero,
  questaoId: `6a1d0c0e5f2b4a00020000${String(numero).padStart(2, '0')}`,
  gabarito,
  facilidade,
  materia,
  frente,
});

export const QUESTOES_MOCK: QuestaoMock[] = [
  q(1, 'C', 0.05, MAT, ALG),
  q(2, 'A', -0.2, MAT, ALG),
  q(3, 'E', 0.1, MAT, GEO),
  q(4, 'B', -0.15, MAT, GEO),
  q(5, 'D', 0.2, POR, INT),
  q(6, 'B', 0.12, POR, INT),
  q(7, 'A', -0.05, POR, GRA),
  q(8, 'E', -0.1, POR, GRA),
  q(9, 'C', 0.15, BIO, ECO),
  q(10, 'D', 0.0, BIO, ECO),
  q(11, 'A', -0.22, BIO, GEN),
  q(12, 'B', -0.08, BIO, GEN),
  q(13, 'D', 0.08, HIS, BRR),
  q(14, 'C', 0.18, HIS, BRR),
  q(15, 'E', -0.12, HIS, BRR),
];

const TOTAL = QUESTOES_MOCK.length;
const LETRAS = ['A', 'B', 'C', 'D', 'E'];

// ---------------------------------------------------------------- turma (MySQL)

let turmaCache: Promise<string | null> | null = null;
let usuariosCache: { em: number; lista: string[] } | null = null;

export async function idDaTurmaDemo(em: EntityManager): Promise<string | null> {
  if (!turmaCache) {
    turmaCache = em
      .query(
        'SELECT id FROM classes WHERE name = ? AND deleted_at IS NULL LIMIT 1',
        [NOME_DA_TURMA()],
      )
      .then((r: any[]) => (r?.[0]?.id as string) ?? null)
      .catch(() => {
        turmaCache = null;
        return null;
      });
  }
  return turmaCache;
}

export async function usuariosDemo(em: EntityManager): Promise<string[]> {
  if (usuariosCache && Date.now() - usuariosCache.em < 60_000) {
    return usuariosCache.lista;
  }
  const turmaId = await idDaTurmaDemo(em);
  if (!turmaId) return [];
  const rows: any[] = await em.query(
    `SELECT DISTINCT user_id AS userId FROM student_course
      WHERE classId = ? AND deleted_at IS NULL AND cod_enrolled IS NOT NULL`,
    [turmaId],
  );
  const lista = rows.map((r) => String(r.userId)).sort();
  usuariosCache = { em: Date.now(), lista };
  return lista;
}

async function alvo(em: EntityManager, usuarios?: string[]): Promise<string[]> {
  const demo = await usuariosDemo(em);
  if (usuarios === undefined) return demo;
  const pedidos = new Set(usuarios);
  return demo.filter((u) => pedidos.has(u));
}

// ---------------------------------------------------------------- simulação

type Resultado = 'acerto' | 'erro' | 'sem_leitura';

interface Tentativa {
  usuario: string;
  respostas: {
    q: QuestaoMock;
    resultado: Resultado;
    marcada?: string;
  }[];
  acertos: number;
}

function skill(usuario: string, base: number): number {
  return base + (h(usuario) - 0.5) * 0.3;
}

function simular(usuario: string, chave: string, base: number): Tentativa {
  const s = skill(usuario, base);
  let acertos = 0;
  const respostas = QUESTOES_MOCK.map((questao) => {
    const p = clamp(s + questao.facilidade, 0.05, 0.95);
    if (h(usuario, chave, questao.numero) < p) {
      acertos++;
      return {
        q: questao,
        resultado: 'acerto' as Resultado,
        marcada: questao.gabarito,
      };
    }
    if (h(usuario, chave, questao.numero, 'sl') < 0.05) {
      return { q: questao, resultado: 'sem_leitura' as Resultado };
    }
    const erradas = LETRAS.filter((l) => l !== questao.gabarito);
    const marcada =
      erradas[Math.floor(h(usuario, chave, questao.numero, 'alt') * 4)];
    return { q: questao, resultado: 'erro' as Resultado, marcada };
  });
  return { usuario, respostas, acertos };
}

/** 1–2 estudantes da turma faltam a cada simulado. */
function faltantes(demo: string[], simuladoId: string): Set<string> {
  const ordenados = [...demo].sort(
    (a, b) => h(a, simuladoId, 'falta') - h(b, simuladoId, 'falta'),
  );
  const faltam = ordenados
    .filter((u) => h(u, simuladoId, 'falta') < 0.08)
    .slice(0, 2);
  if (faltam.length === 0 && ordenados.length > 3) faltam.push(ordenados[0]);
  return new Set(faltam);
}

function enviadoEm(usuario: string, sim: SimuladoMock): string {
  // sábado, das 14h às ~19h (São Paulo = UTC-3)
  const inicio = new Date(`${sim.data}T17:00:00.000Z`).getTime();
  return new Date(
    inicio + Math.floor(h(usuario, sim.id, 'em') * 5 * 3600_000),
  ).toISOString();
}

function porMateria(t: Tentativa) {
  const materias = new Map<
    string,
    {
      id: string;
      nome: string;
      acertos: number;
      questoes: number;
      frentes: Map<
        string,
        { id: string; nome: string; acertos: number; questoes: number }
      >;
    }
  >();
  for (const r of t.respostas) {
    const m = materias.get(r.q.materia.id) ?? {
      ...r.q.materia,
      acertos: 0,
      questoes: 0,
      frentes: new Map(),
    };
    m.questoes++;
    if (r.resultado === 'acerto') m.acertos++;
    const f = m.frentes.get(r.q.frente.id) ?? {
      ...r.q.frente,
      acertos: 0,
      questoes: 0,
    };
    f.questoes++;
    if (r.resultado === 'acerto') f.acertos++;
    m.frentes.set(r.q.frente.id, f);
    materias.set(r.q.materia.id, m);
  }
  return [...materias.values()].map((m) => ({
    id: m.id,
    nome: m.nome,
    aproveitamento: m.acertos / m.questoes,
    questoes: m.questoes,
    frentes: [...m.frentes.values()].map((f) => ({
      id: f.id,
      nome: f.nome,
      aproveitamento: f.acertos / f.questoes,
      questoes: f.questoes,
    })),
  }));
}

function tentativasDoSimulado(
  demo: string[],
  usuarios: string[],
  sim: SimuladoMock,
): Tentativa[] {
  const faltam = faltantes(demo, sim.id);
  return usuarios
    .filter((u) => !faltam.has(u))
    .map((u) => simular(u, sim.id, sim.base));
}

const media = (xs: number[]) =>
  xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null;

// ---------------------------------------------------------------- geradores

export async function mockLinhas(
  em: EntityManager,
  simuladoId: string,
  usuarios?: string[],
) {
  const sim = SIMULADOS_MOCK.find((s) => s.id === simuladoId);
  const demo = await usuariosDemo(em);
  const quem = await alvo(em, usuarios);
  const vazio = {
    linhas: [],
    totalEstudantesComCartaoNoCursinho: 0,
    totalDeQuestoes: TOTAL,
    totalConsiderado: TOTAL,
    simuladoNome: sim?.nome ?? null,
    ultimoCartaoEm: null,
    anuladas: [],
    anulacao: { divergentes: 0, desanuladas: [], jobAtivo: null },
  };
  if (!sim) return vazio;

  const todas = tentativasDoSimulado(demo, demo, sim);
  const tentativas = tentativasDoSimulado(demo, quem, sim);
  const datas = tentativas.map((t) => enviadoEm(t.usuario, sim)).sort();

  return {
    ...vazio,
    linhas: tentativas.map((t) => ({
      usuario: t.usuario,
      simuladoId: sim.id,
      historicoId: hex24('historico', sim.id, t.usuario),
      status: 'completed',
      cartaoCode: String(1000 + Math.floor(h(t.usuario, sim.id, 'cartao') * 9000)),
      questoesRespondidas: t.respostas.filter(
        (r) => r.resultado !== 'sem_leitura',
      ).length,
      acertos: t.acertos,
      aproveitamentoGeral: t.acertos / TOTAL,
      aproveitamentoPorMateria: porMateria(t),
      divergente: false,
      totalConsiderado: TOTAL,
    })),
    totalEstudantesComCartaoNoCursinho: todas.length,
    ultimoCartaoEm: datas[datas.length - 1] ?? null,
  };
}

/** Correlação ponto-bisserial entre acertar a questão e a nota total. */
function discriminacao(tentativas: Tentativa[], numero: number): number | null {
  if (tentativas.length < 10) return null;
  const notas = tentativas.map((t) => t.acertos);
  const n = notas.length;
  const m = notas.reduce((s, x) => s + x, 0) / n;
  const sd = Math.sqrt(notas.reduce((s, x) => s + (x - m) ** 2, 0) / n);
  const certo = tentativas.map(
    (t) => t.respostas[numero - 1].resultado === 'acerto',
  );
  const n1 = certo.filter(Boolean).length;
  if (sd === 0 || n1 === 0 || n1 === n) return null;
  const m1 = notas.filter((_, i) => certo[i]).reduce((s, x) => s + x, 0) / n1;
  const m0 =
    notas.filter((_, i) => !certo[i]).reduce((s, x) => s + x, 0) / (n - n1);
  const p = n1 / n;
  return Math.round(((m1 - m0) / sd) * Math.sqrt(p * (1 - p)) * 100) / 100;
}

export async function mockQuestoes(
  em: EntityManager,
  simuladoId: string,
  usuarios?: string[],
) {
  const sim = SIMULADOS_MOCK.find((s) => s.id === simuladoId);
  if (!sim) return { questoes: [], semDiscriminacao: null };
  const demo = await usuariosDemo(em);
  const quem = await alvo(em, usuarios);
  const tentativas = tentativasDoSimulado(demo, quem, sim);
  const geral = tentativasDoSimulado(demo, demo, sim);
  if (tentativas.length === 0) return { questoes: [], semDiscriminacao: null };

  return {
    questoes: QUESTOES_MOCK.map((questao) => {
      const porAlternativa: Record<string, number> = {
        A: 0,
        B: 0,
        C: 0,
        D: 0,
        E: 0,
      };
      let acertos = 0;
      let semLeitura = 0;
      for (const t of tentativas) {
        const r = t.respostas[questao.numero - 1];
        if (r.resultado === 'sem_leitura') semLeitura++;
        else porAlternativa[r.marcada!]++;
        if (r.resultado === 'acerto') acertos++;
      }
      const respondentes = tentativas.length;
      return {
        numero: questao.numero,
        questaoId: questao.questaoId,
        respondentes,
        acertos,
        erros: respondentes - acertos - semLeitura,
        semLeitura,
        porAlternativa,
        alternativaCorreta: questao.gabarito,
        discriminacao: discriminacao(tentativas, questao.numero),
        acertosGeral: geral.filter(
          (t) => t.respostas[questao.numero - 1].resultado === 'acerto',
        ).length,
        baseGeral: geral.length,
        ehVersao: false,
      };
    }),
    semDiscriminacao: null,
  };
}

export async function mockSimulados(em: EntityManager, usuarios?: string[]) {
  const demo = await usuariosDemo(em);
  const quem = await alvo(em, usuarios);
  const simulados = SIMULADOS_MOCK.map((sim) => {
    const tentativas = tentativasDoSimulado(demo, quem, sim);
    const datas = tentativas.map((t) => enviadoEm(t.usuario, sim)).sort();
    return {
      simuladoId: sim.id,
      nome: sim.nome,
      cartoes: tentativas.length,
      comLeituraConcluida: tentativas.length,
      ultimoEnvio: datas[datas.length - 1] ?? null,
      primeiroEnvio: datas[0] ?? null,
      mediaAproveitamento: media(tentativas.map((t) => t.acertos / TOTAL)),
    };
  })
    .filter((s) => s.cartoes > 0)
    .sort((a, b) => (b.ultimoEnvio ?? '').localeCompare(a.ultimoEnvio ?? ''));
  return { simulados };
}

export async function mockDetalhe(
  em: EntityManager,
  simuladoId: string,
  usuario: string,
) {
  const sim = SIMULADOS_MOCK.find((s) => s.id === simuladoId);
  const demo = await usuariosDemo(em);
  if (!sim || !demo.includes(usuario) || faltantes(demo, sim.id).has(usuario)) {
    throw new NotFoundException('Cartão não encontrado');
  }
  const t = simular(usuario, sim.id, sim.base);
  return {
    status: 'completed',
    respostas: t.respostas.map((r) => ({
      numero: r.q.numero,
      questaoId: r.q.questaoId,
      ...(r.marcada ? { alternativaEstudante: r.marcada } : {}),
      alternativaCorreta: r.q.gabarito,
      resultado: r.resultado,
    })),
    totalConsiderado: TOTAL,
    divergente: false,
  };
}

export async function mockSerie(
  em: EntityManager,
  usuario: string,
  turmaId?: string,
) {
  const demo = await usuariosDemo(em);
  if (!demo.includes(usuario)) return { pontos: [] };
  // o recorte: a turma demo (ou o cursinho, que no mock é a mesma população)
  void turmaId;
  const pontos = SIMULADOS_MOCK.filter(
    (sim) => !faltantes(demo, sim.id).has(usuario),
  ).map((sim) => {
    const t = simular(usuario, sim.id, sim.base);
    const recorte = tentativasDoSimulado(demo, demo, sim);
    return {
      simuladoId: sim.id,
      nome: sim.nome,
      aproveitamento: t.acertos / TOTAL,
      acertos: t.acertos,
      em: enviadoEm(usuario, sim),
      mediaDoRecorte: media(recorte.map((r) => r.acertos / TOTAL)),
      baseDoRecorte: recorte.length,
      totalConsiderado: TOTAL,
    };
  });
  return { pontos };
}

// ---------------------------------------------------------------- agregados por mês

const MESES = ['2026-06', '2026-07', '2026-08', '2026-09', '2026-10'];
const SIMULADO_DO_MES: Record<string, SimuladoMock | undefined> = {
  '2026-06': SIMULADOS_MOCK[0],
  '2026-08': SIMULADOS_MOCK[1],
  '2026-10': SIMULADOS_MOCK[2],
};
const BASE_ONLINE: Record<string, number> = {
  '2026-07': 0.5,
  '2026-09': 0.62,
};

function limitesDoMes(month: string) {
  const [a, m] = month.split('-').map(Number);
  const inicio = new Date(Date.UTC(a, m - 1, 1, 3, 0, 0));
  const fim = new Date(Date.UTC(a, m, 1, 3, 0, 0) - 1);
  return { inicio, fim };
}

function agregadoDoMes(groupId: string, demo: string[], month: string) {
  const sim = SIMULADO_DO_MES[month];
  let tentativas: Tentativa[];
  let incompletas = 0;
  if (sim) {
    tentativas = tentativasDoSimulado(demo, demo, sim);
    incompletas = 1;
  } else {
    let quem = demo.filter((u) => h(u, month, 'online') < 0.4);
    if (quem.length < 3) {
      quem = [...demo]
        .sort((a, b) => h(a, month, 'online') - h(b, month, 'online'))
        .slice(0, Math.min(3, demo.length));
    }
    tentativas = quem.map((u) =>
      simular(u, `online-${month}`, BASE_ONLINE[month] ?? 0.55),
    );
  }
  const { inicio, fim } = limitesDoMes(month);
  const porAluno = tentativas.map(porMateria);
  const materias = new Map<string, any>();
  for (const lista of porAluno) {
    for (const m of lista) {
      const acc = materias.get(m.id) ?? {
        id: m.id,
        nome: m.nome,
        soma: 0,
        n: 0,
        frentes: new Map<string, any>(),
      };
      acc.soma += m.aproveitamento;
      acc.n++;
      for (const f of m.frentes) {
        const fa = acc.frentes.get(f.id) ?? {
          id: f.id,
          nome: f.nome,
          soma: 0,
          n: 0,
        };
        fa.soma += f.aproveitamento;
        fa.n++;
        acc.frentes.set(f.id, fa);
      }
      materias.set(m.id, acc);
    }
  }
  const geradoEm =
    month === '2026-10' ? new Date('2026-10-24T12:00:00.000Z') : fim;
  return {
    groupId,
    groupType: 'class',
    month,
    monthStart: inicio.toISOString(),
    monthEnd: fim.toISOString(),
    userIds: demo,
    generatedAt: geradoEm.toISOString(),
    sourceHistoricoCount: tentativas.length + incompletas,
    payload: {
      geral: media(tentativas.map((t) => t.acertos / TOTAL)) ?? 0,
      totalAttempts: tentativas.length + incompletas,
      totalAttemptsCompleted: tentativas.length,
      studentsWithAtLeastOneCompletedAttempt: tentativas.length,
      materias: [...materias.values()].map((m) => ({
        id: m.id,
        nome: m.nome,
        aproveitamento: m.soma / m.n,
        studentsContributing: m.n,
        attemptsContributing: m.n,
        frentes: [...m.frentes.values()].map((f: any) => ({
          id: f.id,
          nome: f.nome,
          aproveitamento: f.soma / f.n,
          studentsContributing: f.n,
          attemptsContributing: f.n,
        })),
      })),
    },
  };
}

export async function mockAgregados(em: EntityManager, groupId: string) {
  const turmaId = await idDaTurmaDemo(em);
  if (!turmaId || groupId !== turmaId) return [];
  const demo = await usuariosDemo(em);
  return MESES.map((m) => agregadoDoMes(groupId, demo, m));
}

export async function mockAgregadoDoMes(
  em: EntityManager,
  groupId: string,
  month: string,
) {
  const turmaId = await idDaTurmaDemo(em);
  if (!turmaId || groupId !== turmaId || !MESES.includes(month)) return null;
  return agregadoDoMes(groupId, await usuariosDemo(em), month);
}

// ---------------------------------------------------------------- questão (preview)

const TEXTOS: Record<number, { texto: string; alts: string[] }> = {
  1: {
    texto:
      'Uma cooperativa de reciclagem recebe 240 kg de material por dia e vende cada quilo por R$ 0,85. Para cobrir os custos fixos mensais de R$ 4.080,00, considerando 30 dias de operação, qual é o valor mínimo, em reais, que deve ser acrescido ao preço do quilo?',
    alts: ['R$ 0,05', 'R$ 0,10', 'Nenhum acréscimo é necessário', 'R$ 0,20', 'R$ 0,25'],
  },
  2: {
    texto:
      'O número de seguidores de um perfil cultural dobra a cada 3 meses. Se hoje ele tem 1.500 seguidores, a expressão que fornece o número de seguidores após t meses é:',
    alts: ['1500 · 2^(t/3)', '1500 · 3^(t/2)', '1500 · 2t', '1500 + 2^(3t)', '3000 · t'],
  },
  3: {
    texto:
      'Uma praça circular de 20 m de diâmetro terá um canteiro em forma de coroa circular de 2 m de largura junto à borda. Usando π = 3, a área do canteiro, em m², é:',
    alts: ['36', '60', '84', '96', '108'],
  },
  4: {
    texto:
      'Uma rampa de acessibilidade deve vencer um desnível de 0,6 m com inclinação máxima de 8,33%. O comprimento horizontal mínimo da rampa, em metros, é aproximadamente:',
    alts: ['5,0', '7,2', '8,3', '9,6', '12,0'],
  },
  5: {
    texto:
      '"A cidade não para, a cidade só cresce / o de cima sobe e o de baixo desce." Nos versos de Chico Science, a oposição entre "subir" e "descer" evidencia:',
    alts: [
      'a valorização do progresso urbano',
      'a nostalgia da vida no campo',
      'o elogio à mobilidade social',
      'a desigualdade produzida pelo crescimento da cidade',
      'a crítica à poluição ambiental',
    ],
  },
  6: {
    texto:
      'Em uma campanha publicitária de vacinação, o slogan "Vacina boa é vacina no braço" recorre principalmente à função da linguagem:',
    alts: ['referencial', 'conativa', 'metalinguística', 'fática', 'poética'],
  },
  7: {
    texto:
      'Na frase "Embora estivesse cansada, a estudante revisou toda a matéria", a oração destacada pelo conectivo "embora" expressa ideia de:',
    alts: ['concessão', 'causa', 'condição', 'consequência', 'finalidade'],
  },
  8: {
    texto:
      'Assinale a alternativa em que o uso da crase está de acordo com a norma-padrão:',
    alts: [
      'Fui à pé até a escola.',
      'Entreguei o trabalho à ela.',
      'Começou à chover forte.',
      'Refiro-me à todos os presentes.',
      'Chegamos à cidade ao anoitecer.',
    ],
  },
  9: {
    texto:
      'Em um manguezal, caranguejos se alimentam de folhas caídas e servem de alimento para aves. A retirada das aves da região tende, a curto prazo, a:',
    alts: [
      'reduzir a população de caranguejos',
      'eliminar os produtores do ecossistema',
      'aumentar a população de caranguejos',
      'diminuir a decomposição das folhas',
      'interromper o ciclo do carbono',
    ],
  },
  10: {
    texto:
      'O lançamento de esgoto doméstico sem tratamento em lagos pode provocar a eutrofização, cuja consequência mais direta para os peixes é:',
    alts: [
      'o aumento da salinidade da água',
      'a redução da temperatura da água',
      'a elevação do pH da água',
      'a diminuição do oxigênio dissolvido',
      'o excesso de luz no fundo do lago',
    ],
  },
  11: {
    texto:
      'Um casal em que ambos são heterozigotos para o albinismo (herança autossômica recessiva) planeja ter um filho. A probabilidade de a criança ser albina é:',
    alts: ['1/4', '1/2', '3/4', '1/8', '0'],
  },
  12: {
    texto:
      'A técnica de edição gênica CRISPR-Cas9 tem despertado debates éticos porque permite:',
    alts: [
      'clonar organismos sem DNA',
      'alterar sequências específicas do DNA',
      'eliminar a necessidade de RNA nas células',
      'produzir proteínas sem ribossomos',
      'impedir qualquer mutação natural',
    ],
  },
  13: {
    texto:
      'A política do "café com leite", característica da Primeira República (1889-1930), referia-se:',
    alts: [
      'à industrialização do Nordeste',
      'ao fim da escravidão no Brasil',
      'à criação da Consolidação das Leis do Trabalho',
      'à alternância de poder entre as oligarquias de São Paulo e Minas Gerais',
      'ao incentivo à imigração asiática',
    ],
  },
  14: {
    texto:
      'A Revolta da Vacina (1904), no Rio de Janeiro, teve entre suas causas:',
    alts: [
      'a proibição do voto feminino',
      'a abolição da monarquia',
      'a obrigatoriedade da vacinação e as reformas urbanas autoritárias',
      'o aumento do preço do café',
      'a entrada do Brasil na Primeira Guerra',
    ],
  },
  15: {
    texto:
      'A Constituição de 1988 ficou conhecida como "Constituição Cidadã" principalmente por:',
    alts: [
      'restabelecer o Poder Moderador',
      'instituir o voto censitário',
      'criar o bipartidarismo',
      'manter os Atos Institucionais',
      'ampliar direitos sociais e garantias individuais após a ditadura',
    ],
  },
};

export function mockQuestao(id: string) {
  const questao = QUESTOES_MOCK.find((x) => x.questaoId === id);
  if (!questao) return null;
  const t = TEXTOS[questao.numero];
  return {
    _id: questao.questaoId,
    textoQuestao: t.texto,
    pergunta: '',
    textoAlternativaA: t.alts[0],
    textoAlternativaB: t.alts[1],
    textoAlternativaC: t.alts[2],
    textoAlternativaD: t.alts[3],
    textoAlternativaE: t.alts[4],
    alternativa: questao.gabarito,
    contentFormat: 'plain',
  };
}
