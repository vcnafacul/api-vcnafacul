import { Injectable } from '@nestjs/common';
import { InjectEntityManager } from '@nestjs/typeorm';
import { GetAllOutput } from 'src/shared/modules/base/interfaces/get-all.output';
import { Brackets, EntityManager, In } from 'typeorm';
import { BaseRepository } from '../../shared/modules/base/base.repository';
import { AggregateUserLastAcessDtoOutput } from './dto/aggregate-user-last-acess.dto.output';
import { AggregateUserPeriodDtoOutput } from './dto/aggregate-user-period.dto.output';
import { AggregateUsersByRoleDtoOutput } from './dto/aggregate-users-by-role.dto.output';
import { GetUserDtoInput } from './dto/get-user.dto.input';
import { Period } from './enum/period';
import { buildFullSeriesActive } from './handler/build-full-series-active';
import { buildFullSeriesLastAccess } from './handler/build-full-series-last-access';
import { User } from './user.entity';
import { palavrasDaBusca } from './busca-de-usuario';
import { EscopoDosPerfis, gravarPerfis, gravarPerfisNoEscopo } from './perfis';

/** tickets/066 03: valor do filtro `roleId` para "quem não tem nenhum perfil". */
export const SEM_PERFIL = 'sem-perfil';

/** Nome da linha de quem não tem perfil no agregado por perfil. */
export const SEM_PERFIL_NOME = 'Sem perfil';
import { Permissions } from '../role/permissions/permissions';

/**
 * tickets/066 01b: o `save` genérico não grava perfil — só o `gravarPerfis`.
 * Com `role` carregado, o TypeORM regrava `users.roleId` quando o banco mudou
 * entre a leitura e o save (troca de função concorrente), e a coluna voltaria
 * ao perfil velho enquanto a `users_roles` fica com o novo. Com a relação
 * `undefined`, ele não toca a FK.
 */
function semPerfis(user: User): User {
  return Object.assign(new User(), user, {
    perfilLegado: undefined,
    roles: undefined,
  });
}

@Injectable()
export class UserRepository extends BaseRepository<User> {
  constructor(
    @InjectEntityManager()
    protected readonly _entityManager: EntityManager,
  ) {
    super(_entityManager.getRepository(User));
  }

  /** tickets/066 01b: grava os perfis (coluna e `users_roles`) numa transação. */
  async definirPerfis(
    userId: string,
    roleIds: string[],
    manager?: EntityManager,
  ): Promise<void> {
    if (manager) return gravarPerfis(manager, userId, roleIds);
    await this._entityManager.transaction((m) =>
      gravarPerfis(m, userId, roleIds),
    );
  }

  /**
   * tickets/066 07a: troca só os perfis do `escopo` (cursinho ou plataforma)
   * e mantém os outros — ver `gravarPerfisNoEscopo`.
   */
  async definirPerfisNoEscopo(
    userId: string,
    escopo: EscopoDosPerfis,
    roleIds: string[],
    conferir?: (m: EntityManager) => Promise<void>,
  ): Promise<{ id: string; name: string }[]> {
    return await this._entityManager.transaction((m) =>
      gravarPerfisNoEscopo(m, userId, escopo, roleIds, conferir),
    );
  }

  /** Os perfis pedidos, com o cursinho de cada um (`null` = de plataforma). */
  async perfisPedidos(ids: string[]): Promise<
    {
      id: string;
      name: string;
      cursinhoId: string | null;
      ehDeAdmin: boolean;
    }[]
  > {
    if (ids.length === 0) return [];
    const linhas: {
      id: string;
      name: string;
      cursinhoId: string | null;
      admin: number;
    }[] = await this._entityManager.query(
      `SELECT id, name, partnerPrepCourseId AS cursinhoId,
              gerenciar_permissoes_cursinho AS admin
       FROM roles WHERE id IN (?)`,
      [ids],
    );
    return linhas.map((l) => ({
      id: l.id,
      name: l.name,
      cursinhoId: l.cursinhoId,
      ehDeAdmin: !!Number(l.admin),
    }));
  }

  transacao<T>(fn: (m: EntityManager) => Promise<T>): Promise<T> {
    return this._entityManager.transaction(fn);
  }

  /**
   * Só o que compõe o nome de exibição, para uma lista de ids de uma vez.
   * Sem `role` nem `cache`: é leitura de rótulo, não de sessão.
   */
  async findNomesPorIds(ids: string[]): Promise<User[]> {
    if (ids.length === 0) return [];
    return await this.repository.find({
      where: { id: In(ids) },
      select: ['id', 'firstName', 'lastName', 'socialName', 'useSocialName'],
    });
  }

  async findOneBy(where: object): Promise<User> {
    return await this.repository.findOne({
      where,
      // tickets/066: `roles` é de onde saem as permissões (02a); `role` fica até
      // as leituras antigas serem trocadas (02b).
      relations: ['roles'],
      cache: false,
    });
  }

  override async findAllBy({
    page,
    limit,
    name,
    roleId,
    partnerId,
  }: GetUserDtoInput): Promise<GetAllOutput<User>> {
    const query = this.repository
      .createQueryBuilder('entity')
      // tickets/066: LEFT — quem não tem perfil (aluno, na fase 2) não some
      .leftJoinAndSelect('entity.roles', 'role')
      .orderBy('entity.createdAt', 'DESC')
      .skip((page - 1) * limit)
      .take(limit);

    /*
      ⚠️ **Cada palavra tem de casar** (card 02 de `tela-de-usuarios`) — com o
      nome completo, o nome social completo ou o email. Antes o termo inteiro
      tinha de caber num campo só, e "Maria Silva" não achava ninguém.

      ⚠️ `COALESCE`: `CONCAT` com `NULL` dá `NULL`, e quem não tem nome social
      sumiria da busca pelo nome completo.
    */
    palavrasDaBusca(name).forEach((palavra, i) => {
      query.andWhere(
        new Brackets((qb) =>
          qb
            .where(`CONCAT(entity.firstName, ' ', entity.lastName) LIKE :p${i}`)
            .orWhere(
              `CONCAT(COALESCE(entity.socialName, ''), ' ', entity.lastName) LIKE :p${i}`,
            )
            .orWhere(`entity.email LIKE :p${i}`),
        ),
        { [`p${i}`]: `%${palavra}%` },
      );
    });

    if (roleId === SEM_PERFIL) {
      query.andWhere(
        'NOT EXISTS (SELECT 1 FROM users_roles ur_f WHERE ur_f.user_id = entity.id)',
      );
    } else if (roleId) {
      // EXISTS: filtra quem TEM o perfil sem esconder os outros perfis dela
      query.andWhere(
        'EXISTS (SELECT 1 FROM users_roles ur_f WHERE ur_f.user_id = entity.id AND ur_f.role_id = :roleId)',
        { roleId },
      );
    }

    // ⚠️ `INNER JOIN`: com o cursinho, só quem é colaborador dele — e o
    // `collaborator` vem junto, para a tela dizer quem está ativo.
    if (partnerId) {
      query
        .innerJoinAndSelect('entity.collaborators', 'collaborator')
        .innerJoin('collaborator.partnerPrepCourse', 'cursinho')
        .andWhere('cursinho.id = :partnerId', { partnerId });
    }

    // ⚠️ Lista e contagem da MESMA consulta — antes o `count` era montado à
    // parte, repetindo o filtro, e podia divergir.
    const [data, totalItems] = await query.getManyAndCount();

    return {
      data,
      page,
      limit,
      totalItems,
    };
  }

  async update(user: User) {
    user.updatedAt = new Date();
    await this.repository.save(semPerfis(user));
  }

  async updateLastAcess(user: User) {
    user.lastAccess = new Date();
    await this.repository.save(semPerfis(user));
  }

  async deleteUser(user: User) {
    await this.repository.softDelete({ id: user.id });
  }

  async getValidatorGeo() {
    return await this.repository
      .createQueryBuilder('user')
      // tickets/066: algum perfil valida cursinho — EXISTS, sem repetir a pessoa
      .where(
        `EXISTS (SELECT 1 FROM users_roles ur JOIN roles r ON r.id = ur.role_id
                 WHERE ur.user_id = user.id AND r.${Permissions.validarCursinho} = :sim)`,
        { sim: true },
      )
      .select(['user.email'])
      .getMany();
  }

  /**
   * Ids de quem atende o suporte do PROJETO (`role.supportAgent`) — quem
   * recebe o push das mensagens das conversas do projeto (tickets/031).
   */
  async idsDoSuporteDoProjeto(): Promise<string[]> {
    const linhas = await this.repository
      .createQueryBuilder('user')
      .select('user.id', 'id')
      // tickets/066: algum perfil é do suporte — EXISTS, sem repetir a pessoa
      .where(
        `EXISTS (SELECT 1 FROM users_roles ur JOIN roles r ON r.id = ur.role_id
                 WHERE ur.user_id = user.id AND r.${Permissions.supportAgent} = :sim)`,
        { sim: true },
      )
      .andWhere('user.deletedAt IS NULL')
      .getRawMany<{ id: string }>();
    return linhas.map((l) => l.id);
  }

  async findAllActive(): Promise<User[]> {
    return await this.repository
      .createQueryBuilder('user')
      .where('user.deletedAt IS NULL')
      .andWhere('user.emailConfirmSended IS NULL')
      .getMany();
  }

  async aggregateUsersByPeriod(
    groupBy: Period,
  ): Promise<AggregateUserPeriodDtoOutput[]> {
    let dateExpr: string;
    switch (groupBy) {
      case 'day':
        dateExpr = 'DATE_FORMAT(u.created_at, "%Y-%m-%d")';
        break;
      case 'month':
        dateExpr = "DATE_FORMAT(u.created_at, '%Y-%m')";
        break;
      case 'year':
        dateExpr = 'YEAR(u.created_at)';
        break;
      default:
        throw new Error('Invalid groupBy value');
    }

    const qb = this.repository
      .createQueryBuilder('u')
      .select(`${dateExpr}`, 'period')
      .addSelect('COUNT(*)', 'total')
      .addSelect(
        'SUM(CASE WHEN u.email_confirm_sended IS NULL THEN 1 ELSE 0 END)',
        'active',
      )
      .groupBy('period')
      .orderBy('period', 'ASC');

    const results = await qb.getRawMany();

    const raw = results.map((r) => ({
      period: r.period,
      total: Number(r.total),
      active: Number(r.active),
    }));

    return buildFullSeriesActive(groupBy, raw);
  }

  async aggregateUsersByRole(
    partnerId?: string,
    baseOnly?: boolean,
  ): Promise<AggregateUsersByRoleDtoOutput[]> {
    const qb = this.repository
      .createQueryBuilder('u')
      // tickets/066: N:N — cada perfil conta quem o tem; a soma pode passar do
      // total de usuários (quem tem dois perfis conta nos dois)
      .innerJoin('u.roles', 'r')
      .select('r.name', 'name')
      .addSelect('COUNT(*)', 'total');

    if (partnerId) {
      qb.innerJoin('r.partnerPrepCourse', 'ppc').andWhere(
        'ppc.id = :partnerId',
        { partnerId },
      );
    }

    if (baseOnly) {
      qb.andWhere('r.base = :base', { base: true });
    }

    const porPerfil = (await qb
      .groupBy('r.id')
      .addGroupBy('r.name')
      .orderBy('total', 'DESC')
      .getRawMany()) as AggregateUsersByRoleDtoOutput[];

    // tickets/066 03: quem não tem perfil (aluno, na fase 2) vira uma linha —
    // só na visão geral: sem perfil não é de um cursinho nem é "base".
    if (partnerId || baseOnly) return porPerfil;
    const [{ total }] = await this.repository.query(
      'SELECT COUNT(*) AS total FROM users u WHERE NOT EXISTS (SELECT 1 FROM users_roles ur WHERE ur.user_id = u.id)',
    );
    return Number(total) > 0
      ? [...porPerfil, { name: SEM_PERFIL_NOME, total }]
      : porPerfil;
  }

  async aggregateUsersByLastAcess(
    groupBy: Period,
  ): Promise<AggregateUserLastAcessDtoOutput[]> {
    let dateExpr: string;
    switch (groupBy) {
      case 'day':
        dateExpr = 'DATE_FORMAT(u.lastAccess, "%Y-%m-%d")';
        break;
      case 'month':
        dateExpr = "DATE_FORMAT(u.lastAccess, '%Y-%m')";
        break;
      case 'year':
        dateExpr = 'YEAR(u.lastAccess)';
        break;
      default:
        throw new Error('Invalid groupBy value');
    }

    const query = await this.repository
      .createQueryBuilder('u')
      .select(`${dateExpr}`, 'period')
      .addSelect('COUNT(*)', 'total')
      .where('u.lastAccess IS NOT NULL')
      .groupBy('period')
      .orderBy('period', 'ASC');

    const results = await query.getRawMany();
    const raw = results.map((r) => ({
      period: r.period,
      total: Number(r.total),
    }));
    return buildFullSeriesLastAccess(groupBy, raw);
  }

  async searchUsersByName(name: string): Promise<User[]> {
    return await this.repository
      .createQueryBuilder('user')
      .select([
        'user.id',
        'user.email',
        'user.phone',
        'user.firstName',
        'user.lastName',
        'user.socialName',
        'user.useSocialName',
      ])
      .where('CONCAT(user.firstName, " ", user.lastName) LIKE :name', {
        name: `%${name}%`,
      })
      .orWhere('CONCAT(user.socialName, " ", user.lastName) LIKE :name', {
        name: `%${name}%`,
      })
      .limit(20)
      .getMany();
  }
}
