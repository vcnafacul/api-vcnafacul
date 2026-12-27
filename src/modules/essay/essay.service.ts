import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectEntityManager } from '@nestjs/typeorm';
import { EntityManager } from 'typeorm';
import { EssayComAutor, EssayRepository } from './essay.repository';
import { EssayThemeService } from './essay-theme.service';
import { CreateEssayDto } from './dtos/create-essay.dto';
import { SubmitEssayDto } from './dtos/submit-essay.dto';
import { CreateEssayReviewDto } from './dtos/create-essay-review.dto';
import { CollaboratorRepository } from '../prepCourse/collaborator/collaborator.repository';
import { StudentCourse } from '../prepCourse/studentCourse/student-course.entity';
import { Essay } from './entities/essay.entity';
import { EssayReview } from './entities/essay-review.entity';
import { EssayStatus } from './enums/essay-status.enum';
import { ReviewType } from './enums/review-type.enum';
import { EssayInputType } from './enums/essay-input-type.enum';
import {
  AICorrectionResult,
  ESSAY_AI_PROVIDER,
  EssayAIProvider,
} from './ai/essay-ai.interface';
import { EnvService } from '../../shared/modules/env/env.service';
import { EssaySettingsService } from './essay-settings.service';
import { EmailService } from '../../shared/services/email/email.service';
import { BlobService } from '../../shared/services/blob/blob-service';
import { CacheService } from '../../shared/modules/cache/cache.service';

const chaveDaContagem = (userId: string, cursinhoId: string) =>
  `dashboard:essay-count:${userId}:${cursinhoId}`;

@Injectable()
export class EssayService {
  private readonly logger = new Logger(EssayService.name);

  constructor(
    private readonly essayRepo: EssayRepository,
    private readonly themeService: EssayThemeService,
    @Inject(ESSAY_AI_PROVIDER)
    private readonly aiProvider: EssayAIProvider,
    private readonly envService: EnvService,
    private readonly settingsService: EssaySettingsService,
    @InjectEntityManager()
    private readonly entityManager: EntityManager,
    private readonly emailService: EmailService,
    @Inject('BlobService')
    private readonly blobService: BlobService,
    private readonly cache: CacheService,
    private readonly collaboratorRepository: CollaboratorRepository,
  ) {}

  /**
   * O nome de quem corrigiu (tickets/073, decisão A): o de colaborador do
   * cursinho da redação, ou o apelido se a pessoa é do projeto.
   *
   * `firstName`/`lastName` ficam até o client ler `name` (saem no 08).
   */
  private async comNomeDoRevisor(reviews: EssayReview[]): Promise<void> {
    const corrigidas = reviews.filter((r) => r.reviewer);
    if (!corrigidas.length) return;
    const cursinhos = await this.essayRepo.cursinhosDasRedacoes([
      ...new Set(corrigidas.map((r) => r.essayId)),
    ]);
    const contatoDe = await this.collaboratorRepository.contatosNosCursinhos(
      corrigidas.map((r) => ({
        userId: r.reviewer.id,
        cursinhoId: cursinhos.get(r.essayId),
      })),
    );
    for (const r of corrigidas) {
      const { id, email } = r.reviewer;
      const name = contatoDe(id, cursinhos.get(r.essayId))?.name ?? '';
      Object.assign(r, {
        reviewer: { id, email, name, firstName: name, lastName: '' },
      });
    }
  }

  /** A matrícula ativa da pessoa (uma só, tickets/035); sem ela, 403. */
  private async matriculaAtiva(userId: string): Promise<string> {
    const [matricula] = await this.entityManager.query(
      `SELECT id FROM student_course
       WHERE user_id = ? AND applicationStatus = ? AND deleted_at IS NULL
       LIMIT 1`,
      [userId, 'Matriculado'],
    );
    if (!matricula) {
      throw new ForbiddenException(
        'Apenas alunos matriculados podem enviar redações',
      );
    }
    return matricula.id;
  }

  async create(dto: CreateEssayDto, userId: string): Promise<Essay> {
    const studentCourseId = await this.matriculaAtiva(userId);
    await this.themeService.findById(dto.themeId);

    const existing = await this.essayRepo.findByStudentAndTheme(
      studentCourseId,
      dto.themeId,
    );
    if (existing) {
      throw new ConflictException('Voce ja possui uma redacao para este tema');
    }

    return this.essayRepo.create({
      studentCourseId,
      themeId: dto.themeId,
      title: dto.title,
      text: dto.text,
      inputType: EssayInputType.TYPED,
      status: EssayStatus.DRAFT,
    } as Essay);
  }

  async updateDraft(
    essayId: string,
    dto: Partial<CreateEssayDto>,
    userId: string,
  ): Promise<void> {
    const essay = await this.essayRepo.findEssayById(essayId);
    if (!essay) throw new NotFoundException('Redacao nao encontrada');
    if (essay.studentCourse.userId !== userId) {
      throw new NotFoundException('Redacao nao encontrada');
    }
    if (essay.status !== EssayStatus.DRAFT) {
      throw new ConflictException('Redacao ja foi submetida');
    }
    if (dto.title !== undefined) essay.title = dto.title;
    if (dto.text !== undefined) essay.text = dto.text;
    await this.essayRepo.update(essay);
  }

  async submit(
    essayId: string,
    dto: SubmitEssayDto,
    userId: string,
  ): Promise<Essay> {
    const essay = await this.essayRepo.findEssayById(essayId);
    if (!essay) throw new NotFoundException('Redacao nao encontrada');
    if (essay.studentCourse.userId !== userId) {
      throw new NotFoundException('Redacao nao encontrada');
    }
    if (essay.status !== EssayStatus.DRAFT) {
      throw new ConflictException('Redacao ja foi submetida');
    }

    const matricula = await this.matriculaAtiva(userId);
    if (essay.studentCourseId !== matricula) {
      // rascunho de outra matrícula: ninguém corrigiu, vai para a ativa
      if (
        await this.essayRepo.findByStudentAndTheme(matricula, essay.themeId)
      ) {
        throw new ConflictException(
          'Voce ja possui uma redacao para este tema',
        );
      }
      essay.studentCourseId = matricula;
      essay.studentCourse = { id: matricula, userId } as StudentCourse;
    }

    essay.title = dto.title;
    essay.text = dto.text;
    const plainText = dto.text
      .replace(/#{1,6}\s/g, '')
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/\*([^*]+)\*/g, '$1')
      .replace(/^>\s/gm, '')
      .replace(/^[-*+]\s/gm, '')
      .replace(/^\d+\.\s/gm, '');
    essay.wordCount = plainText.split(/\s+/).filter(Boolean).length;
    essay.status = EssayStatus.SUBMITTED;
    essay.submittedAt = new Date();

    await this.essayRepo.update(essay);
    const saved = essay;

    // TODO: invalidate dashboard:essay-count:<collaboratorUserId> for all collaborators
    // of the student's cursinho. Requires extra query — skipped to avoid N+1.

    // Fire-and-forget AI correction (runtime toggle from DB)
    const aiEnabled = await this.settingsService.isAIEnabled();
    if (aiEnabled) {
      this.processAICorrection(saved.id).catch((err) =>
        this.logger.error(`AI correction failed for essay ${saved.id}`, err),
      );
    }

    return saved;
  }

  async submitImage(
    themeId: string,
    file: Express.Multer.File,
    userId: string,
  ): Promise<Essay> {
    const studentCourseId = await this.matriculaAtiva(userId);

    if (!file) {
      throw new BadRequestException('Arquivo é obrigatório');
    }

    // Validate theme is active and within period
    const theme = await this.themeService.findById(themeId);
    if (!theme.active) {
      throw new BadRequestException('Tema nao esta ativo');
    }
    const now = new Date();
    const weekStart = new Date(theme.weekStart);
    const weekEnd = new Date(theme.weekEnd);
    weekEnd.setHours(23, 59, 59, 999);
    if (now < weekStart || now > weekEnd) {
      throw new BadRequestException('Tema fora do periodo de submissao');
    }

    // Check uniqueness
    const existing = await this.essayRepo.findByStudentAndTheme(
      studentCourseId,
      themeId,
    );
    if (existing) {
      throw new ConflictException('Voce ja possui uma redacao para este tema');
    }

    // Validate file
    const allowedMimes = ['image/jpeg', 'image/png', 'application/pdf'];
    if (!allowedMimes.includes(file.mimetype)) {
      throw new BadRequestException(
        'Formato nao aceito. Envie JPG, PNG ou PDF.',
      );
    }
    if (file.size > 5 * 1024 * 1024) {
      throw new BadRequestException('Arquivo deve ter no maximo 5MB');
    }

    // Upload to S3
    const imageKey = await this.blobService.uploadFile(
      file,
      this.envService.get('BUCKET_ESSAY'),
    );

    // Create essay
    return this.essayRepo.create({
      studentCourseId,
      themeId,
      inputType: EssayInputType.UPLOADED,
      status: EssayStatus.SUBMITTED,
      imageKey,
      originalFilename: file.originalname,
      mimeType: file.mimetype,
      submittedAt: new Date(),
    } as Essay);
  }

  async getImage(
    essayId: string,
    userId: string,
  ): Promise<{ buffer: Buffer; contentType: string; filename: string }> {
    const essay = await this.essayRepo.findEssayById(essayId);
    if (!essay) throw new NotFoundException('Redacao nao encontrada');

    if (essay.inputType !== EssayInputType.UPLOADED || !essay.imageKey) {
      throw new BadRequestException('Redacao nao possui imagem');
    }

    // Check access: owner or reviewer
    if (essay.studentCourse.userId !== userId) {
      await this.validateReviewerScope(essayId, userId);
    }

    const file = await this.blobService.getFile(
      essay.imageKey,
      this.envService.get('BUCKET_ESSAY'),
    );

    return {
      buffer: Buffer.from(file.buffer, 'base64'),
      contentType: essay.mimeType || file.contentType,
      filename: essay.originalFilename || `redacao-${essayId}`,
    };
  }

  async findById(id: string, userId?: string): Promise<Essay> {
    const essay = await this.essayRepo.findEssayById(id);
    if (!essay) throw new NotFoundException('Redacao nao encontrada');
    if (userId && essay.studentCourse.userId !== userId) {
      throw new NotFoundException('Redacao nao encontrada');
    }
    await this.comNomeDoRevisor(essay.reviews);
    return essay;
  }

  async findByIdForReviewer(id: string): Promise<Essay> {
    const essay = await this.essayRepo.findEssayById(id);
    if (!essay) throw new NotFoundException('Redacao nao encontrada');
    await this.comNomeDoRevisor(essay.reviews);
    return essay;
  }

  async findMyEssays(
    userId: string,
    page = 1,
    limit = 10,
  ): Promise<{ data: Essay[]; total: number }> {
    const minhas = await this.essayRepo.findByUser(userId, page, limit);
    await this.comNomeDoRevisor(minhas.data.flatMap((e) => e.reviews));
    return minhas;
  }

  async getMyStats(userId: string) {
    const essays = await this.essayRepo.findUserEssaysForStats(userId);

    const timeline = essays.map((essay) => {
      const aiReviews = essay.reviews.filter((r) => r.reviewType === 'AI');
      const humanReviews = essay.reviews.filter(
        (r) => r.reviewType === 'HUMAN',
      );

      const pickReview = (reviews: typeof essay.reviews) => {
        if (reviews.length === 0) return null;
        const latest = reviews.reduce((a, b) =>
          new Date(a.createdAt) > new Date(b.createdAt) ? a : b,
        );
        return {
          totalScore: latest.totalScore,
          comp1Score: latest.comp1Score,
          comp2Score: latest.comp2Score,
          comp3Score: latest.comp3Score,
          comp4Score: latest.comp4Score,
          comp5Score: latest.comp5Score,
        };
      };

      return {
        essayId: essay.id,
        themeTitle: essay.theme?.title ?? '',
        submittedAt: essay.submittedAt,
        aiReview: pickReview(aiReviews),
        humanReview: pickReview(humanReviews),
      };
    });

    return { timeline };
  }

  async findAllEssays(
    page: number,
    limit: number,
    filters: { themeId?: string; status?: string; search?: string },
  ): Promise<{ data: EssayComAutor[]; total: number }> {
    return this.essayRepo.findAllEssays(page, limit, filters);
  }

  /** O cursinho em que a pessoa está ativa como colaboradora. */
  private async cursinhoAtivoDe(userId: string): Promise<string | null> {
    const [vinculo] = await this.entityManager.query(
      `SELECT c.partner_prep_course_id FROM collaborators c
       WHERE c.user_id = ? AND c.actived = 1 AND c.deleted_at IS NULL LIMIT 1`,
      [userId],
    );
    return vinculo?.partner_prep_course_id ?? null;
  }

  async findEssaysForCollaborator(
    userId: string,
    page: number,
    limit: number,
    filters: { themeId?: string; status?: string; search?: string },
  ): Promise<{ data: EssayComAutor[]; total: number }> {
    const cursinhoId = await this.cursinhoAtivoDe(userId);
    if (!cursinhoId) {
      return { data: [], total: 0 };
    }

    return this.essayRepo.findEssaysByPrepCourse(
      cursinhoId,
      page,
      limit,
      filters,
    );
  }

  async findEssaysByPrepCourse(
    prepCourseId: string,
    page: number,
    limit: number,
    filters: { themeId?: string; status?: string; search?: string },
  ): Promise<{ data: EssayComAutor[]; total: number }> {
    return this.essayRepo.findEssaysByPrepCourse(
      prepCourseId,
      page,
      limit,
      filters,
    );
  }

  async findReviewsByEssayId(essayId: string): Promise<EssayReview[]> {
    const essay = await this.essayRepo.findEssayById(essayId);
    if (!essay) throw new NotFoundException('Redacao nao encontrada');
    const reviews = await this.essayRepo.findReviewsByEssayId(essayId);
    await this.comNomeDoRevisor(reviews);
    return reviews;
  }

  async createHumanReview(
    essayId: string,
    reviewerId: string,
    dto: CreateEssayReviewDto,
  ): Promise<EssayReview> {
    const essay = await this.essayRepo.findEssayById(essayId);
    if (!essay) throw new NotFoundException('Redacao nao encontrada');

    if (
      essay.status !== EssayStatus.SUBMITTED &&
      essay.status !== EssayStatus.REVIEWED
    ) {
      throw new ConflictException(
        'Somente redacoes submetidas podem ser revisadas',
      );
    }

    const review = this.essayRepo.createReview({
      essay: { id: essayId } as Essay,
      reviewType: ReviewType.HUMAN,
      reviewerId,
      ...dto,
    });

    const saved = await this.essayRepo.saveReview(review);

    if (essay.status === EssayStatus.SUBMITTED) {
      await this.essayRepo.updateEssayStatus(essayId, EssayStatus.REVIEWED);
    }

    // Invalidate essay-count cache for the reviewer (collaborator)
    const cursinhoId = await this.cursinhoAtivoDe(reviewerId);
    if (cursinhoId) {
      await this.cache.del(chaveDaContagem(reviewerId, cursinhoId));
    }

    // Send email notification (fire-and-forget)
    const [student] = await this.entityManager.query(
      `SELECT IF(sc.use_social_name = 1 AND sc.social_name <> '', sc.social_name, sc.first_name) AS firstName,
              sc.last_name AS lastName, u.email,
              sc.partner_prep_course_id AS cursinhoId
       FROM student_course sc JOIN users u ON u.id = sc.user_id
       WHERE sc.id = ? LIMIT 1`,
      [essay.studentCourseId],
    );

    const contatoDe = await this.collaboratorRepository.contatosNosCursinhos([
      { userId: reviewerId, cursinhoId: student?.cursinhoId },
    ]);
    const reviewer = contatoDe(reviewerId, student?.cursinhoId);

    if (student && reviewer) {
      const frontendUrl = this.envService.get('FRONT_URL');
      this.emailService
        .sendEssayReviewEmail(student.email, {
          studentName: `${student.firstName} ${student.lastName}`,
          reviewerName: reviewer.name,
          themeTitle: essay.theme?.title ?? '',
          totalScore: dto.totalScore,
          comp1Score: dto.comp1Score,
          comp2Score: dto.comp2Score,
          comp3Score: dto.comp3Score,
          comp4Score: dto.comp4Score,
          comp5Score: dto.comp5Score,
          reviewUrl: `${frontendUrl}/dashboard/redacao/${essayId}`,
        })
        .catch((err) =>
          this.logger.error('Failed to send review notification', err),
        );
    }

    return saved;
  }

  async countSubmittedForCollaborator(
    userId: string,
  ): Promise<{ count: number }> {
    // ⚠️ Fora do cache (tickets/077 02): quem troca de cursinho não pode seguir
    // vendo a contagem do antigo
    const cursinhoId = await this.cursinhoAtivoDe(userId);
    if (!cursinhoId) return { count: 0 };
    return this.cache.wrap(
      chaveDaContagem(userId, cursinhoId),
      async () => {
        const result = await this.essayRepo.findEssaysByPrepCourse(
          cursinhoId,
          1,
          1,
          { status: 'SUBMITTED' },
        );
        return { count: result.total };
      },
      7 * 24 * 60 * 60 * 1000, // 7d
    );
  }

  async countAllSubmitted(): Promise<{ count: number }> {
    return this.cache.wrap(
      'dashboard:essay-count:all',
      async () => {
        const result = await this.findAllEssays(1, 1, {
          status: 'SUBMITTED',
        });
        return { count: result.total };
      },
      7 * 24 * 60 * 60 * 1000, // 7d
    );
  }

  /** Algum perfil do usuário é `base` ou se chama `admin` (tickets/066). */
  private async ehAdminDaRedacao(userId: string): Promise<boolean> {
    const [linha] = await this.entityManager.query(
      `SELECT 1 AS sim FROM users_roles ur
       INNER JOIN roles r ON r.id = ur.role_id
       WHERE ur.user_id = ? AND (r.base = 1 OR r.name = 'admin')
       LIMIT 1`,
      [userId],
    );
    return !!linha;
  }

  async validateReviewerScope(
    essayId: string,
    reviewerUserId: string,
  ): Promise<void> {
    // Check if reviewer is admin (role.base or role.name = 'admin')
    // tickets/066: algum dos perfis é base ou chamado admin
    if (await this.ehAdminDaRedacao(reviewerUserId)) return;

    const essay = await this.essayRepo.findEssayById(essayId);
    if (!essay) throw new NotFoundException('Redacao nao encontrada');

    // O cursinho é o da matrícula em que a redação foi escrita
    const [studentCourse] = await this.entityManager.query(
      'SELECT partner_prep_course_id FROM student_course WHERE id = ?',
      [essay.studentCourseId],
    );

    if (!studentCourse) {
      throw new ForbiddenException('Estudante nao vinculado a nenhum cursinho');
    }

    // Check if reviewer is a collaborator of that prep course
    const [collaborator] = await this.entityManager.query(
      `SELECT c.id FROM collaborators c
       WHERE c.user_id = ? AND c.partner_prep_course_id = ? AND c.actived = 1
         AND c.deleted_at IS NULL`,
      [reviewerUserId, studentCourse.partner_prep_course_id],
    );

    if (!collaborator) {
      throw new ForbiddenException(
        'Voce nao tem permissao para acessar redacoes deste cursinho',
      );
    }
  }

  async validatePrepCourseAccess(
    prepCourseId: string,
    userId: string,
  ): Promise<void> {
    // Check if user is admin (role.base or role.name = 'admin')
    // tickets/066: algum dos perfis é base ou chamado admin
    if (await this.ehAdminDaRedacao(userId)) return;

    const [collaborator] = await this.entityManager.query(
      `SELECT c.id FROM collaborators c
       WHERE c.user_id = ? AND c.partner_prep_course_id = ? AND c.actived = 1
         AND c.deleted_at IS NULL`,
      [userId, prepCourseId],
    );

    if (!collaborator) {
      throw new ForbiddenException('Voce nao e colaborador deste cursinho');
    }
  }

  private async processAICorrection(essayId: string): Promise<void> {
    const essay = await this.essayRepo.findEssayById(essayId);
    if (!essay || !essay.text) return;

    const theme = await this.themeService.findById(essay.themeId);
    const startTime = Date.now();

    try {
      const { texto, imagens } =
        await this.themeService.textoMotivadorComImagens(
          theme.motivationalText,
        );
      const result: AICorrectionResult = await this.aiProvider.correctEssay(
        theme.title,
        texto,
        essay.text,
        imagens,
      );

      const comp = (n: number) =>
        result.competencias.find((c) => c.numero === n);

      const review = this.essayRepo.createReview({
        essay: { id: essayId } as Essay,
        reviewType: ReviewType.AI,
        comp1Score: comp(1)?.nota ?? 0,
        comp1Feedback: comp(1)?.justificativa ?? '',
        comp1Suggestion: comp(1)?.sugestao ?? '',
        comp2Score: comp(2)?.nota ?? 0,
        comp2Feedback: comp(2)?.justificativa ?? '',
        comp2Suggestion: comp(2)?.sugestao ?? '',
        comp3Score: comp(3)?.nota ?? 0,
        comp3Feedback: comp(3)?.justificativa ?? '',
        comp3Suggestion: comp(3)?.sugestao ?? '',
        comp4Score: comp(4)?.nota ?? 0,
        comp4Feedback: comp(4)?.justificativa ?? '',
        comp4Suggestion: comp(4)?.sugestao ?? '',
        comp5Score: comp(5)?.nota ?? 0,
        comp5Feedback: comp(5)?.justificativa ?? '',
        comp5Suggestion: comp(5)?.sugestao ?? '',
        totalScore: result.notaTotal,
        generalComment: result.comentarioGeral,
        highlightedExcerpts: result.trechosDestacados,
        rawResponse: result,
        processingTimeMs: Date.now() - startTime,
        provider: this.envService.get('ESSAY_AI_PROVIDER'),
        model: this.envService.get('ESSAY_AI_MODEL'),
      });

      await this.essayRepo.saveReview(review);

      await this.essayRepo.updateEssayStatus(essayId, EssayStatus.REVIEWED);
    } catch (error) {
      this.logger.error(`AI correction error for essay ${essayId}`, error);
      // Status stays SUBMITTED on failure
    }
  }
}
