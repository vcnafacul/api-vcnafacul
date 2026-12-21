import { ForbiddenException, Injectable } from '@nestjs/common';
import { ClassRepository } from 'src/modules/prepCourse/class/class.repository';
import { StudentCourse } from 'src/modules/prepCourse/studentCourse/student-course.entity';
import { StudentCourseRepository } from 'src/modules/prepCourse/studentCourse/student-course.repository';
import { StatusApplication } from 'src/modules/prepCourse/studentCourse/enums/stastusApplication';
import { CursinhoResolverService } from '../prova/cursinho/cursinho-resolver.service';
import { DetalheDoEstudanteDtoOutput } from './dtos/detalhe-do-estudante.dto.output';
import { SerieDoEstudanteDtoOutput } from './dtos/serie-do-estudante.dto.output';
import { QuestoesDoRelatorioDtoOutput } from './dtos/questoes-do-relatorio.dto.output';
import {
  QuestoesDaProvaDtoOutput,
  RelatorioDaProvaDtoOutput,
  SimuladoDoRelatorioDtoOutput,
} from './dtos/relatorio-da-prova.dto.output';
import {
  LinhaDoRelatorioDtoOutput,
  MateriaDoEstudanteDtoOutput,
  MediaPorMateriaDtoOutput,
  RelatorioDtoOutput,
} from './dtos/relatorio.dto.output';
import { SimuladosComCartaoDtoOutput } from './dtos/simulados-com-cartao.dto.output';
import { RelatorioHttpService } from './relatorio-http.service';

interface LinhaDoMs {
  usuario: string;
  /** De qual simulado é o cartão (tickets/034). Ausente no ms antigo. */
  simuladoId?: string;
  historicoId?: string;
  status?: string;
  cartaoCode?: string;
  questoesRespondidas?: number;
  aproveitamentoGeral?: number;
  acertos?: number;
  aproveitamentoPorMateria?: MateriaDoEstudanteDtoOutput[];
  falha?: Record<string, unknown>;
  /** tickets/042, card 13: nota gravada antes da última anulação. */
  divergente?: boolean;
  totalConsiderado?: number;
}

/**
 * tickets/042, card 14: 1 pedido de recálculo por recorte a cada 30 s. O ms já
 * deduplica (um job ativo por recorte); isto só evita martelar. Em memória: o
 * pior caso com duas instâncias é um pedido a mais, que o ms absorve.
 */
export const INTERVALO_DO_PEDIDO_MS = 30_000;
const ultimoPedido = new Map<string, number>();

/**
 * Um estudante por usuário (tickets/036).
 *
 * ⚠️ O usuário pode ter vários `student_course` no mesmo cursinho (um por
 * inscrição): sem isto, o mesmo cartão sairia numa linha por registro. Fica o
 * mais representativo — matriculado, depois com número de matrícula, depois
 * com turma, depois o mais recente.
 */
function umPorUsuario(estudantes: StudentCourse[]): StudentCourse[] {
  const peso = (e: StudentCourse) =>
    (e.applicationStatus === StatusApplication.Enrolled ? 4 : 0) +
    (e.cod_enrolled ? 2 : 0) +
    (e.class ? 1 : 0);
  const escolhido = new Map<string, StudentCourse>();
  for (const e of estudantes) {
    const atual = escolhido.get(e.userId);
    if (
      !atual ||
      peso(e) > peso(atual) ||
      (peso(e) === peso(atual) &&
        new Date(e.updatedAt ?? 0) > new Date(atual.updatedAt ?? 0))
    ) {
      escolhido.set(e.userId, e);
    }
  }
  return [...escolhido.values()];
}

/** O que o `montarRelatorio` precisa do ms, venha do simulado ou da prova. */
interface DoMs {
  linhas: LinhaDoMs[];
  totalEstudantesComCartaoNoCursinho: number;
  totalDeQuestoes: number;
  /** O nome do simulado, ou o da prova — o título do relatório. */
  titulo: string | null;
  ultimoCartaoEm: string | null;
  /** tickets/042, card 13 — repassados do ms. Ausentes no ms antigo. */
  totalConsiderado?: number;
  anuladas?: { numero: number; motivo: string; justificativa: string }[];
  anulacao?: {
    divergentes: number;
    /** Card 20: o que voltou a valer (desanulado). */
    desanuladas?: number[];
    jobAtivo: unknown | null;
  };
}

type DoMsDoSimulado = Omit<DoMs, 'titulo'> & { simuladoNome: string | null };

type DoMsDaProva = Omit<DoMs, 'titulo'> & {
  provaNome: string | null;
  simulados?: SimuladoDoRelatorioDtoOutput[];
  mesmasQuestoes?: boolean;
};

/**
 * A nota da turma em cada matéria, com a base de cada uma.
 *
 * ⚠️ **O denominador é por matéria, e não `comLeituraConcluida`.** Quem não
 * teve questão de Química lida no cartão não tem Química no `materias[]`:
 * somar tudo e dividir pelo total de estudantes faria a turma parecer pior em
 * QUALQUER área que alguém não respondeu — e o coordenador mandaria reforçar a
 * matéria errada.
 *
 * ⚠️ **A `base` sai junto, sempre.** "42% em Química" sobre 3 alunos é
 * verdadeiro e inútil sem o "de 3". Mesmo princípio do `indiceDeDificuldade`
 * da aba de questões, que já faz o certo.
 *
 * ⚠️ Ordena por nome, e não pela ordem de chegada: duas turmas com as mesmas
 * matérias precisam desenhar o gráfico na mesma ordem, senão comparar duas
 * telas lado a lado vira quebra-cabeça.
 *
 * ⚠️ Devolve `undefined`, nunca `[]` — ver o docblock do campo no DTO.
 */
function mediaPorMateria(
  linhas: LinhaDoRelatorioDtoOutput[],
): MediaPorMateriaDtoOutput[] | undefined {
  const acc = new Map<string, { nome: string; soma: number; base: number }>();

  for (const linha of linhas) {
    for (const materia of linha.aproveitamentoPorMateria ?? []) {
      const atual = acc.get(materia.id) ?? {
        nome: materia.nome,
        soma: 0,
        base: 0,
      };
      atual.soma += materia.aproveitamento;
      atual.base += 1;
      acc.set(materia.id, atual);
    }
  }

  if (acc.size === 0) return undefined;

  return Array.from(acc, ([id, m]) => ({
    id,
    nome: m.nome,
    media: m.soma / m.base,
    base: m.base,
  })).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
}

@Injectable()
export class RelatorioService {
  constructor(
    private readonly http: RelatorioHttpService,
    private readonly studentCourseRepository: StudentCourseRepository,
    private readonly classRepository: ClassRepository,
    private readonly cursinhoResolver: CursinhoResolverService,
  ) {}

  async consultar(
    colaboradorUserId: string,
    simuladoId: string,
    turmaId?: string,
  ): Promise<RelatorioDtoOutput> {
    const { linhas, resumo } = await this.montarRelatorio(
      colaboradorUserId,
      turmaId,
      async (cursinhoId, usuarios) => {
        const doMs = (await this.http.buscarLinhas(
          simuladoId,
          cursinhoId,
          usuarios,
        )) as DoMsDoSimulado;
        return { ...doMs, titulo: doMs.simuladoNome };
      },
    );
    return { linhas, resumo };
  }

  /**
   * O relatório de uma PROVA — o agregado dos simulados dela (tickets/034).
   *
   * ⚠️ **Mesmo caminho do `consultar`** (`montarRelatorio`): estudantes do
   * MySQL primeiro, left join com as linhas do ms. O que muda é só de onde as
   * linhas vêm e o que o resumo carrega a mais.
   *
   * ⚠️ `resumo.simuladoNome` leva o nome da PROVA: é o título do relatório, e é
   * o campo que a tela já usa para isso.
   */
  async consultarProva(
    colaboradorUserId: string,
    provaId: string,
    turmaId?: string,
  ): Promise<RelatorioDaProvaDtoOutput> {
    let extras: {
      simulados: SimuladoDoRelatorioDtoOutput[];
      mesmasQuestoes: boolean;
    } = { simulados: [], mesmasQuestoes: true };

    const { linhas, resumo } = await this.montarRelatorio(
      colaboradorUserId,
      turmaId,
      async (cursinhoId, usuarios) => {
        const doMs = (await this.http.buscarLinhasDaProva(
          provaId,
          cursinhoId,
          usuarios,
        )) as DoMsDaProva;
        extras = {
          simulados: doMs.simulados ?? [],
          mesmasQuestoes: doMs.mesmasQuestoes ?? true,
        };
        return { ...doMs, titulo: doMs.provaNome };
      },
    );
    return { linhas, resumo: { ...resumo, ...extras } };
  }

  /**
   * O miolo comum ao relatório do simulado e ao da prova.
   *
   * ⚠️ **Uma linha por APLICAÇÃO** (tickets/034, card 00): o estudante com
   * cartão em dois simulados da prova sai em duas linhas, cada uma com o seu
   * `simuladoId`; quem não enviou nenhum sai em uma. Antes o join era um
   * `Map<usuario, linha>` — com dois cartões, um deles sumia calado. No
   * relatório do simulado nada muda: o ms devolve no máximo uma linha por
   * estudante (único em `{simulado, cursinhoId, usuario}`).
   */
  private async montarRelatorio(
    colaboradorUserId: string,
    turmaId: string | undefined,
    buscar: (cursinhoId: string, usuarios?: string[]) => Promise<DoMs>,
  ): Promise<RelatorioDtoOutput> {
    const { cursinhoId, turmaNome } = await this.resolverEscopoComNome(
      colaboradorUserId,
      turmaId,
    );

    /*
      ⚠️ **Os estudantes vêm PRIMEIRO, e o ms é consultado com a lista deles.**

      Antes as duas consultas iam em paralelo e cada lado tinha uma noção
      diferente de turma: o MySQL sabia a ATUAL, e o ms filtrava por um
      `turmaId` gravado na junção no momento do upload, que nunca é atualizado.
      Quem entrou na turma depois de enviar o cartão vinha do MySQL (aparecia na
      lista) mas era filtrado fora no ms — e a linha saía com
      `enviouCartao: false`. A tela AFIRMAVA que a pessoa não enviou. Card 18.

      O custo é uma consulta em série em vez de paralela; o ganho é as duas
      metades falarem da mesma turma.
    */
    const matriculados = umPorUsuario(
      await this.studentCourseRepository.findEnrolledForRelatorio(
        cursinhoId,
        turmaId,
      ),
    );

    /*
      ⚠️ `undefined` sem recorte de turma, e NÃO a lista completa: o relatório
      do cursinho inteiro pede tudo, e mandar centenas de ids só para dizer
      "todos" faria o corpo crescer sem necessidade. Com turma, a lista é o
      recorte — e se ela estiver vazia, não há o que perguntar ao ms.

      ⚠️ **A turma inclui quem SAIU dela** (tickets/036): o cartão enviado vale
      para sempre, e quem cancelou ou teve a matrícula encerrada continua com a
      turma no registro. Pedir ao ms só os matriculados de hoje fazia o cartão
      dele sumir do relatório.
    */
    const usuariosDoRecorte = await this.usuariosDoRecorte(cursinhoId, turmaId);

    const doMs: DoMs =
      usuariosDoRecorte !== undefined && usuariosDoRecorte.length === 0
        ? {
            linhas: [],
            totalEstudantesComCartaoNoCursinho: 0,
            totalDeQuestoes: 0,
            /*
              ⚠️ Turma sem ninguém matriculado não chega a perguntar ao ms — é
              a guarda que evita mandar `[]` e receber 400 —, então não há nome
              para trazer.

              ⚠️ **`null` aqui NÃO significa "simulado removido"**, e a tela tem
              de distinguir os dois: com `totalNoRecorte === 0` ela mostra o
              vazio, sem cabeçalho de identificação nenhum. Tratar este `null`
              como remoção faria a tela afirmar que o simulado sumiu quando o
              que está vazio é a turma.
            */
            titulo: null,
            ultimoCartaoEm: null,
          }
        : await buscar(cursinhoId, usuariosDoRecorte);

    const porUsuario = new Map<string, LinhaDoMs[]>();
    for (const l of doMs.linhas) {
      porUsuario.set(l.usuario, [...(porUsuario.get(l.usuario) ?? []), l]);
    }

    /*
      ⚠️ **Quem enviou o cartão aparece, matriculado ou não** (tickets/036). A
      regra de só listar matriculados vale para ENVIAR o cartão; depois de
      enviado, o relatório é registro histórico — e voltar a ele daqui a um ano
      tem de mostrar quem fez e como foi.

      Os matriculados de hoje entram todos (é deles o "não enviou"); os demais
      só se tiverem cartão, hidratados do MySQL em qualquer status.
    */
    const jaListados = new Set(matriculados.map((e) => e.userId));
    const exMatriculados = umPorUsuario(
      await this.studentCourseRepository.findPorUsuariosParaRelatorio(
        cursinhoId,
        [...porUsuario.keys()].filter((u) => !jaListados.has(u)),
      ),
    );
    const estudantes = [...matriculados, ...exMatriculados];
    const usuariosListados = new Set(estudantes.map((e) => e.userId));

    // A lista parte dos ESTUDANTES: quem não enviou some se partir das linhas,
    // e saber quem falta é metade do valor do relatório para quem coordena.
    const linhas = estudantes.flatMap((e) => {
      const doEstudante = porUsuario.get(e.userId);
      return doEstudante
        ? doEstudante.map((l) => this.montarLinha(e, l))
        : [this.montarLinha(e)];
    });

    // ⚠️ Gate no STATUS, não só na presença da nota. O `marcarFalha` do ms não
    // limpa `aproveitamento`, então um cartão que leu bem e depois falhou no
    // reprocessamento continua carregando a nota velha. A aba de questões
    // filtra por `status: completed` no ms — inferir pela nota aqui faria as
    // duas metades da mesma tela discordarem.
    //
    // Literal, não enum: `HistoricoStatus` vive só no repo do ms-simulado,
    // que não é importável daqui (repositório separado).
    const comLeitura = linhas.filter(
      (l) =>
        l.status === 'completed' && typeof l.aproveitamentoGeral === 'number',
    );

    return {
      linhas,
      resumo: {
        // ⚠️ ESTUDANTES, não linhas: com a linha por aplicação (tickets/034)
        // o mesmo estudante pode ocupar duas.
        totalNoRecorte: estudantes.length,
        comLeituraConcluida: comLeitura.length,
        // null, não zero: zero é uma nota, ausência de leitura não é
        aproveitamentoGeral: comLeitura.length
          ? comLeitura.reduce((s, l) => s + l.aproveitamentoGeral!, 0) /
            comLeitura.length
          : null,
        aproveitamentoPorMateria: mediaPorMateria(comLeitura),
        totalEstudantesComCartaoNoCursinho:
          doMs.totalEstudantesComCartaoNoCursinho,
        /*
          ⚠️ **Fica no resumo, e não em cada linha**: é propriedade do
          SIMULADO, não do estudante — repeti-lo em 500 linhas seria dizer 500
          vezes a mesma coisa e abriria a porta para duas discordarem.

          ⚠️ `?? 0` para o ms antigo: sem o card 08 do outro lado o campo chega
          `undefined`, e a tela mostra só o percentual em vez de "61/undefined".
        */
        totalDeQuestoes: doMs.totalDeQuestoes ?? 0,
        /*
          tickets/042: a base da análise e o aviso de relatório desatualizado.
          Repassados; ms antigo → o total e nada anulado.
        */
        totalConsiderado: doMs.totalConsiderado ?? doMs.totalDeQuestoes ?? 0,
        anuladas: doMs.anuladas ?? [],
        anulacao: doMs.anulacao ?? { divergentes: 0, jobAtivo: null },
        // ⚠️ Repassados do ms — `null` quando o simulado foi apagado.
        simuladoNome: doMs.titulo ?? null,
        ultimoCartaoEm: doMs.ultimoCartaoEm ?? null,
        /*
          ⚠️ **O nome da TURMA só a api sabe** — o ms guarda o `turmaId` na
          junção mas não conhece o MySQL. Vem do mesmo objeto que o 403 já
          busca, sem consulta nova.

          ⚠️ `null` no relatório do cursinho inteiro, e a tela usa isso para
          não escrever um recorte que não existe.
        */
        turmaNome,
        /*
          ⚠️ Cartões sem NENHUM estudante no cursinho (registro apagado): contados,
          nunca listados. Quem só deixou de estar matriculado agora é listado
          (tickets/036) e não entra aqui.
        */
        linhasSemEstudanteAtivo: doMs.linhas.filter(
          (l) => !usuariosListados.has(l.usuario),
        ).length,
      },
    };
  }

  /**
   * O agregado por questão não tem dado de estudante — mas o RECORTE tem.
   *
   * ⚠️ **Deixou de ser proxy puro** (card 18): o ms não pode mais resolver a
   * turma sozinho, porque o `turmaId` da junção é foto do upload. Quem sabe
   * quem está na turma hoje é o MySQL, aqui.
   */
  async consultarQuestoes(
    colaboradorUserId: string,
    simuladoId: string,
    turmaId?: string,
  ): Promise<QuestoesDoRelatorioDtoOutput> {
    const cursinhoId = await this.resolverEscopo(colaboradorUserId, turmaId);
    const usuarios = await this.usuariosDoRecorte(cursinhoId, turmaId);

    // turma sem ninguém: não há o que agregar, e mandar `[]` ao ms é recusado
    if (usuarios !== undefined && usuarios.length === 0) {
      return { questoes: [] } as QuestoesDoRelatorioDtoOutput;
    }

    return this.http.buscarQuestoes(
      simuladoId,
      cursinhoId,
      usuarios,
    ) as Promise<QuestoesDoRelatorioDtoOutput>;
  }

  /**
   * A aba Questões da prova (tickets/034): mesmo recorte do `consultarQuestoes`,
   * com o agregado somando os simulados da prova.
   */
  async consultarQuestoesDaProva(
    colaboradorUserId: string,
    provaId: string,
    turmaId?: string,
  ): Promise<QuestoesDaProvaDtoOutput> {
    const cursinhoId = await this.resolverEscopo(colaboradorUserId, turmaId);
    const usuarios = await this.usuariosDoRecorte(cursinhoId, turmaId);

    if (usuarios !== undefined && usuarios.length === 0) {
      return { questoes: [], mesmasQuestoes: true };
    }

    return this.http.buscarQuestoesDaProva(
      provaId,
      cursinhoId,
      usuarios,
    ) as Promise<QuestoesDaProvaDtoOutput>;
  }

  /**
   * Os `userId` do recorte, ou `undefined` para o cursinho inteiro.
   *
   * ⚠️ A lista é a turma **ATUAL**, lida do MySQL a cada consulta. É esta
   * releitura que corrige o card 18 — nenhum valor é guardado em lugar nenhum
   * para envelhecer.
   *
   * ⚠️ **Em qualquer status** (tickets/036): quem cancelou ou encerrou a
   * matrícula continua na turma, e o cartão dele continua valendo — no
   * relatório, na aba de questões e na lista de simulados com cartão.
   */
  private async usuariosDoRecorte(
    cursinhoId: string,
    turmaId?: string,
  ): Promise<string[] | undefined> {
    if (turmaId === undefined) return undefined;
    return this.studentCourseRepository.findUsuariosDaTurmaParaRelatorio(
      cursinhoId,
      turmaId,
    );
  }

  /**
   * Proxy puro: nenhuma hidratação. Esta rota devolve simulados, não pessoas,
   * então o MySQL não entra. O `resolverEscopo` é o MESMO do relatório — é
   * ele que resolve o cursinho pelo JWT e recusa turma de outro cursinho.
   */
  async listarSimulados(
    colaboradorUserId: string,
    turmaId?: string,
  ): Promise<SimuladosComCartaoDtoOutput> {
    const cursinhoId = await this.resolverEscopo(colaboradorUserId, turmaId);
    const usuarios = await this.usuariosDoRecorte(cursinhoId, turmaId);

    // turma sem ninguém matriculado: nenhum simulado tem cartão dela
    if (usuarios !== undefined && usuarios.length === 0) {
      return { simulados: [] } as SimuladosComCartaoDtoOutput;
    }

    return this.http.buscarSimulados(
      cursinhoId,
      usuarios,
    ) as Promise<SimuladosComCartaoDtoOutput>;
  }

  /**
   * A série de aplicações de um estudante — "o Pedro melhorou?" (card 17).
   *
   * ⚠️ **`turmaId` entra no `resolverEscopo`, e não é detalhe:** ele é o que
   * define contra quem o aluno é comparado. A média de cada ponto é a do
   * RECORTE — comparar-se com a turma e comparar-se com o cursinho inteiro são
   * perguntas diferentes, e quem abre a série a partir da turma quer a primeira.
   *
   * ⚠️ E o 403 do `resolverEscopo` continua valendo: pedir a série de um aluno
   * usando uma turma que não é sua recusa, em vez de devolver vazio.
   */
  async serieDoEstudante(
    colaboradorUserId: string,
    userId: string,
    turmaId?: string,
  ): Promise<SerieDoEstudanteDtoOutput> {
    const cursinhoId = await this.resolverEscopo(colaboradorUserId, turmaId);
    return this.http.buscarSerieDoEstudante(
      userId,
      cursinhoId,
      turmaId,
    ) as Promise<SerieDoEstudanteDtoOutput>;
  }

  /**
   * Proxy puro. O `resolverEscopo` é o MESMO do relatório — sem turma, porque
   * o estudante já é identificado e o `cursinhoId` do JWT é o gate.
   *
   * O nome do estudante não é buscado aqui: a tela que abre o detalhe já o tem
   * na linha que foi clicada, e o MySQL repetiria o que está em mãos.
   */
  async consultarDetalhe(
    colaboradorUserId: string,
    simuladoId: string,
    userId: string,
  ): Promise<DetalheDoEstudanteDtoOutput> {
    const cursinhoId = await this.resolverEscopo(colaboradorUserId);
    return this.http.buscarDetalheDoEstudante(
      simuladoId,
      userId,
      cursinhoId,
    ) as Promise<DetalheDoEstudanteDtoOutput>;
  }

  /**
   * O cursinho vem SEMPRE do JWT, nunca da URL.
   *
   * ⚠️ O 403 da turma não é contra vazamento — a consulta de estudantes já é
   * escopada no cursinho, então aluno de fora nunca volta. É honestidade: sem
   * ele, pedir uma turma que não é sua devolve lista **vazia**, indistinguível
   * de "turma sua, ninguém matriculado".
   */
  private async resolverEscopo(
    colaboradorUserId: string,
    turmaId?: string,
  ): Promise<string> {
    const { cursinhoId } = await this.resolverEscopoComNome(
      colaboradorUserId,
      turmaId,
    );
    return cursinhoId;
  }

  /**
   * Igual ao `resolverEscopo`, e devolve também o NOME da turma.
   *
   * ⚠️ **Sem consulta nova**: a turma já é buscada aqui para o 403, e o nome
   * vem no mesmo objeto. O card 18 precisa dele para o cabeçalho dizer qual é o
   * recorte — hoje a única pista de que `?turma=` está ativo é a coluna `Turma`
   * **desaparecer**, um sinal por ausência que ninguém lê.
   */
  private async resolverEscopoComNome(
    colaboradorUserId: string,
    turmaId?: string,
  ): Promise<{ cursinhoId: string; turmaNome: string | null }> {
    const cursinhoId =
      await this.cursinhoResolver.resolveCursinhoIdByUserId(colaboradorUserId);

    if (turmaId === undefined) return { cursinhoId, turmaNome: null };

    const turma = await this.classRepository.findOneByIdWithPartner(turmaId);
    if (!turma || turma.partnerPrepCourse?.id !== cursinhoId) {
      throw new ForbiddenException('turma não pertence ao seu cursinho');
    }

    return { cursinhoId, turmaNome: turma.name ?? null };
  }

  private montarLinha(
    e: StudentCourse,
    doMs?: LinhaDoMs,
  ): LinhaDoRelatorioDtoOutput {
    // tickets/068: nome da matrícula, não do perfil global.
    const nome =
      e.useSocialName && e.socialName
        ? e.socialName
        : `${e.firstName ?? ''} ${e.lastName ?? ''}`.trim();

    return {
      usuario: e.userId,
      nome,
      matricula: e.cod_enrolled,
      turmaId: e.class?.id ?? null,
      turmaNome: e.class?.name ?? null,
      enviouCartao: doMs !== undefined,
      // tickets/036: a tela marca quem não está mais matriculado.
      situacaoDaMatricula: e.applicationStatus,
      simuladoId: doMs?.simuladoId,
      historicoId: doMs?.historicoId,
      status: doMs?.status,
      cartaoCode: doMs?.cartaoCode,
      questoesRespondidas: doMs?.questoesRespondidas,
      aproveitamentoGeral: doMs?.aproveitamentoGeral,
      // ⚠️ Repassado, nunca recalculado — o ms conta; a api não refaz nota.
      acertos: doMs?.acertos,
      // ⚠️ Repassado cru, nunca recalculado: o ms é a fonte da nota — ver o
      // docblock do campo no DTO.
      aproveitamentoPorMateria: doMs?.aproveitamentoPorMateria,
      falha: doMs?.falha,
      // tickets/042, card 13.
      divergente: doMs?.divergente,
      totalConsiderado: doMs?.totalConsiderado,
    };
  }

  /**
   * tickets/042, card 14: o estado do recálculo por anulação do relatório
   * (divergentes, anulações, job). Mesmo escopo do relatório: o cursinho vem
   * do JWT, nunca do corpo.
   */
  async consultarRecalculo(
    colaboradorUserId: string,
    alvo: 'relatorio-simulado' | 'relatorio-prova',
    id: string,
  ) {
    const cursinhoId = await this.resolverEscopo(colaboradorUserId);
    return this.http.consultarRecalculo(alvo, id, cursinhoId);
  }

  async pedirRecalculo(
    colaboradorUserId: string,
    alvo: 'relatorio-simulado' | 'relatorio-prova',
    id: string,
    agora = Date.now(),
  ) {
    const cursinhoId = await this.resolverEscopo(colaboradorUserId);
    const chave = `${cursinhoId}:${alvo}:${id}`;
    const antes = ultimoPedido.get(chave);
    if (antes !== undefined && agora - antes < INTERVALO_DO_PEDIDO_MS) {
      // Repetido no intervalo: devolve o estado, sem pedir de novo ao ms.
      const estado = (await this.http.consultarRecalculo(
        alvo,
        id,
        cursinhoId,
      )) as {
        jobAtivo?: unknown;
      };
      return {
        criado: false,
        job: estado?.jobAtivo ?? null,
        mensagem: 'Pedido repetido: aguarde alguns segundos.',
      };
    }
    ultimoPedido.set(chave, agora);
    return this.http.pedirRecalculo(alvo, id, cursinhoId, colaboradorUserId);
  }
}
