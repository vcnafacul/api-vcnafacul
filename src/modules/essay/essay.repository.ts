import { Injectable } from '@nestjs/common';
import { InjectEntityManager } from '@nestjs/typeorm';
import { EntityManager, Repository, SelectQueryBuilder } from 'typeorm';
import { BaseRepository } from '../../shared/modules/base/base.repository';
import { Essay } from './entities/essay.entity';
import { EssayReview } from './entities/essay-review.entity';

type FiltroDeRedacoes = { themeId?: string; status?: string; search?: string };

/** O autor na lista de redações: nome da matrícula, e-mail da conta. */
export type EssayComAutor = Omit<Essay, 'studentCourse'> & {
  user: { id: string; firstName: string; lastName: string; email: string };
};

const comAutor = ({ studentCourse: s, ...essay }: Essay): EssayComAutor => ({
  ...(essay as Essay),
  user: {
    id: s.userId,
    firstName: s.useSocialName && s.socialName ? s.socialName : s.firstName,
    lastName: s.lastName,
    email: s.user.email,
  },
});

/** tickets/073 00: do revisor, só id e e-mail; o nome vem à parte (07a). */
const CAMPOS_DO_REVISOR = ['reviewer.id', 'reviewer.email'];

@Injectable()
export class EssayRepository extends BaseRepository<Essay> {
  private readonly reviewRepo: Repository<EssayReview>;

  constructor(
    @InjectEntityManager()
    protected readonly _entityManager: EntityManager,
  ) {
    super(_entityManager.getRepository(Essay));
    this.reviewRepo = _entityManager.getRepository(EssayReview);
  }

  findEssayById(id: string): Promise<Essay | null> {
    return this.repository
      .createQueryBuilder('essay')
      .innerJoin('essay.studentCourse', 'sc')
      .addSelect(['sc.id', 'sc.userId'])
      .leftJoinAndSelect('essay.theme', 'theme')
      .leftJoinAndSelect('essay.reviews', 'reviews')
      .leftJoin('reviews.reviewer', 'reviewer')
      .addSelect(CAMPOS_DO_REVISOR)
      .where('essay.id = :id', { id })
      .getOne();
  }

  findByStudentAndTheme(
    studentCourseId: string,
    themeId: string,
  ): Promise<Essay | null> {
    return this.repository.findOne({ where: { studentCourseId, themeId } });
  }

  async findByUser(
    userId: string,
    page: number,
    limit: number,
  ): Promise<{ data: Essay[]; total: number }> {
    const [data, totalItems] = await Promise.all([
      this.repository
        .createQueryBuilder('essay')
        .leftJoinAndSelect('essay.theme', 'theme')
        .leftJoinAndSelect('essay.reviews', 'reviews')
        .leftJoin('reviews.reviewer', 'reviewer')
        .addSelect(CAMPOS_DO_REVISOR)
        .innerJoin('essay.studentCourse', 'sc')
        .where('sc.userId = :userId', { userId })
        .andWhere('essay.deletedAt IS NULL')
        .orderBy('essay.createdAt', 'DESC')
        .skip((page - 1) * limit)
        .take(limit)
        .getMany(),
      this.repository
        .createQueryBuilder('essay')
        .innerJoin('essay.studentCourse', 'sc')
        .where('sc.userId = :userId', { userId })
        .andWhere('essay.deletedAt IS NULL')
        .getCount(),
    ]);
    return { data, total: totalItems };
  }

  createReview(data: Partial<EssayReview>): EssayReview {
    return this.reviewRepo.create(data);
  }

  saveReview(review: EssayReview): Promise<EssayReview> {
    return this.reviewRepo.save(review);
  }

  private applyEssayFilters(
    qb: SelectQueryBuilder<Essay>,
    filters: FiltroDeRedacoes,
  ): void {
    if (filters.themeId) {
      qb.andWhere('essay.theme_id = :themeId', { themeId: filters.themeId });
    }
    if (filters.status) {
      qb.andWhere('essay.status = :status', { status: filters.status });
    }
    if (filters.search) {
      qb.andWhere(
        `(CONCAT(sc.firstName, ' ', sc.lastName) LIKE :search
          OR CONCAT(COALESCE(sc.socialName, ''), ' ', sc.lastName) LIKE :search
          OR user.email LIKE :search)`,
        { search: `%${filters.search}%` },
      );
    }
  }

  findAllEssays(
    page: number,
    limit: number,
    filters: FiltroDeRedacoes,
  ): Promise<{ data: EssayComAutor[]; total: number }> {
    return this.listar(page, limit, filters);
  }

  /** As redações escritas em matrículas do cursinho. */
  findEssaysByPrepCourse(
    prepCourseId: string,
    page: number,
    limit: number,
    filters: FiltroDeRedacoes,
  ): Promise<{ data: EssayComAutor[]; total: number }> {
    return this.listar(page, limit, filters, prepCourseId);
  }

  private async listar(
    page: number,
    limit: number,
    filters: FiltroDeRedacoes,
    prepCourseId?: string,
  ): Promise<{ data: EssayComAutor[]; total: number }> {
    const qb = this.repository
      .createQueryBuilder('essay')
      .leftJoinAndSelect('essay.theme', 'theme')
      .leftJoinAndSelect('essay.reviews', 'reviews')
      // a lista não oferece "Revisar" a quem já revisou (compara o e-mail)
      .leftJoin('reviews.reviewer', 'reviewer')
      .addSelect(CAMPOS_DO_REVISOR)
      .innerJoin('essay.studentCourse', 'sc')
      .addSelect(
        [
          'id',
          'userId',
          'firstName',
          'lastName',
          'socialName',
          'useSocialName',
        ].map((c) => `sc.${c}`),
      )
      .innerJoin('sc.user', 'user')
      .addSelect(['user.id', 'user.email'])
      .where('essay.deletedAt IS NULL');
    if (prepCourseId) {
      qb.andWhere('sc.partnerPrepCourse = :prepCourseId', { prepCourseId });
    }
    this.applyEssayFilters(qb, filters);

    const [data, total] = await qb
      .orderBy('essay.submittedAt', 'DESC')
      .skip((page - 1) * limit)
      .take(limit)
      .getManyAndCount();
    return { data: data.map(comAutor), total };
  }

  async updateEssayStatus(essayId: string, status: string): Promise<void> {
    await this.repository.update(essayId, { status } as any);
  }

  async findReviewsByEssayId(essayId: string): Promise<EssayReview[]> {
    return this.reviewRepo
      .createQueryBuilder('review')
      .leftJoin('review.reviewer', 'reviewer')
      .addSelect(CAMPOS_DO_REVISOR)
      .where('review.essayId = :essayId', { essayId })
      .orderBy('review.createdAt', 'ASC')
      .getMany();
  }

  /** O cursinho da matrícula em que cada redação foi escrita. */
  async cursinhosDasRedacoes(essayIds: string[]): Promise<Map<string, string>> {
    if (!essayIds.length) return new Map();
    const linhas = await this.repository
      .createQueryBuilder('essay')
      .innerJoin('essay.studentCourse', 'sc')
      .select('essay.id', 'id')
      .addSelect('sc.partner_prep_course_id', 'cursinhoId')
      .where('essay.id IN (:...essayIds)', { essayIds })
      .getRawMany<{ id: string; cursinhoId: string }>();
    return new Map(linhas.map((l) => [l.id, l.cursinhoId]));
  }

  async findUserEssaysForStats(userId: string): Promise<Essay[]> {
    return this.repository
      .createQueryBuilder('essay')
      .leftJoinAndSelect('essay.theme', 'theme')
      .leftJoin('essay.reviews', 'reviews')
      .addSelect([
        'reviews.id',
        'reviews.reviewType',
        'reviews.totalScore',
        'reviews.comp1Score',
        'reviews.comp2Score',
        'reviews.comp3Score',
        'reviews.comp4Score',
        'reviews.comp5Score',
        'reviews.createdAt',
      ])
      .innerJoin('essay.studentCourse', 'sc')
      .where('sc.userId = :userId', { userId })
      .andWhere('essay.deletedAt IS NULL')
      .andWhere('essay.status != :draft', { draft: 'DRAFT' })
      .orderBy('essay.submittedAt', 'ASC')
      .getMany();
  }
}
