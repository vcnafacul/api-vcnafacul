import { Injectable } from '@nestjs/common';
import { InjectEntityManager } from '@nestjs/typeorm';
import { BaseRepository } from 'src/shared/modules/base/base.repository';
import { EntityManager, In, IsNull, LessThanOrEqual, MoreThan } from 'typeorm';
import { EventoSimuladoInscricao } from './evento-simulado-inscricao.entity';
import {
  EventoSimuladoProva,
  SimuladoDaProvaDoEvento,
} from './evento-simulado-prova.entity';
import { EventoSimulado } from './evento-simulado.entity';

export type ProvaNova = {
  provaId: string;
  nomeDaProva: string;
  simulados: SimuladoDaProvaDoEvento[];
};

/**
 * ⚠️ `deletedAt` do `BaseEntity` é coluna comum, não `@DeleteDateColumn`: o
 * TypeORM NÃO filtra sozinho. Toda consulta daqui põe `deletedAt: IsNull()`.
 */
@Injectable()
export class EventoSimuladoRepository extends BaseRepository<EventoSimulado> {
  constructor(
    @InjectEntityManager()
    protected readonly _entityManager: EntityManager,
  ) {
    super(_entityManager.getRepository(EventoSimulado));
  }

  findDoCursinho(partnerPrepCourseId: string) {
    return this.repository.find({
      where: { partnerPrepCourseId, deletedAt: IsNull() },
      relations: { provas: true },
      order: { inscricoesDe: 'DESC', provas: { ordem: 'ASC' } },
    });
  }

  findUmDoCursinho(id: string, partnerPrepCourseId: string) {
    return this.repository.findOne({
      where: { id, partnerPrepCourseId, deletedAt: IsNull() },
      relations: { provas: true },
      order: { provas: { ordem: 'ASC' } },
    });
  }

  /** `{ provaId → quantos inscritos }` de cada evento pedido. */
  async inscritosPorProva(
    eventoIds: string[],
  ): Promise<Map<string, Map<string, number>>> {
    const out = new Map<string, Map<string, number>>();
    if (!eventoIds.length) return out;
    const linhas = await this._entityManager
      .getRepository(EventoSimuladoInscricao)
      .createQueryBuilder('i')
      .select('i.evento_id', 'eventoId')
      .addSelect('i.prova_id', 'provaId')
      .addSelect('COUNT(*)', 'total')
      .where('i.evento_id IN (:...eventoIds)', { eventoIds })
      .groupBy('i.evento_id')
      .addGroupBy('i.prova_id')
      .getRawMany<{ eventoId: string; provaId: string; total: string }>();
    for (const l of linhas) {
      if (!out.has(l.eventoId)) out.set(l.eventoId, new Map());
      out.get(l.eventoId).set(l.provaId, Number(l.total));
    }
    return out;
  }

  /**
   * `{ simuladoId → quantos inscritos }` de cada evento pedido (tickets/039).
   * Inscrições de antes, sem simulado, não entram.
   */
  async inscritosPorSimulado(
    eventoIds: string[],
  ): Promise<Map<string, Map<string, number>>> {
    const out = new Map<string, Map<string, number>>();
    if (!eventoIds.length) return out;
    const linhas = await this._entityManager
      .getRepository(EventoSimuladoInscricao)
      .createQueryBuilder('i')
      .select('i.evento_id', 'eventoId')
      .addSelect('i.simulado_id', 'simuladoId')
      .addSelect('COUNT(*)', 'total')
      .where('i.evento_id IN (:...eventoIds)', { eventoIds })
      .andWhere('i.simulado_id IS NOT NULL')
      .groupBy('i.evento_id')
      .addGroupBy('i.simulado_id')
      .getRawMany<{ eventoId: string; simuladoId: string; total: string }>();
    for (const l of linhas) {
      if (!out.has(l.eventoId)) out.set(l.eventoId, new Map());
      out.get(l.eventoId).set(l.simuladoId, Number(l.total));
    }
    return out;
  }

  /** Grava o evento e SUBSTITUI as provas, numa transação. */
  async salvarComProvas(
    evento: Partial<EventoSimulado>,
    provas: ProvaNova[],
  ): Promise<string> {
    return this._entityManager.transaction(async (m) => {
      const salvo = await m.save(EventoSimulado, evento);
      await m.delete(EventoSimuladoProva, { eventoId: salvo.id });
      await m.insert(
        EventoSimuladoProva,
        provas.map((p, ordem) => ({ ...p, ordem, eventoId: salvo.id })),
      );
      return salvo.id;
    });
  }

  /** Completa os simulados de uma prova de evento salvo antes da 039. */
  async completarSimulados(
    id: string,
    simulados: SimuladoDaProvaDoEvento[],
  ): Promise<void> {
    await this._entityManager
      .getRepository(EventoSimuladoProva)
      .update({ id }, { simulados });
  }

  // ---- aluno (card 03) ----

  /** Eventos DENTRO da janela, dos cursinhos pedidos, com o nome do cursinho. */
  findAbertosDosCursinhos(cursinhoIds: string[], agora = new Date()) {
    if (!cursinhoIds.length) return Promise.resolve([]);
    return this.repository.find({
      where: {
        partnerPrepCourseId: In(cursinhoIds),
        deletedAt: IsNull(),
        inscricoesDe: LessThanOrEqual(agora),
        inscricoesAte: MoreThan(agora),
      },
      relations: { provas: true, partnerPrepCourse: { geo: true } },
      order: { inscricoesAte: 'ASC', provas: { ordem: 'ASC' } },
    });
  }

  /** O evento, se estiver dentro da janela e não excluído. */
  findAberto(id: string, agora = new Date()) {
    return this.repository.findOne({
      where: {
        id,
        deletedAt: IsNull(),
        inscricoesDe: LessThanOrEqual(agora),
        inscricoesAte: MoreThan(agora),
      },
      relations: { provas: true, partnerPrepCourse: { geo: true } },
      order: { provas: { ordem: 'ASC' } },
    });
  }

  private get inscricoes() {
    return this._entityManager.getRepository(EventoSimuladoInscricao);
  }

  inscricoesDoAluno(eventoIds: string[], userId: string) {
    if (!eventoIds.length) return Promise.resolve([]);
    return this.inscricoes.find({ where: { eventoId: In(eventoIds), userId } });
  }

  inscricaoDo(eventoId: string, userId: string) {
    return this.inscricoes.findOne({ where: { eventoId, userId } });
  }

  async inserirInscricao(
    eventoId: string,
    userId: string,
    provaId: string,
    simuladoId: string | null,
  ) {
    await this.inscricoes.insert({ eventoId, userId, provaId, simuladoId });
  }

  async trocarProva(
    inscricaoId: string,
    provaId: string,
    simuladoId: string | null,
  ) {
    await this.inscricoes.update({ id: inscricaoId }, { provaId, simuladoId });
  }

  async apagarInscricao(eventoId: string, userId: string) {
    await this.inscricoes.delete({ eventoId, userId });
  }

  // ---- push de abertura (card 04) ----

  /** Abertos, não excluídos e ainda sem aviso. */
  findParaAvisar(agora = new Date()) {
    return this.repository.find({
      where: {
        deletedAt: IsNull(),
        avisoAberturaEnviadoEm: IsNull(),
        inscricoesDe: LessThanOrEqual(agora),
        inscricoesAte: MoreThan(agora),
      },
      relations: { partnerPrepCourse: { geo: true } },
    });
  }

  /**
   * ⚠️ Reserva atômica: só UM chamador consegue marcar (`affected = 1`) — duas
   * rodadas ou duas instâncias nunca mandam o aviso duas vezes.
   */
  async reservarAviso(id: string, agora = new Date()): Promise<boolean> {
    const r = await this.repository.update(
      { id, avisoAberturaEnviadoEm: IsNull() },
      { avisoAberturaEnviadoEm: agora },
    );
    return r.affected === 1;
  }

  // ---- engajamento (card 05) ----

  inscricoesDoEvento(eventoId: string) {
    return this.inscricoes.find({ where: { eventoId } });
  }

  /**
   * Nome de exibição (social, se o aluno usa) de cada usuário pedido.
   *
   * tickets/068: o nome vem da matrícula do aluno **neste cursinho** (a mais
   * recente, se ele teve mais de uma), não do perfil global — é o que o
   * cursinho corrige. Quem não tem matrícula no cursinho (fez o simulado sem
   * estar matriculado) fica com o nome do perfil.
   */
  async nomesDosUsuarios(
    userIds: string[],
    cursinhoId: string,
  ): Promise<Map<string, string>> {
    if (!userIds.length) return new Map();
    const daMatricula = await this._entityManager
      .createQueryBuilder()
      .select('sc.user_id', 'id')
      .addSelect(
        "CONCAT(IF(sc.use_social_name = 1 AND sc.social_name IS NOT NULL, sc.social_name, sc.first_name), ' ', sc.last_name)",
        'nome',
      )
      .from('student_course', 'sc')
      .where('sc.user_id IN (:...userIds)', { userIds })
      .andWhere('sc.partner_prep_course_id = :cursinhoId', { cursinhoId })
      .andWhere('sc.deleted_at IS NULL')
      // a mais recente por último: o Map fica com ela
      .orderBy('sc.created_at', 'ASC')
      .getRawMany<{ id: string; nome: string }>();
    const nomes = new Map(daMatricula.map((l) => [l.id, l.nome]));

    const semMatricula = userIds.filter((id) => !nomes.has(id));
    if (semMatricula.length) {
      const doPerfil = await this._entityManager
        .createQueryBuilder()
        .select('u.id', 'id')
        .addSelect(
          "CONCAT(IF(u.useSocialName = 1 AND u.socialName IS NOT NULL, u.socialName, u.firstName), ' ', u.lastName)",
          'nome',
        )
        .from('users', 'u')
        .where('u.id IN (:...semMatricula)', { semMatricula })
        .getRawMany<{ id: string; nome: string }>();
      doPerfil.forEach((l) => nomes.set(l.id, l.nome));
    }
    return nomes;
  }

  async excluir(id: string): Promise<void> {
    await this.repository.update({ id }, { deletedAt: new Date() });
  }
}
