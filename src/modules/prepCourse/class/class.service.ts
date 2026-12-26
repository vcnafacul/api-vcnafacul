import {
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { contarMatriculados } from './contagem-de-alunos';
import { RoleService } from 'src/modules/role/role.service';
import { UserService } from 'src/modules/user/user.service';
import { BaseService } from 'src/shared/modules/base/base.service';
import { GetAllOutput } from 'src/shared/modules/base/interfaces/get-all.output';
import { CacheService } from 'src/shared/modules/cache/cache.service';
import { maskEmail } from 'src/utils/maskEmail';
import { CoursePeriodRepository } from '../coursePeriod/course-period.repository';
import { PartnerPrepCourseRepository } from '../partnerPrepCourse/partner-prep-course.repository';
import { Class } from './class.entity';
import { ClassRepository } from './class.repository';
import { ClassDtoOutput } from './dtos/class.dto.output';
import { CreateClassDtoInput } from './dtos/create-class.dto.input';
import { GetClassByIdAttendanceDtoOutput } from './dtos/get-class-by-id-attendance.dto.output';
import {
  cancelledStudentsByClassIdKey,
  presenceByClassIdKey,
} from './class-cache-keys';
import { CancelledStudentDtoOutput } from './dtos/get-cancelled-students.dto.output';
import { GetClassByIdDtoOutput } from './dtos/get-class-by-id.dto.output';
import { UpdateClassDTOInput } from './dtos/update-class.dto.input';
import { tem } from 'src/modules/role/permissoes-efetivas';
import { Permissions } from 'src/modules/role/permissions/permissions';

@Injectable()
export class ClassService extends BaseService<Class> {
  constructor(
    private readonly repository: ClassRepository,
    private readonly partnerRepository: PartnerPrepCourseRepository,
    private readonly coursePeriodRepository: CoursePeriodRepository,
    private readonly userService: UserService,
    private readonly roleService: RoleService,
    private readonly cache: CacheService,
  ) {
    super(repository);
  }

  async create(dto: CreateClassDtoInput, userId: string): Promise<Class> {
    const partnerPrepCourse =
      await this.partnerRepository.findOneByUserId(userId);
    if (!partnerPrepCourse) {
      throw new HttpException('Cursinho não encontrado', HttpStatus.NOT_FOUND);
    }

    // Validar se o período letivo existe e pertence ao mesmo parceiro
    const coursePeriod = await this.coursePeriodRepository.findOneById(
      dto.coursePeriodId,
    );

    if (!coursePeriod) {
      throw new HttpException(
        'Course period not found or does not belong to this partner',
        HttpStatus.BAD_REQUEST,
      );
    }

    const c = new Class();
    c.name = dto.name;
    c.description = dto.description;
    c.partnerPrepCourse = partnerPrepCourse;
    c.coursePeriod = coursePeriod;
    c.admins = [];
    c.students = [];
    const entity = await this.repository.create(c);

    return entity;
  }

  /**
   * Turma com os estudantes ativos e as metricas de presenca.
   *
   * A verificacao de cursinho fica FORA do cache: dentro dele, a segunda
   * requisicao serviria o payload sem passar pela checagem. Responde 404, e
   * nao 403, para nao confirmar que a turma existe.
   *
   * O cache guarda o email aberto e a mascara e aplicada na saida. A chave nao
   * inclui o usuario, entao mascarar antes de cachear faria o payload gerado
   * por quem tem gerenciarEstudantes ser servido para quem nao tem.
   */
  async findOneById(
    id: string,
    userId: string,
  ): Promise<GetClassByIdDtoOutput> {
    const naoEncontrada = new NotFoundException('Turma não encontrada');

    const partnerPrepCourse =
      await this.partnerRepository.findOneByUserId(userId);
    if (!partnerPrepCourse) {
      throw naoEncontrada;
    }

    const doCursinho = await this.repository.findOneByIdWithPartner(id);
    if (
      !doCursinho ||
      doCursinho.partnerPrepCourse?.id !== partnerPrepCourse.id
    ) {
      throw naoEncontrada;
    }

    const user = await this.userService.findUserById(userId);
    // tickets/066: vale se algum perfil dá a permissão.
    const manager = tem(user.roles, Permissions.gerenciarEstudantes);

    const cachedData = await this.cache.wrap<GetClassByIdDtoOutput>(
      presenceByClassIdKey(id),
      () => this.buildClassById(id),
      ClassService.CLASS_BY_ID_TTL_MS,
    );

    return {
      ...cachedData,
      students: cachedData.students.map((student) => ({
        ...student,
        email: manager ? student.email : maskEmail(student.email),
      })),
    };
  }

  private static readonly CLASS_BY_ID_TTL_MS = 60 * 60 * 24 * 1000 * 7;

  private async buildClassById(id: string): Promise<GetClassByIdDtoOutput> {
    const classEntity = await this.repository.findOneById(id);

    if (!classEntity) {
      throw new NotFoundException('Turma não encontrada');
    }

    // Buscar contagem de registros e % de presença em paralelo
    const totalAttendanceRecords =
      await this.repository.countAttendanceRecords(id);

    let presenceMap = new Map<
      string,
      {
        presencePercentage: number;
        absencePercentage: number;
        justifiedAbsencePercentage: number;
      }
    >();
    if (
      classEntity.coursePeriod?.startDate &&
      classEntity.coursePeriod?.endDate
    ) {
      presenceMap = await this.repository.getPresenceByClassId(
        id,
        classEntity.coursePeriod.startDate,
        classEntity.coursePeriod.endDate,
      );
    }

    const students = classEntity.students.map((student) => {
      return {
        id: student.id,
        userId: student.userId,
        name:
          student.useSocialName && student.socialName
            ? `${student.socialName?.split(' ')[0]} ${student.lastName}`
            : `${student.firstName} ${student.lastName}`,
        // cru: a mascara e aplicada depois do cache
        email: student.user.email,
        status: student.applicationStatus,
        cod_enrolled: student.cod_enrolled,
        created_at: student.createdAt,
        updated_at: student.updatedAt,
        photo: student.photo,
        logs: student.logs,
        birthday: student.birthday,
        socioeconomic: student.socioeconomic,
        areaInterest: student.areaInterest,
        selectedCourses: student.selectedCourses,
        isFree: student.isFree,
        presencePercentage:
          presenceMap.get(student.id)?.presencePercentage ?? null,
        absencePercentage:
          presenceMap.get(student.id)?.absencePercentage ?? null,
        justifiedAbsencePercentage:
          presenceMap.get(student.id)?.justifiedAbsencePercentage ?? null,
      };
    });
    const result = {
      ...classEntity,
      partnerId: classEntity.partnerPrepCourse?.id || '',
      coursePeriodId: classEntity.coursePeriod?.id || '',
      coursePeriodName: classEntity.coursePeriod?.name || '',
      coursePeriodYear: classEntity.coursePeriod?.year || 0,
      coursePeriodStartDate: classEntity.coursePeriod?.startDate || new Date(),
      coursePeriodEndDate: classEntity.coursePeriod?.endDate || new Date(),
      totalAttendanceRecords,
      students,
    };
    return result as unknown as GetClassByIdDtoOutput;
  }

  /**
   * Estudantes da turma com a matricula cancelada, com a justificativa e a
   * data do cancelamento mais recente.
   *
   * Como o `findOneById`, confere que a turma pertence ao cursinho do
   * requisitante e responde 404 (e nao 403) quando nao pertence, para nao
   * confirmar que ela existe.
   *
   * Cacheado com TTL curto e invalidacao nas operacoes que mudam a composicao
   * da turma, para que alternar o toggle na tela nao vire uma consulta por
   * clique.
   */
  async getCancelledStudents(
    id: string,
    userId: string,
  ): Promise<CancelledStudentDtoOutput[]> {
    const naoEncontrada = new HttpException(
      'Turma não encontrada',
      HttpStatus.NOT_FOUND,
    );

    const partnerPrepCourse =
      await this.partnerRepository.findOneByUserId(userId);
    if (!partnerPrepCourse) {
      throw naoEncontrada;
    }

    const classEntity = await this.repository.findOneByIdWithPartner(id);
    if (
      !classEntity ||
      classEntity.partnerPrepCourse?.id !== partnerPrepCourse.id
    ) {
      throw naoEncontrada;
    }

    const user = await this.userService.findUserById(userId);
    // tickets/066: vale se algum perfil dá a permissão.
    const manager = tem(user.roles, Permissions.gerenciarEstudantes);

    // O cache guarda o dado BRUTO, com o email aberto, e a mascara e aplicada
    // na saida. Se a mascara entrasse no cache, o payload gerado por quem tem
    // gerenciarEstudantes seria servido para quem nao tem — a chave nao
    // depende do usuario.
    const cached = await this.cache.wrap<CancelledStudentDtoOutput[]>(
      cancelledStudentsByClassIdKey(id),
      () => this.buildCancelledStudents(id),
      ClassService.CANCELLED_STUDENTS_TTL_MS,
    );

    return cached.map((student) => ({
      ...student,
      email: manager ? student.email : maskEmail(student.email),
    }));
  }

  /**
   * TTL curto de proposito. As tres operacoes que mudam a composicao da turma
   * ja derrubam a chave (ver `invalidateClassCache` no StudentCourseService);
   * o TTL e so a rede de seguranca para o que escapar disso.
   */
  private static readonly CANCELLED_STUDENTS_TTL_MS = 5 * 60 * 1000;

  private async buildCancelledStudents(
    id: string,
  ): Promise<CancelledStudentDtoOutput[]> {
    const students = await this.repository.findCancelledStudentsByClassId(id);

    return students
      .map((student) => {
        // O fluxo permite cancelar → reativar → cancelar, entao pode haver
        // mais de um log. A ordenacao e feita aqui, e nao no SQL, para nao
        // depender da ordem em que o TypeORM hidrata a colecao.
        const ultimoCancelamento = [...(student.logs ?? [])].sort(
          (a, b) => b.createdAt.getTime() - a.createdAt.getTime(),
        )[0];

        return {
          id: student.id,
          name:
            student.useSocialName && student.socialName
              ? `${student.socialName?.split(' ')[0]} ${student.lastName}`
              : `${student.firstName} ${student.lastName}`,
          // cru: a mascara e aplicada depois do cache
          email: student.user.email,
          cod_enrolled: student.cod_enrolled,
          cancelledAt: ultimoCancelamento?.createdAt ?? null,
          justification: ultimoCancelamento?.description ?? null,
        };
      })
      .sort((a, b) => {
        if (!a.cancelledAt) return 1;
        if (!b.cancelledAt) return -1;
        return b.cancelledAt.getTime() - a.cancelledAt.getTime();
      });
  }

  /**
   * O cursinho de quem pede, e a garantia de que a turma é dele. De outro
   * cursinho responde 404, igual a inexistente (mesmo critério do findOneById).
   */
  private async cursinhoDaTurma(id: string, userId: string) {
    const naoEncontrada = new NotFoundException('Turma não encontrada');
    const partnerPrepCourse =
      await this.partnerRepository.findOneByUserId(userId);
    if (!partnerPrepCourse) throw naoEncontrada;
    const doCursinho = await this.repository.findOneByIdWithPartner(id);
    if (
      !doCursinho ||
      doCursinho.partnerPrepCourse?.id !== partnerPrepCourse.id
    ) {
      throw naoEncontrada;
    }
    return partnerPrepCourse;
  }

  async update(dto: UpdateClassDTOInput, userId: string): Promise<void> {
    const partnerPrepCourse = await this.cursinhoDaTurma(dto.id, userId);
    const classEntity = await this.repository.findOneBy({ id: dto.id });
    if (!classEntity) {
      throw new HttpException('Turma não encontrada', HttpStatus.NOT_FOUND);
    }

    // Se está atualizando o período letivo, validar
    if (
      dto.coursePeriodId &&
      dto.coursePeriodId !== classEntity.coursePeriod?.id
    ) {
      const coursePeriod = await this.coursePeriodRepository.findOneById(
        dto.coursePeriodId,
      );
      // A mensagem já dizia "does not belong to this partner", mas ninguém
      // conferia: dava para mover a turma para o período de outro cursinho.
      if (
        !coursePeriod ||
        coursePeriod.partnerPrepCourse?.id !== partnerPrepCourse.id
      ) {
        throw new HttpException(
          'Course period not found or does not belong to this partner',
          HttpStatus.BAD_REQUEST,
        );
      }

      // Verificar se o período letivo tem turmas com estudantes
      if (classEntity.students.length > 0) {
        throw new HttpException(
          `Class with students cannot change course period`,
          HttpStatus.BAD_REQUEST,
        );
      }
    }

    Object.assign(classEntity, {
      name: dto.name ?? classEntity.name,
      description: dto.description ?? classEntity.description,
      coursePeriod: dto.coursePeriodId
        ? await this.coursePeriodRepository.findOneBy({
            id: dto.coursePeriodId,
          })
        : classEntity.coursePeriod,
    });

    await this.repository.update(classEntity);
  }

  /** Exclusão pela rota: só turma do cursinho de quem pede e sem alunos. */
  async excluirDoCursinho(id: string, userId: string): Promise<void> {
    await this.cursinhoDaTurma(id, userId);
    const classEntity = await this.repository.findOneBy({ id });
    if (!classEntity) {
      throw new HttpException('Turma não encontrada', HttpStatus.NOT_FOUND);
    }
    if (classEntity.students.length > 0) {
      throw new HttpException(
        'Não é possível excluir uma turma com alunos',
        HttpStatus.BAD_REQUEST,
      );
    }
    await this.repository.delete(id);
  }

  async getAll(
    page: number,
    limit: number,
    userId: string,
  ): Promise<GetAllOutput<ClassDtoOutput>> {
    const partnerPrepCourse =
      await this.partnerRepository.findOneByUserId(userId);

    const classes = await this.repository.findAllBy({
      page: page,
      limit: limit,
      where: { partnerPrepCourse: partnerPrepCourse },
    });
    return {
      data: classes.data.map((c) => ({
        id: c.id,
        name: c.name,
        description: c.description,
        coursePeriod: {
          id: c.coursePeriod?.id || '',
          name: c.coursePeriod?.name || '',
          year: c.coursePeriod?.year || 0,
          startDate: c.coursePeriod?.startDate || new Date(),
          endDate: c.coursePeriod?.endDate || new Date(),
        },
        number_students: contarMatriculados(c.students),
      })),
      page: classes.page,
      limit: classes.limit,
      totalItems: classes.totalItems,
    };
  }

  async findOneByIdForAnalytics(id: string): Promise<Class | null> {
    return this.repository.findOneByIdForAnalytics(id);
  }

  async findAllWithActivePeriod(): Promise<Class[]> {
    return this.repository.findAllWithActivePeriod();
  }

  async findOneByIdToAttendanceRecord(
    id: string,
    userId: string,
  ): Promise<GetClassByIdAttendanceDtoOutput> {
    // Turma de outro cursinho → 404, como a tela da turma (card 13).
    const cursinho = await this.cursinhoDaTurma(id, userId);
    const classEntity = await this.repository.findOneByIdToAttendanceRecord(id);
    if (!classEntity) {
      throw new HttpException('Turma não encontrada', HttpStatus.NOT_FOUND);
    }
    // Risco de evasão (tickets/054, card 02): duas consultas para a turma
    // inteira, nunca uma por aluno.
    const studentIds = classEntity.students.map((s) => s.id);
    const [contagens, intervalos] = await Promise.all([
      this.repository.contagemDeFaltasPorAluno(id, studentIds),
      this.repository.justificativasPorPeriodo(studentIds),
    ]);
    const contagemPorAluno = new Map(contagens.map((c) => [c.id, c]));
    const intervalosPorAluno = new Map<
      string,
      { inicio: string; fim: string }[]
    >();
    for (const { id: alunoId, inicio, fim } of intervalos) {
      const lista = intervalosPorAluno.get(alunoId) ?? [];
      lista.push({ inicio, fim });
      intervalosPorAluno.set(alunoId, lista);
    }
    const students = classEntity.students.map((student) => {
      return {
        id: student.id,
        name:
          student.useSocialName && student.socialName
            ? `${student.socialName?.split(' ')[0]} ${student.lastName}`
            : `${student.firstName} ${student.lastName}`,
        cod_enrolled: student.cod_enrolled,
        aulas: contagemPorAluno.get(student.id)?.aulas ?? 0,
        faltasNaoJustificadas: contagemPorAluno.get(student.id)?.faltas ?? 0,
        justificativasPorPeriodo: intervalosPorAluno.get(student.id) ?? [],
      };
    });
    const result = {
      ...classEntity,
      coursePeriodId: classEntity.coursePeriod?.id || '',
      coursePeriodName: classEntity.coursePeriod?.name || '',
      coursePeriodYear: classEntity.coursePeriod?.year || 0,
      alertaEvasao:
        cursinho.alertaEvasaoPercentual == null
          ? null
          : {
              percentual: cursinho.alertaEvasaoPercentual,
              minimoDeAulas: cursinho.alertaEvasaoMinimoAulas,
            },
      students,
    };
    return result as unknown as GetClassByIdAttendanceDtoOutput;
  }
}
