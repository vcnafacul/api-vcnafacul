import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { InjectEntityManager } from '@nestjs/typeorm';
import {
  Filter,
  GetAllWhereInput,
  Sort,
} from 'src/shared/modules/base/interfaces/get-all.input';
import { ExportJoin } from './export-columns';
import { GetAllOutput } from 'src/shared/modules/base/interfaces/get-all.output';
import { NodeRepository } from 'src/shared/modules/node/node.repository';
import {
  EntityManager,
  EntityTarget,
  IsNull,
  ObjectLiteral,
  SelectQueryBuilder,
} from 'typeorm';
import { parseEnrollmentNumber } from './enrollment-number';
import { StatusApplication } from './enums/stastusApplication';
import { StudentCourse } from './student-course.entity';
import { Period } from 'src/modules/user/enum/period';
import { AggregateStudentCoursePeriodDtoOutput } from './dtos/aggregate-student-course-period.dto.output';
import { buildFullSeries } from './handler/build-full-series';

/** Busca por texto na listagem de matriculados (ver `applyEnrolledSearch`). */
export interface BuscaDeMatriculados {
  termo: string;
  /** Só quem vê o email sem máscara (`gerenciarEstudantes`). */
  incluirEmail: boolean;
}

@Injectable()
export class StudentCourseRepository extends NodeRepository<StudentCourse> {
  // `class` e `birthday` NAO estao aqui de propósito: sao tratados em ramos
  // proprios do applyEnrolledFilters, com join e comparacao de data. Quem le
  // este mapa isolado concluiria que nao sao suportados.
  private static readonly FILTERABLE_FIELDS: Record<string, string> = {
    cod_enrolled: 'entity.cod_enrolled',
    cpf: 'entity.cpf',
    email: 'users.email', // o da conta, que a tela mostra (073/12b)
    whatsapp: 'entity.whatsapp',
    applicationStatus: 'entity.applicationStatus',
  };

  /**
   * Colunas do grid que podem ser usadas em `sort[field]`.
   *
   * Sem esta whitelist, `orderBy(`entity.${campo}`)` era montado com o texto
   * que veio da query string. Levantamento do que acontecia antes:
   *
   * - 500 em `actions`, `schoolYear`, `name`, `birthday`, `age` e qualquer
   *   campo desconhecido — o caminho de paginacao `distinctAlias` do TypeORM
   *   resolve a coluna pelos metadados e estoura antes de chegar ao SQL;
   * - 200 **com ordem errada** em `class` e `inscriptionCourse`: sao
   *   propriedades de relacao, entao `entity.class` resolvia para a coluna de
   *   FK e ordenava pelo uuid. O usuario clicava em "Turma" e recebia uma
   *   ordem arbitraria que parecia plausivel — pior que o erro, porque nao da
   *   para perceber.
   */
  private static readonly SORTABLE_FIELDS: Record<string, string> = {
    cod_enrolled: 'entity.cod_enrolled',
    cpf: 'entity.cpf',
    email: 'users.email', // o da conta, que a tela mostra (073/12b)
    whatsapp: 'entity.whatsapp',
    applicationStatus: 'entity.applicationStatus',
    class: 'class.name',
    inscriptionCourse: 'inscription_course.name',
    schoolYear: 'course_period.year',
    // tickets/068: nome e nascimento vêm da matrícula, não do perfil global.
    birthday: 'entity.birthday',
    // O nome exibido depende de `useSocialName`, que o banco nao resolve.
    // Ordenar pelo primeiro nome e a aproximacao mais util disponivel.
    name: 'entity.firstName',
  };

  /**
   * `age` e derivado de `birthday`, e a ordem se inverte: quanto mais velho o
   * estudante, mais antiga a data.
   */
  private static readonly INVERTED_SORT_FIELDS = new Set(['age']);

  constructor(
    @InjectEntityManager()
    protected readonly _entityManager: EntityManager,
  ) {
    super(_entityManager.getRepository(StudentCourse));
  }

  /**
   * Traduz `sort[field]` para a coluna real, validando contra a whitelist.
   *
   * Campo desconhecido responde 400, no mesmo criterio que os filtros ja
   * usam neste metodo — e nao um 500, nem uma ordenacao silenciosamente
   * errada.
   */
  private static applyEnrolledOrder(
    queryBuilder: SelectQueryBuilder<StudentCourse>,
    orderBy?: Sort,
  ): SelectQueryBuilder<StudentCourse> {
    if (!orderBy?.field) {
      return queryBuilder.orderBy('entity.cod_enrolled', 'DESC');
    }

    // `order` é o que a tela manda, em minúsculas; lido só por `sort`, o
    // decrescente virava crescente sem erro nenhum.
    const decrescente =
      String(orderBy.order ?? orderBy.sort).toUpperCase() === 'DESC';

    if (StudentCourseRepository.INVERTED_SORT_FIELDS.has(orderBy.field)) {
      return queryBuilder.orderBy(
        'entity.birthday',
        decrescente ? 'ASC' : 'DESC',
      );
    }

    const column = StudentCourseRepository.SORTABLE_FIELDS[orderBy.field];
    if (!column) {
      throw new HttpException(
        `Ordenação não suportada: ${orderBy.field}`,
        HttpStatus.BAD_REQUEST,
      );
    }

    return queryBuilder.orderBy(column, decrescente ? 'DESC' : 'ASC');
  }

  /**
   * Busca por texto da listagem de matriculados: matrícula, nome e — só para
   * quem vê o email sem máscara — email.
   *
   * ⚠️ O nome casa com o que a tela MOSTRA: com `useSocialName`, só o nome
   * social; sem ele, só o civil. Buscar o civil de quem usa o social revelaria
   * a associação entre os dois.
   *
   * ⚠️ O email fica de fora para quem o vê mascarado: senão, digitar um email
   * inteiro confirmaria quem é a pessoa por trás da máscara.
   */
  private static applyEnrolledSearch(
    queryBuilder: SelectQueryBuilder<StudentCourse>,
    search?: BuscaDeMatriculados,
  ): SelectQueryBuilder<StudentCourse> {
    const termo = search?.termo?.trim();
    if (!termo) return queryBuilder;

    // `%` e `_` digitados são texto, não curinga do LIKE.
    const like = `%${termo.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const condicoes = [
      'entity.cod_enrolled LIKE :busca',
      `(entity.useSocialName = 1 AND (entity.socialName LIKE :busca OR CONCAT(entity.socialName, ' ', entity.lastName) LIKE :busca))`,
      `((entity.useSocialName = 0 OR entity.useSocialName IS NULL) AND CONCAT(entity.firstName, ' ', entity.lastName) LIKE :busca)`,
    ];
    if (search.incluirEmail) condicoes.push('users.email LIKE :busca');

    return queryBuilder.andWhere(`(${condicoes.join(' OR ')})`, {
      busca: like,
    });
  }

  /**
   * Aplica os filtros da listagem de matriculados (ano letivo + filtros do
   * grid) num query builder ja construido.
   *
   * Existe para que a listagem paginada e a exportacao usem exatamente o mesmo
   * criterio — divergir aqui significa a planilha nao bater com a tela.
   */
  private applyEnrolledFilters(
    queryBuilder: SelectQueryBuilder<StudentCourse>,
    {
      year,
      filters,
      search,
    }: { year?: number; filters?: Filter[]; search?: BuscaDeMatriculados },
  ): SelectQueryBuilder<StudentCourse> {
    if (year !== undefined && year !== null) {
      queryBuilder = queryBuilder.andWhere('course_period.year = :year', {
        year,
      });
    }

    queryBuilder = StudentCourseRepository.applyEnrolledSearch(
      queryBuilder,
      search,
    );

    if (!filters || filters.length === 0) {
      return queryBuilder;
    }

    // O nome do bind leva o indice: com nome fixo, um segundo filtro
    // sobrescreveria o primeiro silenciosamente. Hoje so chega um, mas a
    // prevencao e de graca.
    filters.forEach((filter, index) => {
      const bind = `filterValue_${index}`;
      if (filter.field === 'class') {
        queryBuilder = queryBuilder.andWhere(`class.name LIKE :${bind}`, {
          [bind]: `%${filter.value}%`,
        });
      } else if (filter.field === 'birthday') {
        const dateValue = new Date(filter.value).toISOString().slice(0, 10); // "YYYY-MM-DD"
        const operadores: Record<string, string> = {
          is: '=',
          after: '>',
          before: '<',
        };
        const operador = operadores[filter.operator];
        if (operador) {
          queryBuilder = queryBuilder.andWhere(
            `DATE(entity.birthday) ${operador} :${bind}`,
            { [bind]: dateValue },
          );
        }
      } else {
        const column = StudentCourseRepository.FILTERABLE_FIELDS[filter.field];
        if (!column) {
          throw new HttpException(
            `Filtro não suportado: ${filter.field}`,
            HttpStatus.BAD_REQUEST,
          );
        }
        queryBuilder = queryBuilder.andWhere(`${column} LIKE :${bind}`, {
          [bind]: `%${filter.value}%`,
        });
      }
    });

    return queryBuilder;
  }

  override async findAllBy({
    page,
    limit,
    where,
    orderBy,
    filters,
    year,
    search,
  }: GetAllWhereInput & {
    year?: number;
    search?: BuscaDeMatriculados;
  }): Promise<GetAllOutput<StudentCourse>> {
    let queryBuilder = this.repository
      .createQueryBuilder('entity')
      .skip((page - 1) * limit)
      .take(limit)
      .leftJoinAndSelect('entity.class', 'class')
      .leftJoinAndSelect('class.coursePeriod', 'course_period')
      .leftJoinAndSelect('entity.inscriptionCourse', 'inscription_course')
      .innerJoin('entity.user', 'users')
      .addSelect([
        'users.id',
        'users.email',
        'users.phone',
        'users.state',
        'users.city',
      ])
      .where({ ...where })
      .andWhere('entity.deletedAt IS NULL');

    let queryBuilderCount = this.repository
      .createQueryBuilder('entity')
      .leftJoinAndSelect('entity.class', 'class')
      .leftJoinAndSelect('class.coursePeriod', 'course_period')
      .leftJoinAndSelect('entity.inscriptionCourse', 'inscription_course')
      .innerJoin('entity.user', 'users')
      .where({ ...where })
      .andWhere('entity.deletedAt IS NULL');

    // A montagem dos filtros e compartilhada com a exportacao: se cada fluxo
    // montasse o seu, o usuario veria X na tela e baixaria Y.
    queryBuilder = this.applyEnrolledFilters(queryBuilder, {
      year,
      filters,
      search,
    });
    queryBuilderCount = this.applyEnrolledFilters(queryBuilderCount, {
      year,
      filters,
      search,
    });

    queryBuilder = StudentCourseRepository.applyEnrolledOrder(
      queryBuilder,
      orderBy,
    );

    const [data, totalItems] = await Promise.all([
      queryBuilder.getMany(),
      queryBuilderCount.getCount(),
    ]);
    return {
      data,
      page,
      limit,
      totalItems,
    };
  }

  /**
   * Um lote da listagem de matriculados, para a exportacao.
   *
   * Nao calcula o total: a exportacao nao precisa dele, e o `getCount` do
   * `findAllBy` custaria uma query a mais por lote.
   *
   * Usa a mesma montagem de filtros da listagem, com `cod_enrolled` como
   * desempate final — sem ele, registros empatados no campo ordenado podem
   * trocar de posicao entre um lote e outro e aparecer duas vezes ou nenhuma.
   */
  async findEnrolledBatchForExport({
    where,
    orderBy,
    filters,
    year,
    search,
    offset,
    limit,
    joins,
  }: {
    where: object;
    orderBy?: Sort;
    filters?: Filter[];
    year?: number;
    search?: BuscaDeMatriculados;
    offset: number;
    limit: number;
    joins?: Set<ExportJoin>;
  }): Promise<StudentCourse[]> {
    let queryBuilder = this.repository
      .createQueryBuilder('entity')
      .leftJoinAndSelect('entity.class', 'class')
      .leftJoinAndSelect('class.coursePeriod', 'course_period')
      .leftJoinAndSelect('entity.inscriptionCourse', 'inscription_course')
      .innerJoin('entity.user', 'users')
      // Campos listados um a um de proposito: `leftJoinAndSelect` traria a
      // coluna de senha junto.
      .addSelect(['users.id', 'users.email', 'users.lastAccess'])
      .where({ ...where })
      .andWhere('entity.deletedAt IS NULL');

    // Os joins entram so quando alguma coluna pedida precisa deles: puxa-los
    // sempre encareceria a exportacao de quem nao os selecionou.
    if (joins?.has('legalGuardian')) {
      queryBuilder = queryBuilder.leftJoinAndSelect(
        'entity.legalGuardian',
        'legalGuardian',
      );
    }
    if (joins?.has('cancellationLog')) {
      queryBuilder = queryBuilder.leftJoinAndSelect(
        'entity.logs',
        'log',
        'log.applicationStatus = :logCancelado',
        { logCancelado: StatusApplication.EnrollmentCancelled },
      );
    }

    queryBuilder = this.applyEnrolledFilters(queryBuilder, {
      year,
      filters,
      search,
    });

    // Mesma whitelist da listagem: a exportacao recebe o `sort[field]` pelos
    // mesmos query params, entao herdaria o mesmo problema.
    queryBuilder = StudentCourseRepository.applyEnrolledOrder(
      queryBuilder,
      orderBy,
    );
    if (orderBy?.field && orderBy.field !== 'cod_enrolled') {
      queryBuilder = queryBuilder.addOrderBy('entity.cod_enrolled', 'DESC');
    }

    return queryBuilder.skip(offset).take(limit).getMany();
  }

  /**
   * O registro `id` (estudante, turma ou processo seletivo — os três têm
   * `partner_prep_course_id`) é DESTE cursinho? `false` também se não existir:
   * quem chama responde 404 nos dois casos, de propósito.
   */
  async doCursinho(
    entidade: EntityTarget<ObjectLiteral>,
    id: string,
    partnerPrepCourseId: string,
  ): Promise<boolean> {
    const total = await this.repository.manager
      .getRepository(entidade)
      .createQueryBuilder('registro')
      .innerJoin('registro.partnerPrepCourse', 'cursinho')
      .where('registro.id = :id', { id })
      .andWhere('cursinho.id = :partnerPrepCourseId', { partnerPrepCourseId })
      .getCount();
    return total > 0;
  }

  override async findOneBy(where: object): Promise<StudentCourse> {
    return await this.repository
      .createQueryBuilder('entity')
      .where({ ...where })
      .leftJoinAndSelect('entity.inscriptionCourse', 'inscriptionCourse')
      .leftJoinAndSelect('entity.class', 'class')
      .leftJoinAndSelect('class.coursePeriod', 'course_period')
      .getOne();
  }

  async scheduleEnrolled(
    studentsId: string[],
    data_start: Date,
    data_end: Date,
  ) {
    if (!studentsId || studentsId.length === 0) {
      throw new Error('The studentsId list cannot be empty.');
    }

    await this.repository
      .createQueryBuilder('entity')
      .update()
      .set({
        selectEnrolledAt: data_start,
        limitEnrolledAt: data_end,
        applicationStatus: StatusApplication.CalledForEnrollment,
        selectEnrolled: false,
        updatedAt: new Date(),
      })
      .where('id IN (:...studentsId)', { studentsId })
      .execute();
  }

  /**
   * Matricula com o número dado, só se o estudante ainda espera a confirmação.
   * `false`: outra confirmação chegou antes, e o número dela não pode ser
   * trocado (tickets/085).
   */
  async matricularComNumero(id: string, numero: string): Promise<boolean> {
    const { affected } = await this.repository
      .createQueryBuilder()
      .update()
      .set({
        applicationStatus: StatusApplication.Enrolled,
        cod_enrolled: numero,
        updatedAt: new Date(),
      })
      .where('id = :id', { id })
      .andWhere('applicationStatus = :status', {
        status: StatusApplication.DeclaredInterest,
      })
      .execute();
    return affected > 0;
  }

  /**
   * O maior número de matrícula entre `primeiro` e `ultimo`, ou `null` se a
   * faixa está vazia (tickets/085). Compara como número: um código fora do
   * padrão ("SEED-013") vale 0 e fica de fora da faixa.
   */
  async getLastEnrollmentNumber(
    primeiro: number,
    ultimo: number,
  ): Promise<number | null> {
    const numero = 'CAST(student_course.cod_enrolled AS UNSIGNED)';
    const { maior } = await this.repository
      .createQueryBuilder('student_course')
      .select(`MAX(${numero})`, 'maior')
      .where(`${numero} BETWEEN :primeiro AND :ultimo`, { primeiro, ultimo })
      .getRawOne<{ maior: string | null }>();

    return maior === null ? null : Number(maior);
  }

  async findAllCompletedBy(where: object): Promise<StudentCourse[]> {
    return await this.repository
      .createQueryBuilder('entity')
      .where({ ...where })
      .innerJoin('entity.user', 'users')
      .addSelect(['users.email'])
      .innerJoinAndSelect('entity.partnerPrepCourse', 'partnerPrepCourse')
      .innerJoinAndSelect('partnerPrepCourse.geo', 'geo')
      .innerJoin('entity.inscriptionCourse', 'inscriptionCourse')
      .addSelect(['inscriptionCourse.id'])
      .getMany();
  }

  async findOneToSendEmail(id: string): Promise<StudentCourse> {
    return await this.repository
      .createQueryBuilder('entity')
      .where({ id })
      .innerJoin('entity.user', 'users')
      .addSelect(['users.email'])
      .innerJoinAndSelect('entity.partnerPrepCourse', 'partnerPrepCourse')
      .innerJoinAndSelect('partnerPrepCourse.geo', 'geo')
      .innerJoin('entity.inscriptionCourse', 'inscriptionCourse')
      .addSelect(['inscriptionCourse.id'])
      .leftJoinAndSelect('entity.logs', 'logs')
      .getOne();
  }

  async getNotConfirmedEnrolled(): Promise<StudentCourse[]> {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return await this.repository
      .createQueryBuilder('entity')
      .where('entity.limitEnrolledAt <= :today', { today })
      .andWhere('entity.applicationStatus = :status', {
        status: StatusApplication.CalledForEnrollment,
      })
      .getMany();
  }

  async notConfirmedEnrolled() {
    const today = new Date();
    today.setHours(0, 0, 0, 0); // Zera a hora para comparar só a data

    await this.repository
      .createQueryBuilder('entity')
      .update()
      .set({
        applicationStatus: StatusApplication.MissedDeadline,
        updatedAt: new Date(),
      })
      .where('limitEnrolledAt <= :today', { today })
      .andWhere('applicationStatus = :status', {
        status: StatusApplication.CalledForEnrollment,
      })
      .execute();
  }

  async getStudentByUserIdAndInscriptionId(
    userId: string,
    inscriptionId: string,
  ) {
    return await this.repository
      .createQueryBuilder('entity')
      .innerJoin('entity.user', 'user')
      .addSelect(['user.id'])
      .innerJoin('entity.inscriptionCourse', 'inscriptionCourse')
      .addSelect(['inscriptionCourse.id'])
      .where('user.id = :userId', { userId })
      .andWhere('inscriptionCourse.id = :inscriptionId', { inscriptionId })
      .getOne();
  }

  async getTotalEntity() {
    return this.repository
      .createQueryBuilder('entity')
      .where('entity.deletedAt IS NULL')
      .getCount();
  }

  async getTotalEnrolled() {
    return this.repository
      .createQueryBuilder('entity')
      .where('entity.cod_enrolled IS NOT NULL')
      .getCount();
  }

  // O innerJoin descarta inscricoes sem processo seletivo (contam como teste).
  // deletedAt nao e @DeleteDateColumn, entao processos removidos continuam no
  // join e valem pelo proprio isTest.
  // `cursinhoId` opcional (tickets/044): sem ele, a plataforma inteira.
  async getTotalNonTest(cursinhoId?: string) {
    const qb = this.repository
      .createQueryBuilder('entity')
      .innerJoin('entity.inscriptionCourse', 'inscriptionCourse')
      .where('entity.deletedAt IS NULL')
      .andWhere('inscriptionCourse.isTest = :isTest', { isTest: false });
    if (cursinhoId) {
      qb.andWhere('entity.partner_prep_course_id = :cursinhoId', {
        cursinhoId,
      });
    }
    return qb.getCount();
  }

  async getTotalEnrolledNonTest(cursinhoId?: string) {
    const qb = this.repository
      .createQueryBuilder('entity')
      .innerJoin('entity.inscriptionCourse', 'inscriptionCourse')
      .where('entity.deletedAt IS NULL')
      .andWhere('entity.cod_enrolled IS NOT NULL')
      .andWhere('inscriptionCourse.isTest = :isTest', { isTest: false });
    if (cursinhoId) {
      qb.andWhere('entity.partner_prep_course_id = :cursinhoId', {
        cursinhoId,
      });
    }
    return qb.getCount();
  }

  async entityByStatus(status: StatusApplication) {
    return this.repository
      .createQueryBuilder('entity')
      .where('entity.deletedAt IS NULL')
      .andWhere('entity.applicationStatus = :status', { status })
      .getCount();
  }

  async updateStudentStatus(
    studentIds: string[],
    status: StatusApplication,
  ): Promise<void> {
    if (!studentIds || studentIds.length === 0) {
      return;
    }

    await this.repository
      .createQueryBuilder('entity')
      .update()
      .set({
        applicationStatus: status,
        updatedAt: new Date(),
      })
      .where('id IN (:...studentIds)', { studentIds })
      .execute();
  }

  async getRegistrationMonitoring(userId: string) {
    return await this.repository
      .createQueryBuilder('entity')
      .where('entity.userId = :userId', { userId })
      .innerJoinAndSelect('entity.inscriptionCourse', 'inscriptionCourse')
      .innerJoinAndSelect('entity.partnerPrepCourse', 'partnerPrepCourse')
      .innerJoinAndSelect('partnerPrepCourse.geo', 'geo')
      .leftJoinAndSelect('entity.logs', 'logs')
      //fazer order by createdAt Asc para logs
      .orderBy('logs.createdAt', 'ASC')
      .addOrderBy('entity.createdAt', 'DESC')
      .getMany();
  }

  async findOneForCertificate(id: string): Promise<StudentCourse> {
    return await this.repository
      .createQueryBuilder('entity')
      .where('entity.id = :id', { id })
      .innerJoinAndSelect('entity.user', 'user')
      .innerJoinAndSelect('entity.partnerPrepCourse', 'partnerPrepCourse')
      .innerJoinAndSelect('partnerPrepCourse.geo', 'geo')
      .innerJoinAndSelect('entity.class', 'class')
      .innerJoinAndSelect('class.coursePeriod', 'course_period')
      .getOne();
  }

  async findOneByCpfAndEnrollmentCode(
    cpf: string,
    enrollmentCode: string,
  ): Promise<StudentCourse> {
    const numero = parseEnrollmentNumber(enrollmentCode);
    if (!numero) return null;

    return await this.repository
      .createQueryBuilder('entity')
      .where('entity.cpf = :cpf', { cpf })
      .andWhere('entity.cod_enrolled = :numero', { numero })
      .innerJoinAndSelect('entity.user', 'user')
      .innerJoinAndSelect('entity.partnerPrepCourse', 'partnerPrepCourse')
      .innerJoinAndSelect('partnerPrepCourse.geo', 'geo')
      .leftJoinAndSelect('entity.class', 'class')
      .leftJoinAndSelect('class.coursePeriod', 'course_period')
      .getOne();
  }

  async findByEnrollmentCodeAndPrepCourse(
    enrollmentCode: string,
    prepCourseId: string,
  ): Promise<StudentCourse> {
    const numero = parseEnrollmentNumber(enrollmentCode);
    if (!numero) return null;

    return await this.repository
      .createQueryBuilder('entity')
      .where('entity.cod_enrolled = :numero', { numero })
      .innerJoinAndSelect('entity.user', 'user')
      .innerJoinAndSelect('entity.partnerPrepCourse', 'partnerPrepCourse')
      .andWhere('partnerPrepCourse.id = :prepCourseId', { prepCourseId })
      .getOne();
  }

  /**
   * Estudante de um cursinho específico, com a turma carregada.
   *
   * O escopo por cursinho não é conveniência: é o que impede um colaborador de
   * enviar cartão para um estudante de outro cursinho.
   */
  async findByUserIdAndPrepCourse(
    userId: string,
    prepCourseId: string,
  ): Promise<StudentCourse | null> {
    return await this.repository
      .createQueryBuilder('entity')
      .innerJoin('entity.user', 'user')
      .where('user.id = :userId', { userId })
      .innerJoin('entity.partnerPrepCourse', 'partnerPrepCourse')
      .andWhere('partnerPrepCourse.id = :prepCourseId', { prepCourseId })
      .leftJoinAndSelect('entity.class', 'class')
      .getOne();
  }

  /**
   * Os estudantes de um recorte, com o que o relatório precisa mostrar, numa
   * consulta só. Uma por estudante mataria a rota.
   *
   * ⚠️ A turma entra por `leftJoin`: `StudentCourse.class` é opcional, e um
   * `innerJoin` faria o estudante sem turma sumir do relatório geral do
   * cursinho — onde ele é exatamente quem precisa aparecer.
   */
  /**
   * Busca de estudante para o autocomplete do envio de cartão.
   *
   * ⚠️ **O `prepCourseId` não é filtro de conveniência — é o gate.** Ele vem do
   * JWT do colaborador (via `resolveCursinhoIdByUserId`), nunca da requisição,
   * e é o que impede um cursinho de enxergar estudante de outro ao digitar um
   * nome comum.
   *
   * ⚠️ Só `Enrolled` e não apagado: o cartão só é ENVIADO para quem está
   * matriculado. Depois de enviado ele vale para sempre — o relatório lista o
   * estudante mesmo que a matrícula seja cancelada ou encerrada (tickets/036).
   *
   * ⚠️ O nome é casado por `CONCAT(firstName, ' ', lastName)` **e** pelo
   * `socialName`: comparar só os campos separados faria "Ana Silva" não achar
   * ninguém, porque nenhuma coluna sozinha contém o espaço.
   */
  async buscarParaEnvioDeCartao(
    termo: string,
    prepCourseId: string,
    limite: number,
  ): Promise<StudentCourse[]> {
    // ⚠️ Escapa os curingas do LIKE. Sem isto um `%` digitado casa com tudo e
    // um `_` casa com qualquer caractere — a busca devolveria gente que não
    // corresponde ao que foi escrito.
    const escapado = termo.replace(/[\\%_]/g, (c) => `\\${c}`);
    const padrao = `%${escapado}%`;

    return (
      this.repository
        .createQueryBuilder('entity')
        .innerJoin('entity.partnerPrepCourse', 'ppc')
        .where('ppc.id = :prepCourseId', { prepCourseId })
        .innerJoin('entity.user', 'user')
        .addSelect(['user.id'])
        .leftJoin('entity.class', 'class')
        .addSelect(['class.id', 'class.name'])
        .andWhere('entity.applicationStatus = :status', {
          status: StatusApplication.Enrolled,
        })
        .andWhere('entity.deletedAt IS NULL')
        .andWhere(
          `(entity.cod_enrolled LIKE :padrao
          OR CONCAT(entity.firstName, ' ', entity.lastName) LIKE :padrao
          OR entity.socialName LIKE :padrao)`,
          { padrao },
        )
        // ⚠️ Ordem estável: sem ela o MySQL pode devolver dez quaisquer entre os
        // que casam, e a mesma busca daria listas diferentes a cada tecla.
        .orderBy('entity.cod_enrolled', 'ASC')
        .limit(limite)
        .getMany()
    );
  }

  /**
   * Os `userId` de quem está ou ESTEVE na turma, em qualquer status — o recorte
   * de turma do relatório do cartão (tickets/036).
   *
   * ⚠️ Não filtra `Matriculado`, e é esse o ponto: o cartão enviado vale para
   * sempre. Quem cancelou ou teve a matrícula encerrada continua com a turma no
   * registro, e o relatório de um ano atrás tem de continuar mostrando o que ele
   * fez.
   */
  async findUsuariosDaTurmaParaRelatorio(
    prepCourseId: string,
    classId: string,
  ): Promise<string[]> {
    const linhas = await this.repository
      .createQueryBuilder('entity')
      .select('entity.userId', 'userId')
      .innerJoin('entity.partnerPrepCourse', 'ppc')
      .innerJoin('entity.class', 'class')
      .where('ppc.id = :prepCourseId', { prepCourseId })
      .andWhere('class.id = :classId', { classId })
      .andWhere('entity.deletedAt IS NULL')
      .distinct(true)
      .getRawMany<{ userId: string }>();
    return linhas.map((l) => l.userId);
  }

  /**
   * Os estudantes destes usuários no cursinho, em QUALQUER status — para
   * hidratar a linha do cartão de quem não está mais matriculado (tickets/036).
   * Mesmos campos do `findEnrolledForRelatorio`.
   */
  async findPorUsuariosParaRelatorio(
    prepCourseId: string,
    userIds: string[],
  ): Promise<StudentCourse[]> {
    if (userIds.length === 0) return [];
    return this.repository
      .createQueryBuilder('entity')
      .innerJoin('entity.partnerPrepCourse', 'ppc')
      .where('ppc.id = :prepCourseId', { prepCourseId })
      .andWhere('entity.user_id IN (:...userIds)', { userIds })
      .innerJoin('entity.user', 'user')
      .addSelect(['user.id'])
      .leftJoin('entity.class', 'class')
      .addSelect(['class.id', 'class.name'])
      .andWhere('entity.deletedAt IS NULL')
      .getMany();
  }

  /**
   * A turma ATUAL de cada usuário (tickets/042, card 14): para enfileirar os
   * indicadores das turmas cuja nota mudou no recálculo por anulação. Só quem
   * tem turma; qualquer status (quem saiu da turma continua contando nela).
   */
  async findTurmasDosUsuarios(
    userIds: string[],
  ): Promise<{ userId: string; classId: string }[]> {
    if (userIds.length === 0) return [];
    const linhas = await this.repository
      .createQueryBuilder('entity')
      // ⚠️ Pela relação, nunca pelo nome da coluna (`classId`, herdado da
      // migração 1739972656373) — ver o docblock do topo deste arquivo.
      .innerJoin('entity.class', 'class')
      .select('entity.user_id', 'userId')
      .addSelect('class.id', 'classId')
      .where('entity.user_id IN (:...userIds)', { userIds })
      .andWhere('entity.deletedAt IS NULL')
      .getRawMany<{ userId: string; classId: string }>();
    return linhas;
  }

  async findEnrolledForRelatorio(
    prepCourseId: string,
    classId?: string,
  ): Promise<StudentCourse[]> {
    const qb = this.repository
      .createQueryBuilder('entity')
      .innerJoin('entity.partnerPrepCourse', 'ppc')
      .where('ppc.id = :prepCourseId', { prepCourseId })
      .innerJoin('entity.user', 'user')
      .addSelect(['user.id'])
      .leftJoin('entity.class', 'class')
      .addSelect(['class.id', 'class.name'])
      .andWhere('entity.applicationStatus = :status', {
        status: StatusApplication.Enrolled,
      })
      .andWhere('entity.deletedAt IS NULL');

    if (classId !== undefined) {
      qb.andWhere('class.id = :classId', { classId });
    }

    return qb.getMany();
  }

  async findOneWithPartnerPrep(id: string): Promise<StudentCourse | null> {
    return this.repository
      .createQueryBuilder('entity')
      .where('entity.id = :id', { id })
      .leftJoinAndSelect('entity.partnerPrepCourse', 'partnerPrepCourse')
      .leftJoinAndSelect('partnerPrepCourse.geo', 'geo')
      .getOne();
  }

  /**
   * Situação do usuário em cada processo de `inscriptionIds` em que ele se
   * inscreveu — a coluna "Status" de "Processos seletivos abertos".
   */
  async findStatusByUserInInscriptions(
    userId: string,
    inscriptionIds: string[],
  ): Promise<{ inscriptionId: string; status: StatusApplication }[]> {
    if (inscriptionIds.length === 0) return [];
    return this.repository
      .createQueryBuilder('entity')
      .innerJoin('entity.inscriptionCourse', 'ic')
      .select('ic.id', 'inscriptionId')
      .addSelect('entity.applicationStatus', 'status')
      .where('entity.userId = :userId', { userId })
      .andWhere('ic.id IN (:...inscriptionIds)', { inscriptionIds })
      .getRawMany();
  }

  /** A última inscrição da pessoa, em qualquer cursinho e situação. */
  async findLatestByUserId(userId: string): Promise<StudentCourse | null> {
    return this.repository.findOne({
      where: { userId, deletedAt: IsNull() },
      order: { createdAt: 'DESC' },
      loadEagerRelations: false,
    });
  }

  async findEnrolledByUserId(userId: string): Promise<StudentCourse | null> {
    return this.repository.findOne({
      where: {
        user: { id: userId },
        applicationStatus: StatusApplication.Enrolled,
      },
    });
  }

  async findAllEnrolledWithDetails(userId: string): Promise<StudentCourse[]> {
    return this.repository
      .createQueryBuilder('entity')
      .innerJoin('entity.user', 'user')
      .innerJoinAndSelect('entity.partnerPrepCourse', 'ppc')
      .innerJoinAndSelect('ppc.geo', 'geo')
      .leftJoinAndSelect('entity.class', 'class')
      .leftJoinAndSelect('class.coursePeriod', 'coursePeriod')
      .where('user.id = :userId', { userId })
      .andWhere('entity.applicationStatus = :status', {
        status: StatusApplication.Enrolled,
      })
      .getMany();
  }

  /** `cursinhoId` opcional: sem ele, a plataforma inteira (tickets/025). */
  async countStudentsCurrentlyEnrolled(cursinhoId?: string): Promise<number> {
    const qb = this.repository
      .createQueryBuilder('entity')
      .select('COUNT(DISTINCT entity.user_id)', 'count')
      .where('entity.applicationStatus = :status', {
        status: StatusApplication.Enrolled,
      });
    if (cursinhoId) {
      qb.andWhere('entity.partner_prep_course_id = :cursinhoId', {
        cursinhoId,
      });
    }
    const { count } = await qb.getRawOne<{ count: string }>();
    return parseInt(count, 10);
  }

  async countStudentsEffectivelyServed(cursinhoId?: string): Promise<number> {
    const qb = this.repository
      .createQueryBuilder('entity')
      .select('COUNT(DISTINCT entity.user_id)', 'count')
      .where('entity.applicationStatus IN (:...statuses)', {
        statuses: [
          StatusApplication.Enrolled,
          StatusApplication.EnrollmentCancelled,
          StatusApplication.EnrollmentClosed,
        ],
      });
    if (cursinhoId) {
      qb.andWhere('entity.partner_prep_course_id = :cursinhoId', {
        cursinhoId,
      });
    }
    const { count } = await qb.getRawOne<{ count: string }>();
    return parseInt(count, 10);
  }

  /** tickets/026, card 04: quem recebe o push de abertura do evento. */
  async alunosMatriculadosNo(partnerPrepCourseId: string): Promise<string[]> {
    const linhas = await this.repository
      .createQueryBuilder('entity')
      .select('DISTINCT entity.user_id', 'userId')
      .where('entity.partner_prep_course_id = :partnerPrepCourseId', {
        partnerPrepCourseId,
      })
      .andWhere('entity.applicationStatus = :status', {
        status: StatusApplication.Enrolled,
      })
      .getRawMany<{ userId: string }>();
    return linhas.map((l) => l.userId).filter(Boolean);
  }

  /** tickets/026: os cursinhos em que o aluno está MATRICULADO. */
  async cursinhosEmQueEstaMatriculado(userId: string): Promise<string[]> {
    const linhas = await this.repository
      .createQueryBuilder('entity')
      .select('DISTINCT entity.partner_prep_course_id', 'cursinhoId')
      .where('entity.user_id = :userId', { userId })
      .andWhere('entity.applicationStatus = :status', {
        status: StatusApplication.Enrolled,
      })
      .getRawMany<{ cursinhoId: string }>();
    return linhas.map((l) => l.cursinhoId).filter(Boolean);
  }

  /**
   * A outra matrícula ATIVA do usuário, em qualquer cursinho (tickets/035), com
   * o que a mensagem de bloqueio cita: o nome do cursinho e o período letivo da
   * turma.
   *
   * ⚠️ `exceto` é o próprio registro que se quer matricular ou reativar — ele
   * não pode bloquear a si mesmo.
   */
  async buscarOutraMatriculaAtiva(
    userId: string,
    exceto: string,
  ): Promise<StudentCourse | null> {
    return this.repository
      .createQueryBuilder('entity')
      .where('entity.user_id = :userId', { userId })
      .andWhere('entity.id != :exceto', { exceto })
      .andWhere('entity.applicationStatus = :status', {
        status: StatusApplication.Enrolled,
      })
      .andWhere('entity.deletedAt IS NULL')
      .leftJoin('entity.partnerPrepCourse', 'ppc')
      .addSelect('ppc.id')
      .leftJoin('ppc.geo', 'geo')
      .addSelect(['geo.id', 'geo.name'])
      .leftJoin('entity.class', 'class')
      .addSelect(['class.id', 'class.name'])
      .leftJoin('class.coursePeriod', 'period')
      .addSelect([
        'period.id',
        'period.name',
        'period.year',
        'period.startDate',
        'period.endDate',
      ])
      .getOne();
  }

  /** tickets/025, card 05: aluno MATRICULADO naquele cursinho. */
  async ehAlunoMatriculadoNo(
    userId: string,
    partnerPrepCourseId: string,
  ): Promise<boolean> {
    const n = await this.repository
      .createQueryBuilder('entity')
      .where('entity.user_id = :userId', { userId })
      .andWhere('entity.partner_prep_course_id = :partnerPrepCourseId', {
        partnerPrepCourseId,
      })
      .andWhere('entity.applicationStatus = :status', {
        status: StatusApplication.Enrolled,
      })
      .getCount();
    return n > 0;
  }

  async existsByUserId(userId: string): Promise<boolean> {
    const count = await this.repository
      .createQueryBuilder('entity')
      .where('entity.user_id = :userId', { userId })
      .getCount();
    return count > 0;
  }

  /**
   * Correções cadastrais da matrícula (tickets/068 04), da mais recente para a
   * mais antiga, com o id de quem corrigiu (o nome depende do cursinho). O `changes` do `audit_logs` traz
   * `{ justificativa, campos: { campo: { antes, depois } } }`.
   */
  async alteracoesCadastrais(studentId: string): Promise<
    {
      data: Date;
      porId: string | null;
      justificativa: string;
      campos: Record<string, { antes: unknown; depois: unknown }>;
    }[]
  > {
    const linhas: { data: Date; porId: string | null; changes: unknown }[] =
      await this._entityManager.query(
        `SELECT a.created_at AS data,
                a.updated_by AS porId,
                a.changes AS changes
           FROM audit_logs a
          WHERE a.entity_type = 'StudentCourse' AND a.entity_id = ?
          ORDER BY a.created_at DESC`,
        [studentId],
      );
    return linhas.map((l) => {
      // gravado com JSON.stringify numa coluna json: o driver pode devolver
      // texto (às vezes duas vezes codificado) ou objeto
      let c: unknown = l.changes;
      while (typeof c === 'string') c = JSON.parse(c);
      const changes = (c ?? {}) as {
        justificativa?: string;
        campos?: Record<string, { antes: unknown; depois: unknown }>;
      };
      return {
        data: l.data,
        porId: l.porId,
        justificativa: changes.justificativa ?? '',
        campos: changes.campos ?? {},
      };
    });
  }

  async findOneWithFullDetails(id: string): Promise<StudentCourse> {
    return await this.repository
      .createQueryBuilder('entity')
      .where('entity.id = :id', { id })
      .leftJoinAndSelect('entity.user', 'user')
      .leftJoin('entity.partnerPrepCourse', 'partnerPrepCourse')
      .addSelect(['partnerPrepCourse.id'])
      .leftJoinAndSelect('entity.legalGuardian', 'legalGuardian')
      // só o id: a correção cadastral (068/04) limpa o cache da turma
      .leftJoin('entity.class', 'class')
      .addSelect(['class.id'])
      .leftJoinAndSelect('entity.logs', 'logs')
      .leftJoinAndSelect('entity.documents', 'documents')
      .orderBy('logs.created_at', 'DESC')
      .addOrderBy('documents.created_at', 'DESC')
      .getOne();
  }

  /** `cursinhoId` opcional (tickets/044): sem ele, a plataforma inteira. */
  async aggregateStudentCourseByPeriod(
    groupBy: Period,
    cursinhoId?: string,
  ): Promise<AggregateStudentCoursePeriodDtoOutput[]> {
    let inscriptionDateExpr: string;
    let enrolmentDateExpr: string;

    switch (groupBy) {
      case 'day':
        inscriptionDateExpr = `DATE_FORMAT(sc.created_at, '%Y-%m-%d')`;
        enrolmentDateExpr = `DATE_FORMAT(sc.selectEnrolledAt, '%Y-%m-%d')`;
        break;

      case 'month':
        inscriptionDateExpr = `DATE_FORMAT(sc.created_at, '%Y-%m')`;
        enrolmentDateExpr = `DATE_FORMAT(sc.selectEnrolledAt, '%Y-%m')`;
        break;

      case 'year':
        inscriptionDateExpr = `CAST(YEAR(sc.created_at) AS CHAR)`;
        enrolmentDateExpr = `CAST(YEAR(sc.selectEnrolledAt) AS CHAR)`;
        break;

      default:
        throw new Error('Invalid groupBy value');
    }

    const doCursinho = <T extends SelectQueryBuilder<StudentCourse>>(qb: T) =>
      cursinhoId
        ? qb.andWhere('sc.partner_prep_course_id = :cursinhoId', { cursinhoId })
        : qb;

    const inscriptions = await doCursinho(
      this.repository
        .createQueryBuilder('sc')
        .select(inscriptionDateExpr, 'period')
        .addSelect('COUNT(*)', 'totalInscriptions')
        .where('1 = 1'),
    )
      .groupBy('period')
      .orderBy('period', 'ASC')
      .getRawMany();

    const enrolments = await doCursinho(
      this.repository
        .createQueryBuilder('sc')
        .select(enrolmentDateExpr, 'period')
        .addSelect('COUNT(*)', 'totalEnrolments')
        .where('sc.selectEnrolledAt IS NOT NULL'),
    )
      .groupBy('period')
      .orderBy('period', 'ASC')
      .getRawMany();

    const periodsMap = new Map<string, AggregateStudentCoursePeriodDtoOutput>();

    for (const row of inscriptions) {
      periodsMap.set(row.period, {
        period: row.period,
        totalInscriptions: Number(row.totalInscriptions),
        totalEnrolments: 0,
        cumulativeEnrolmentsTotal: 0,
        cumulativeInscriptionsTotal: 0,
      });
    }

    for (const row of enrolments) {
      const existing = periodsMap.get(row.period);

      if (existing) {
        existing.totalEnrolments = Number(row.totalEnrolments);
      } else {
        periodsMap.set(row.period, {
          period: row.period,
          totalInscriptions: 0,
          totalEnrolments: Number(row.totalEnrolments),
          cumulativeEnrolmentsTotal: 0,
          cumulativeInscriptionsTotal: 0,
        });
      }
    }

    const sorted = [...periodsMap.values()].sort((a, b) =>
      a.period.localeCompare(b.period),
    );

    const fullSeries = buildFullSeries(groupBy, sorted);

    let cumulativeInscriptions = 0;
    let cumulativeEnrolments = 0;

    return fullSeries.map((item) => {
      cumulativeInscriptions += item.totalInscriptions;
      cumulativeEnrolments += item.totalEnrolments ?? 0;

      return {
        period: item.period,
        totalInscriptions: item.totalInscriptions,
        totalEnrolments: item.totalEnrolments,
        cumulativeInscriptionsTotal: cumulativeInscriptions,
        cumulativeEnrolmentsTotal: cumulativeEnrolments,
      };
    });
  }
}
