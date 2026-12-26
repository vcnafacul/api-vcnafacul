import { Injectable } from '@nestjs/common';
import { InjectEntityManager } from '@nestjs/typeorm';
import { AuditLog } from 'src/modules/audit-log/audit-log.entity';
import { Permissions } from 'src/modules/role/permissions/permissions';
import { BaseRepository } from 'src/shared/modules/base/base.repository';
import { GetAllWhereInput } from 'src/shared/modules/base/interfaces/get-all.input';
import { GetAllOutput } from 'src/shared/modules/base/interfaces/get-all.output';
import { EntityManager } from 'typeorm';
import { PartnerPrepCourse } from '../partnerPrepCourse/partner-prep-course.entity';
import { Role } from 'src/modules/role/role.entity';
import { gravarPerfisNoEscopo } from 'src/modules/user/perfis';
import { User } from 'src/modules/user/user.entity';
import { maskPhone } from 'src/utils/maskPhone';
import { Collaborator } from './collaborator.entity';
import {
  DadosPessoaisDoColaborador,
  nomeDoColaborador,
} from './dados-pessoais';

/** Nome de exibição e telefone; `null` se a conta não existe. */
export type ContatoDoColaborador = { name: string; phone: string } | null;

type LinhaDeContato = {
  userId: string;
  firstName: string;
  lastName: string;
  socialName: string | null;
  useSocialName: number | boolean;
  phone: string;
};

const contato = (l: LinhaDeContato): ContatoDoColaborador => ({
  // cru do driver: tinyint chega 0/1
  name: nomeDoColaborador({ ...l, useSocialName: !!Number(l.useSocialName) }),
  phone: l.phone,
});

/** O que a exclusão grava (tickets/040, card 04). */
export interface ExclusaoDoColaborador {
  collaboratorId: string;
  userId: string;
  /** O cursinho que exclui. */
  cursinhoId: string;
  /** O perfil que a pessoa recebe; `null` = sai sem perfil (tickets/066 05a). */
  roleId: string | null;
  /** As funções do cursinho que ela tinha — as "funções que tinha" dos ex-membros. */
  funcoesAnterioresIds: string[];
  excluidoPorId: string;
}

/** Um vínculo não excluído da pessoa — ver `vinculosDoUsuario`. */
export interface VinculoDoUsuario {
  id: string;
  cursinhoId: string | null;
  ativo: boolean;
}

@Injectable()
export class CollaboratorRepository extends BaseRepository<Collaborator> {
  constructor(
    @InjectEntityManager()
    protected readonly _entityManager: EntityManager,
  ) {
    super(_entityManager.getRepository(Collaborator));
  }

  override async findAllBy({
    page,
    limit,
    where,
  }: GetAllWhereInput): Promise<GetAllOutput<Collaborator>> {
    const [data, totalItems] = await Promise.all([
      this.repository
        .createQueryBuilder('entity')
        .orderBy('entity.createdAt', 'DESC')
        .skip((page - 1) * limit)
        .take(limit)
        .where({ ...where })
        .andWhere('entity.deletedAt IS NULL')
        .innerJoin('entity.user', 'user')
        // tickets/074 06: nome e telefone são do colaborador, não da conta
        .addSelect('entity.phone')
        .addSelect(['user.id', 'user.email', 'user.lastAccess'])
        // tickets/066: LEFT — o colaborador inativado (sem perfil, na fase 2)
        // não pode sumir da tela em que o gestor o reativa
        .leftJoinAndSelect('user.roles', 'role')
        // de que cursinho é cada função (tickets/077 02)
        .leftJoin('role.partnerPrepCourse', 'rolePrep')
        .addSelect('rolePrep.id')
        .getMany(),
      this.repository
        .createQueryBuilder('entity')
        .where({ ...where })
        .getCount(),
    ]);
    return {
      data,
      page,
      limit,
      totalItems,
    };
  }

  override async findOneBy(where: object): Promise<Collaborator> {
    return await this.repository
      .createQueryBuilder('entity')
      .where({ ...where })
      .leftJoinAndSelect('entity.user', 'user')
      .getOne();
  }

  /**
   * O que inativar/reativar precisa (tickets-documentacao, card 02): a função
   * atual, a guardada e o cursinho de cada uma.
   */
  async findOneParaAtivacao(
    id: string,
    m?: EntityManager,
  ): Promise<Collaborator | null> {
    return await (m ? m.getRepository(Collaborator) : this.repository)
      .createQueryBuilder('entity')
      .leftJoinAndSelect('entity.user', 'user')
      .leftJoinAndSelect('user.roles', 'role')
      .leftJoinAndSelect('role.partnerPrepCourse', 'rolePrep')
      .leftJoinAndSelect('entity.partnerPrepCourse', 'prep')
      // tickets/066 07c: todas as guardadas, com o cursinho de cada uma
      .leftJoinAndSelect('entity.rolesBeforeInactive', 'guardada')
      .leftJoinAndSelect('guardada.partnerPrepCourse', 'guardadaPrep')
      .where('entity.id = :id', { id })
      .getOne();
  }

  /** tickets/066 07c: inativa guardando as funções do cursinho, numa transação. */
  /**
   * tickets/066 07c: abre a transação da ativação e trava a linha do usuário
   * alvo ANTES de `fn` — quem decide relê o colaborador dentro dela.
   */
  async naTravaDoUsuario<T>(
    userId: string,
    fn: (m: EntityManager) => Promise<T>,
  ): Promise<T> {
    return await this._entityManager.transaction(async (m) => {
      await m.query('SELECT id FROM users WHERE id = ? FOR UPDATE', [userId]);
      return await fn(m);
    });
  }

  /**
   * tickets/066 07c: inativa na transação `m` — guarda `funcoesIds` (as do
   * cursinho), tira só as do cursinho (D6: a de plataforma fica) e marca
   * inativo. Devolve os perfis que ficaram.
   *
   * ⚠️ tickets/075 05: o perfil base que gerencia o cursinho sai junto, e não é
   * guardado — reativar não devolve o cargo.
   */
  async inativar(
    m: EntityManager,
    e: { collaboratorId: string; userId: string; cursinhoId: string },
    funcoesIds: string[],
  ): Promise<{ id: string; name: string }[]> {
    await guardarFuncoes(m, e.collaboratorId, funcoesIds);
    const roles = await gravarPerfisNoEscopo(
      m,
      e.userId,
      { cursinhoId: e.cursinhoId, comBaseDeGestao: true },
      [],
    );
    await m
      .getRepository(Collaborator)
      .update({ id: e.collaboratorId }, { actived: false });
    return roles;
  }

  /**
   * tickets/066 07c: reativa na transação `m` — devolve `funcoesIds` (as
   * guardadas que ainda são do cursinho), limpa a lista e marca ativo.
   * Devolve os perfis que ficaram, ou `null` se não mexeu neles.
   *
   * ⚠️ tickets/075 02: quem passou por outro cursinho perde o perfil base que
   * administra cursinho, como no aceite do convite — senão quem representou A
   * voltaria administrando B. Desde o 075/05 ele já sai na inativação; isto vale
   * para quem saiu antes.
   */
  async reativar(
    m: EntityManager,
    e: { collaboratorId: string; userId: string; cursinhoId: string },
    funcoesIds: string[],
  ): Promise<{ id: string; name: string }[] | null> {
    // os excluídos também contam
    const [outroCursinho] = await m.query(
      `SELECT 1 FROM collaborators
       WHERE user_id = ? AND partner_prep_course_id <> ? LIMIT 1`,
      [e.userId, e.cursinhoId],
    );
    const roles =
      outroCursinho || funcoesIds.length
        ? await gravarPerfisNoEscopo(
            m,
            e.userId,
            outroCursinho ? 'cursinho-novo' : { cursinhoId: e.cursinhoId },
            funcoesIds,
          )
        : null;
    await guardarFuncoes(m, e.collaboratorId, []);
    await m
      .getRepository(Collaborator)
      .update({ id: e.collaboratorId }, { actived: true });
    return roles;
  }

  /**
   * Exclui o colaborador: vira ex-membro (soft delete), perde a função e as
   * turmas que administrava. Tudo ou nada — sem a transação, uma falha no
   * meio deixaria alguém sem cursinho e com a função de colaborador.
   *
   * Devolve se o perfil escolhido foi dado. ⚠️ Não é quando a pessoa está ativa
   * em outro cursinho (tickets/077 02): o perfil vale para a conta toda, e este
   * cursinho não muda as permissões de quem trabalha em outro.
   */
  async excluir(e: ExclusaoDoColaborador): Promise<boolean> {
    return await this.naTravaDoUsuario(e.userId, async (m) => {
      // tickets/066 07c (D6): sai todo perfil de cursinho; fica o de
      // plataforma, mais o recomendado escolhido. 075/05: menos o base que
      // gerencia o cursinho.
      // ⚠️ tickets/077 02: se a pessoa está ativa em outro cursinho, as funções
      // de lá não são deste para tirar.
      const ativaEmOutro = (await this.vinculosDoUsuario(e.userId, m)).some(
        (v) => v.ativo && v.cursinhoId !== e.cursinhoId,
      );
      const roleId = ativaEmOutro ? null : e.roleId;
      await gravarPerfisNoEscopo(
        m,
        e.userId,
        ativaEmOutro ? { cursinhoId: e.cursinhoId } : 'cursinho-novo',
        roleId ? [roleId] : [],
      );
      await guardarFuncoes(m, e.collaboratorId, e.funcoesAnterioresIds);
      await m.getRepository(Collaborator).update(
        { id: e.collaboratorId },
        {
          actived: false,
          excludedBy: { id: e.excluidoPorId } as User,
          roleGiven: roleId ? ({ id: roleId } as Role) : null,
        },
      );
      await m.query(
        'DELETE FROM classes_collaborators WHERE collaborator_id = ?',
        [e.collaboratorId],
      );
      await m.getRepository(Collaborator).softDelete({ id: e.collaboratorId });
      return !!roleId;
    });
  }

  /**
   * Ex-membros do cursinho (tickets/040, card 05): excluídos que **não**
   * voltaram para ele; quem saiu mais de uma vez aparece pela saída mais
   * recente. `withDeleted` é o que deixa ver as linhas excluídas.
   */
  async findExMembros(
    cursinhoId: string,
    page: number,
    limit: number,
  ): Promise<[Collaborator[], number]> {
    return await this.repository
      .createQueryBuilder('c')
      .withDeleted()
      .leftJoin('c.rolesBeforeInactive', 'antesLista')
      .addSelect(['antesLista.id', 'antesLista.name'])
      .leftJoin('c.roleGiven', 'dada')
      .addSelect(['dada.id', 'dada.name'])
      .leftJoin('c.excludedBy', 'por')
      .addSelect(['por.id'])
      .where('c.partner_prep_course_id = :cursinhoId', { cursinhoId })
      .andWhere('c.deleted_at IS NOT NULL')
      .andWhere(
        `NOT EXISTS (SELECT 1 FROM collaborators v
          WHERE v.user_id = c.user_id
            AND v.partner_prep_course_id = c.partner_prep_course_id
            AND (v.deleted_at IS NULL OR v.deleted_at > c.deleted_at))`,
      )
      .orderBy('c.deletedAt', 'DESC')
      .skip((page - 1) * limit)
      .take(limit)
      .getManyAndCount();
  }

  /** O representante do cursinho (user id). */
  async representanteDoCursinho(
    cursinhoId: string,
    m: EntityManager = this._entityManager,
  ): Promise<string | null> {
    const [r] = await m.query(
      'SELECT representative AS id FROM partner_prep_course WHERE id = ?',
      [cursinhoId],
    );
    return r?.id ?? null;
  }

  /**
   * tickets/077 04: quem é inativado deixa de ser representante — senão iria
   * para outro cursinho e seguiria representando este. `true` = era.
   */
  async deixarDeSerRepresentante(
    m: EntityManager,
    e: { userId: string; cursinhoId: string },
  ): Promise<boolean> {
    const { affected } = await m
      .getRepository(PartnerPrepCourse)
      .createQueryBuilder()
      .update()
      .set({ representative: null })
      .where('id = :cursinhoId AND representative = :userId', e)
      .execute();
    return !!affected;
  }

  /** O vínculo **ativo** (id) de cada pessoa no cursinho dado, ou `null`. */
  async vinculosAtivosNosCursinhos(
    pares: { userId: string; cursinhoId: string }[],
  ): Promise<(userId: string, cursinhoId: string) => string | null> {
    const linhas = pares.length
      ? await this.repository
          .createQueryBuilder('c')
          .select('c.id', 'id')
          .addSelect('c.user_id', 'userId')
          .addSelect('c.partner_prep_course_id', 'cursinhoId')
          .where('c.user_id IN (:...userIds)', {
            userIds: [...new Set(pares.map((p) => p.userId))],
          })
          .andWhere('c.actived = true')
          .getRawMany<{ id: string; userId: string; cursinhoId: string }>()
      : [];
    const ids = new Map(
      linhas.map((l) => [`${l.userId}:${l.cursinhoId}`, l.id]),
    );
    return (userId, cursinhoId) => ids.get(`${userId}:${cursinhoId}`) ?? null;
  }

  /**
   * Os vínculos não excluídos da pessoa (tickets/077 02): no máximo um ativo, e
   * inativos em outros cursinhos. Sem carregar mais nada.
   */
  async vinculosDoUsuario(
    userId: string,
    m: EntityManager = this._entityManager,
  ): Promise<VinculoDoUsuario[]> {
    const linhas: { id: string; cursinhoId: string | null; ativo: number }[] =
      await m.query(
        `SELECT id, partner_prep_course_id AS cursinhoId, actived AS ativo
         FROM collaborators WHERE user_id = ? AND deleted_at IS NULL`,
        [userId],
      );
    return linhas.map((l) => ({ ...l, ativo: !!Number(l.ativo) }));
  }

  /**
   * O nome do cursinho em que a pessoa está ativa, fora o vínculo `exceto`
   * (tickets/077 03).
   */
  async nomeDoOutroCursinhoAtivo(
    userId: string,
    exceto: string,
    m: EntityManager = this._entityManager,
  ): Promise<string | null> {
    const r = await m
      .getRepository(Collaborator)
      .createQueryBuilder('entity')
      .innerJoin('entity.partnerPrepCourse', 'prep')
      .innerJoin('prep.geo', 'geo')
      .select('geo.name', 'nome')
      .where('entity.user_id = :userId', { userId })
      .andWhere('entity.actived = true')
      .andWhere('entity.id <> :exceto', { exceto })
      .getRawOne<{ nome: string }>();
    return r?.nome ?? null;
  }

  /** O cursinho do colaborador (id), sem carregar mais nada. */
  async cursinhoDoColaborador(collaboratorId: string): Promise<string | null> {
    const r = await this.repository
      .createQueryBuilder('entity')
      .select('entity.partner_prep_course_id', 'cursinhoId')
      .where('entity.id = :collaboratorId', { collaboratorId })
      .getRawOne<{ cursinhoId: string | null }>();
    return r?.cursinhoId ?? null;
  }

  /** tickets/025, card 05: colaborador ATIVO daquele cursinho. */
  async ehColaboradorAtivoDo(
    userId: string,
    partnerPrepCourseId: string,
  ): Promise<boolean> {
    const n = await this.repository
      .createQueryBuilder('entity')
      .where('entity.user_id = :userId', { userId })
      .andWhere('entity.partner_prep_course_id = :partnerPrepCourseId', {
        partnerPrepCourseId,
      })
      .andWhere('entity.actived = :ativo', { ativo: true })
      .getCount();
    return n > 0;
  }

  /**
   * tickets/074 06: nome e telefone de quem agiu num cursinho, a partir do id
   * da conta — para onde só o usuário fica gravado (observação, correção
   * cadastral, convite, representante).
   *
   * Vale o colaborador **daquele cursinho**, ex-membro incluído; quem saiu e
   * voltou tem mais de uma linha, e vale a atual (ou a mais recente). Quem
   * nunca foi colaborador dele (ex.: admin da plataforma) fica com a conta.
   *
   * ⚠️ Consulta à parte, e não join: com mais de uma linha por pessoa, o join
   * repetiria a chamada ou o cursinho.
   */
  async contatosNosCursinhos(
    pares: { userId: string; cursinhoId: string }[],
  ): Promise<(userId: string, cursinhoId: string) => ContatoDoColaborador> {
    const userIds = [...new Set(pares.map((p) => p.userId).filter(Boolean))];
    const cursinhoIds = [
      ...new Set(pares.map((p) => p.cursinhoId).filter(Boolean)),
    ];
    if (!userIds.length) return () => null;

    const colaboradores = cursinhoIds.length
      ? await this.repository
          .createQueryBuilder('c')
          .withDeleted()
          .select('c.user_id', 'userId')
          .addSelect('c.partner_prep_course_id', 'cursinhoId')
          .addSelect('c.first_name', 'firstName')
          .addSelect('c.last_name', 'lastName')
          .addSelect('c.social_name', 'socialName')
          .addSelect('c.use_social_name', 'useSocialName')
          .addSelect('c.phone', 'phone')
          .where('c.user_id IN (:...userIds)', { userIds })
          .andWhere('c.partner_prep_course_id IN (:...cursinhoIds)', {
            cursinhoIds,
          })
          // a que vale por último: o Map fica com ela
          .orderBy('c.deleted_at IS NULL', 'ASC')
          .addOrderBy('c.deleted_at', 'ASC')
          .getRawMany<LinhaDeContato & { cursinhoId: string }>()
      : [];
    const chave = (userId: string, cursinhoId: string) =>
      `${userId}:${cursinhoId}`;
    const porCursinho = new Map(
      colaboradores.map((l) => [chave(l.userId, l.cursinhoId), contato(l)]),
    );

    const semColaborador = pares
      .filter((p) => !porCursinho.has(chave(p.userId, p.cursinhoId)))
      .map((p) => p.userId)
      .filter(Boolean);
    const contas = semColaborador.length
      ? await this._entityManager
          .getRepository(User)
          .createQueryBuilder('u')
          .select('u.id', 'userId')
          .addSelect('u.firstName', 'firstName')
          .addSelect('u.lastName', 'lastName')
          .addSelect('u.socialName', 'socialName')
          .addSelect('u.useSocialName', 'useSocialName')
          .addSelect('u.phone', 'phone')
          .where('u.id IN (:...ids)', { ids: [...new Set(semColaborador)] })
          .getRawMany<LinhaDeContato>()
      : [];
    const daConta = new Map(contas.map((l) => [l.userId, contato(l)]));

    return (userId, cursinhoId) =>
      porCursinho.get(chave(userId, cursinhoId)) ?? daConta.get(userId) ?? null;
  }

  /** Só os nomes, num cursinho só (ver `contatosNosCursinhos`). */
  async nomesNoCursinho(
    userIds: string[],
    cursinhoId: string,
  ): Promise<Map<string, string>> {
    const contatoDe = await this.contatosNosCursinhos(
      userIds.map((userId) => ({ userId, cursinhoId })),
    );
    const nomes = new Map<string, string>();
    for (const id of userIds) {
      const c = contatoDe(id, cursinhoId);
      if (c) nomes.set(id, c.name);
    }
    return nomes;
  }

  /**
   * Grava só os campos dados. ⚠️ O `update(entity)` herdado salva a entidade
   * inteira: com o nome editável pela própria pessoa, quem leu antes (ex.: o
   * envio da foto) devolveria o nome antigo.
   */
  async atualizarCampos(
    id: string,
    campos: Partial<Pick<Collaborator, 'photo' | 'description'>>,
  ): Promise<void> {
    await this.repository.update({ id }, campos);
  }

  /**
   * tickets/074 06: a própria pessoa muda nome e telefone; quem mudou e quais
   * campos ficam em `audit_logs`, na mesma transação. O telefone é mascarado:
   * a auditoria não é lugar de guardar contato.
   *
   * `null` = não há colaborador ativo para esta conta.
   */
  async atualizarDadosPessoais(
    userId: string,
    dados: DadosPessoaisDoColaborador,
  ): Promise<{ id: string; mudou: boolean } | null> {
    return await this._entityManager.transaction(async (m) => {
      const atual = await m
        .getRepository(Collaborator)
        .createQueryBuilder('c')
        .addSelect('c.phone')
        .setLock('pessimistic_write')
        .where('c.user_id = :userId', { userId })
        .andWhere('c.actived = :ativo', { ativo: true })
        .getOne();
      if (!atual) return null;

      const campos: Record<string, { antes: unknown; depois: unknown }> = {};
      for (const campo of Object.keys(dados) as (keyof typeof dados)[]) {
        const [antes, depois] = [atual[campo] ?? null, dados[campo] ?? null];
        if (antes === depois) continue;
        campos[campo] =
          campo === 'phone'
            ? {
                antes: maskPhone(String(antes ?? '')),
                depois: maskPhone(String(depois ?? '')),
              }
            : { antes, depois };
      }
      if (!Object.keys(campos).length) return { id: atual.id, mudou: false };

      await m.update(Collaborator, { id: atual.id }, dados);
      await m.save(
        Object.assign(new AuditLog(), {
          entityType: 'Collaborator',
          entityId: atual.id,
          updatedBy: userId,
          changes: JSON.stringify({ campos }),
        }),
      );
      return { id: atual.id, mudou: true };
    });
  }

  /*
   * tickets/077 01: a pessoa pode ter mais de um vínculo não excluído (inativa
   * num cursinho, ativa em outro). Qual método usar:
   * - quem está logado → `findActiveByUserId…`: o inativo não tem cursinho;
   * - a pessoa em quem o gestor age → `findOneByUserIdAndPrepCourse`: o
   *   vínculo com o cursinho DELE, ativo ou não;
   * - "tem vínculo com algum cursinho?" → `findAnyByUserId`.
   */

  /** O vínculo não excluído da pessoa com aquele cursinho, ativo ou não. */
  async findOneByUserIdAndPrepCourse(
    userId: string,
    prepCourseId: string,
  ): Promise<Collaborator | null> {
    return await this.vinculosDe(userId)
      .andWhere('prep.id = :prepCourseId', { prepCourseId })
      .getOne();
  }

  /**
   * Qualquer vínculo não excluído: o ativo, senão o inativo mais recente.
   * ⚠️ Não serve para saber o cursinho de quem está logado.
   */
  async findAnyByUserId(userId: string): Promise<Collaborator | null> {
    return await this.vinculosDe(userId).getOne();
  }

  private vinculosDe(userId: string) {
    return this.repository
      .createQueryBuilder('entity')
      .innerJoin('entity.user', 'user')
      .leftJoinAndSelect('entity.partnerPrepCourse', 'prep')
      .where('user.id = :userId', { userId })
      .orderBy('entity.actived', 'DESC')
      .addOrderBy('entity.createdAt', 'DESC');
  }

  async findOneByPrepPartner(id: string): Promise<Collaborator[]> {
    return await this.repository
      .createQueryBuilder('entity')
      .leftJoinAndSelect('entity.partnerPrepCourse', 'prep')
      .where('prep.id = :id', { id })
      .getMany();
  }

  async findActiveByUserId(userId: string): Promise<Collaborator | null> {
    return this.repository.findOne({
      where: {
        user: { id: userId },
        actived: true,
      },
    });
  }

  /** `comTelefone`: o `phone` tem `select: false` e só sai para o próprio. */
  async findActiveByUserIdWithPrep(
    userId: string,
    { comTelefone = false } = {},
  ): Promise<Collaborator | null> {
    const consulta = this.repository
      .createQueryBuilder('entity')
      .innerJoin('entity.user', 'user')
      .leftJoinAndSelect('entity.partnerPrepCourse', 'prep')
      .where('user.id = :userId', { userId })
      .andWhere('entity.actived = true');
    if (comTelefone) consulta.addSelect('entity.phone');
    return consulta.getOne();
  }

  async findActiveByUserIdWithDetails(
    userId: string,
  ): Promise<Collaborator | null> {
    return this.repository
      .createQueryBuilder('entity')
      .innerJoin('entity.user', 'user')
      .innerJoinAndSelect('entity.partnerPrepCourse', 'ppc')
      .innerJoinAndSelect('ppc.geo', 'geo')
      .where('user.id = :userId', { userId })
      .andWhere('entity.actived = true')
      .getOne();
  }

  /**
   * Ids dos colaboradores ATIVOS do cursinho com a permissão de suporte do
   * cursinho — quem recebe o push das mensagens das conversas dele (tickets/031).
   */
  async idsDoSuporteDoCursinho(prepCourseId: string): Promise<string[]> {
    const linhas = await this.repository
      .createQueryBuilder('collaborator')
      .innerJoin('collaborator.user', 'user')
      .select('user.id', 'id')
      // tickets/066: algum perfil é do suporte do cursinho — sem repetir a pessoa
      .where(
        `EXISTS (SELECT 1 FROM users_roles ur JOIN roles r ON r.id = ur.role_id
                 WHERE ur.user_id = user.id AND r.${Permissions.partnerPrepSupportAgent} = :sim)`,
        { sim: true },
      )
      .andWhere('collaborator.partner_prep_course_id = :prepCourseId', {
        prepCourseId,
      })
      .andWhere('collaborator.actived = :sim', { sim: true })
      .getRawMany<{ id: string }>();
    return linhas.map((l) => l.id);
  }

  async findCollaboratorsByPermission(
    permission: Permissions,
    prepCourseId: string,
  ): Promise<Collaborator[]> {
    return await this.repository
      .createQueryBuilder('collaborator')
      .innerJoinAndSelect('collaborator.user', 'user')
      // tickets/066: algum perfil tem a permissão — EXISTS, para o colaborador
      // não vir duas vezes (e-mail de nova inscrição em dobro)
      .where(
        `EXISTS (SELECT 1 FROM users_roles ur JOIN roles r ON r.id = ur.role_id
                 WHERE ur.user_id = user.id AND r.${permission} = :value)`,
        { value: true },
      )
      .andWhere('collaborator.partner_prep_course_id = :prepCourseId', {
        prepCourseId,
      })
      // tickets/077 01: a permissão pode vir do cursinho em que ela está ativa
      .andWhere('collaborator.actived = :value', { value: true })
      .getMany();
  }
}

/**
 * tickets/066 07c: grava as funções guardadas do colaborador, na transação de
 * quem chama.
 */
export async function guardarFuncoes(
  m: EntityManager,
  collaboratorId: string,
  roleIds: string[],
): Promise<void> {
  const ids = [...new Set(roleIds)];
  // ⚠️ Só apaga se houver linha: DELETE que não acha nada trava o intervalo
  // do índice e dois INSERTs ao mesmo tempo se matam (ver `gravarPerfis`).
  const [temLinha] = await m.query(
    'SELECT 1 AS existe FROM collaborators_roles_before_inactive WHERE collaborator_id = ? LIMIT 1',
    [collaboratorId],
  );
  if (temLinha) {
    await m.query(
      'DELETE FROM collaborators_roles_before_inactive WHERE collaborator_id = ?',
      [collaboratorId],
    );
  }
  if (ids.length) {
    await m.query(
      `INSERT INTO collaborators_roles_before_inactive (collaborator_id, role_id) VALUES ${ids
        .map(() => '(?, ?)')
        .join(', ')}`,
      ids.flatMap((id) => [collaboratorId, id]),
    );
  }
}
