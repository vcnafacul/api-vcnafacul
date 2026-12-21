import { Injectable } from '@nestjs/common';
import { InjectEntityManager } from '@nestjs/typeorm';
import { BaseRepository } from 'src/shared/modules/base/base.repository';
import { GetAllWhereInput } from 'src/shared/modules/base/interfaces/get-all.input';
import { GetAllOutput } from 'src/shared/modules/base/interfaces/get-all.output';
import { EntityManager } from 'typeorm';
import { StudentCourse } from '../../studentCourse/student-course.entity';
import { AttendanceRecord } from './attendance-record.entity';
import { AttendanceRecordItem } from './dtos/attendance-record-by-class.dto.output';
import { AttendancePeriod } from './enum/attendance-period.enum';

@Injectable()
export class AttendanceRecordRepository extends BaseRepository<AttendanceRecord> {
  constructor(
    @InjectEntityManager()
    protected readonly _entityManager: EntityManager,
  ) {
    super(_entityManager.getRepository(AttendanceRecord));
  }

  async findOneBy(where: object): Promise<AttendanceRecord> {
    return await this.repository
      .createQueryBuilder('entity')
      // ⚠️ Quem registrou pode ter virado ex-membro (tickets/040): sem o
      // `withDeleted` o join o ignora e a chamada some.
      .withDeleted()
      .innerJoinAndSelect('entity.registeredBy', 'registeredBy')
      .innerJoin('registeredBy.user', 'userRegisteredBy')
      .addSelect([
        'userRegisteredBy.firstName',
        'userRegisteredBy.lastName',
        'userRegisteredBy.socialName',
        'userRegisteredBy.useSocialName',
        'userRegisteredBy.email',
      ])
      .leftJoin('entity.studentAttendance', 'studentAttendance')
      .addSelect([
        'studentAttendance.id',
        'studentAttendance.present',
        'studentAttendance.observation',
        'studentAttendance.observationAt',
      ])
      .leftJoinAndSelect('studentAttendance.justification', 'justification')
      .leftJoin('studentAttendance.observationBy', 'observationBy')
      .addSelect([
        'observationBy.id',
        'observationBy.firstName',
        'observationBy.lastName',
        'observationBy.socialName',
        'observationBy.useSocialName',
      ])
      .innerJoin('studentAttendance.studentCourse', 'studentCourse')
      // tickets/068: o nome do aluno vem da matrícula, não do perfil global.
      .addSelect([
        'studentCourse.id',
        'studentCourse.cod_enrolled',
        'studentCourse.firstName',
        'studentCourse.lastName',
        'studentCourse.socialName',
        'studentCourse.useSocialName',
      ])
      .innerJoinAndSelect('entity.class', 'class')
      .where({ ...where })
      .getOne();
  }

  async findManyByStudentId(
    page: number,
    limit: number,
    studentCourseId: string,
  ): Promise<GetAllOutput<AttendanceRecord>> {
    const [data, totalItems] = await Promise.all([
      this.repository
        .createQueryBuilder('entity')
        .leftJoin('entity.studentAttendance', 'studentAttendance')
        .addSelect(['studentAttendance.id', 'studentAttendance.present'])
        .innerJoin('studentAttendance.studentCourse', 'studentCourse')
        .addSelect(['studentCourse.id', 'studentCourse.cod_enrolled'])
        .leftJoinAndSelect('studentAttendance.justification', 'justification')
        .innerJoin('entity.class', 'class')
        .addSelect(['class.id', 'class.name'])
        .where('studentCourse.id = :studentCourseId', { studentCourseId })
        .andWhere('entity.deletedAt IS NULL')
        // `period` e um enum MySQL: a ordenacao nativa segue a ordem de
        // declaracao (MANHA, TARDE, NOITE), que ja e a cronologica. Ordenar
        // como texto inverteria NOITE e TARDE.
        .orderBy('entity.registeredAt', 'DESC')
        .addOrderBy('entity.period', 'ASC')
        // desempate final: sem ele o skip/take volta a ser nao-deterministico
        // quando data e periodo coincidem.
        .addOrderBy('entity.id', 'ASC')
        .skip((page - 1) * limit)
        .take(limit)
        .getMany(),

      this.repository
        .createQueryBuilder('entity')
        .leftJoin('entity.studentAttendance', 'studentAttendance')
        .innerJoin('studentAttendance.studentCourse', 'studentCourse')
        .where('studentCourse.id = :studentCourseId', { studentCourseId })
        .innerJoin('entity.class', 'class')
        .andWhere('entity.deletedAt IS NULL')
        .getCount(),
    ]);

    return {
      data,
      page,
      limit,
      totalItems,
    };
  }

  async findAllBy({
    page,
    limit,
    where,
  }: GetAllWhereInput): Promise<GetAllOutput<AttendanceRecord>> {
    const [data, totalItems] = await Promise.all([
      this.repository
        .createQueryBuilder('entity')
        .orderBy('entity.registeredAt', 'DESC')
        .skip((page - 1) * limit)
        .take(limit)
        // ⚠️ Ver `findOneBy`: ex-membro que registrou não pode sumir a chamada.
        .withDeleted()
        .innerJoinAndSelect('entity.registeredBy', 'registeredBy')
        .innerJoin('registeredBy.user', 'userRegisteredBy')
        .addSelect(['userRegisteredBy.firstName', 'userRegisteredBy.lastName'])
        .where({ ...where })
        .andWhere('entity.deletedAt IS NULL')
        .getMany(),
      this.repository
        .createQueryBuilder('entity')
        .where({ ...where })
        .andWhere('entity.deletedAt IS NULL')
        .getCount(),
    ]);

    return {
      data,
      page,
      limit,
      totalItems,
    };
  }

  async dailyAttendanceByClassId(
    classId: string,
    startDate: Date,
    endDate: Date,
  ): Promise<AttendanceRecordItem[]> {
    return await this.repository
      .createQueryBuilder('attendance')
      .innerJoin('attendance.class', 'class')
      .innerJoin('attendance.studentAttendance', 'studentAttendance')
      .where('class.id = :classId', { classId })
      .andWhere('attendance.registeredAt BETWEEN :startDate AND :endDate', {
        startDate,
        endDate,
      })
      .andWhere('attendance.deletedAt IS NULL')
      .select('attendance.registeredAt', 'date')
      .addSelect('attendance.period', 'period')
      .addSelect('COUNT(studentAttendance.id)', 'total')
      .addSelect(
        `SUM(CASE WHEN studentAttendance.present = true THEN 1 ELSE 0 END)`,
        'presentCount',
      )
      .groupBy('attendance.registeredAt')
      .addGroupBy('attendance.period')
      .orderBy('attendance.registeredAt', 'ASC')
      .addOrderBy('attendance.period', 'ASC')
      .getRawMany();
  }

  async dailyAttendanceForClassIds(
    classIds: string[],
    partnerId: string,
    startDate: Date,
    endDate: Date,
  ): Promise<AttendanceRecordItem[]> {
    const query = this.repository
      .createQueryBuilder('attendance')
      .innerJoin('attendance.class', 'class')
      .innerJoin('attendance.studentAttendance', 'studentAttendance')
      .where('attendance.registeredAt BETWEEN :startDate AND :endDate', {
        startDate,
        endDate,
      })
      .andWhere('attendance.deletedAt IS NULL')
      .select('class.id', 'classId')
      .addSelect('class.name', 'className')
      .addSelect('attendance.registeredAt', 'date')
      .addSelect('attendance.period', 'period')
      .addSelect('COUNT(studentAttendance.id)', 'total')
      .addSelect(
        `SUM(CASE WHEN studentAttendance.present = true THEN 1 ELSE 0 END)`,
        'presentCount',
      )
      .groupBy('class.id')
      .addGroupBy('class.name')
      .addGroupBy('attendance.registeredAt')
      .addGroupBy('attendance.period')
      .orderBy('class.name', 'ASC')
      .addOrderBy('attendance.registeredAt', 'ASC')
      .addOrderBy('attendance.period', 'ASC');

    if (classIds.length > 0) {
      query.andWhere('class.id IN (:...classIds)', { classIds });
    } else {
      query.andWhere('class.partnerPrepCourse = :partnerId', { partnerId });
    }

    return await query.getRawMany();
  }

  async findAllInRange(
    classId: string,
    startDate: string,
    endDate: string,
  ): Promise<AttendanceRecord[]> {
    return this.repository
      .createQueryBuilder('ar')
      .leftJoinAndSelect('ar.studentAttendance', 'sa')
      .leftJoinAndSelect('sa.studentCourse', 'sc')
      .leftJoinAndSelect('sc.user', 'user')
      .leftJoinAndSelect('sa.justification', 'aj')
      .where('ar.class = :classId', { classId })
      .andWhere('DATE(ar.registeredAt) >= :startDate', { startDate })
      .andWhere('DATE(ar.registeredAt) <= :endDate', { endDate })
      .andWhere('ar.deletedAt IS NULL')
      .orderBy('ar.registeredAt', 'ASC')
      .getMany();
  }

  async findByClassIdAndDateAndPeriod(
    classId: string,
    date: Date,
    period: AttendancePeriod,
  ): Promise<AttendanceRecord | null> {
    const formattedDate = (date as unknown as string).split('T')[0]; // yyyy-MM-dd

    return await this.repository
      .createQueryBuilder('entity')
      .innerJoin('entity.class', 'class')
      .where('class.id = :classId', { classId })
      .andWhere('DATE(entity.registeredAt) = :date', { date: formattedDate })
      .andWhere('entity.period = :period', { period })
      .andWhere('entity.deletedAt IS NULL')
      .getOne();
  }

  async studentAttendanceReportByClassId(
    classId: string,
    startDate: Date,
    endDate: Date,
  ): Promise<
    {
      name: string;
      lastName: string;
      socialName: string;
      useSocialName: boolean;
      codEnrolled: string;
      whatsapp: string | null;
      urgencyPhone: string | null;
      totalClassRecords: number;
      // SUM/ROUND do MySQL voltam como DECIMAL e o mysql2 entrega string
      studentRecords: string;
      presencePercentage: string;
    }[]
  > {
    const endDateCopy = new Date(endDate);
    endDateCopy.setDate(endDateCopy.getDate() + 1);

    const studentRepository = this._entityManager.getRepository(StudentCourse);

    const studentsClass = await studentRepository
      .createQueryBuilder('studentCourse')
      .select('studentCourse.id')
      .where('studentCourse.classId = :classId', { classId })
      .getRawMany();

    const studentIds = studentsClass.map((s) => s.studentCourse_id); // getRawMany -> precisa do alias completo

    const raw = await this.repository
      .createQueryBuilder('attendance')
      .innerJoin('attendance.studentAttendance', 'studentAttendance')
      .innerJoin('studentAttendance.studentCourse', 'studentCourse')
      .where('attendance.registeredAt BETWEEN :startDate AND :endDate', {
        startDate,
        endDate: endDateCopy,
      })
      .andWhere('studentCourse.id IN (:...studentIds)', { studentIds })
      .andWhere('attendance.deletedAt IS NULL')
      // tickets/068: nome da matrícula, não do perfil global.
      .select('studentCourse.firstName', 'name')
      // O PDF mostrava só o primeiro nome (tickets-documentacao, card 12).
      .addSelect('studentCourse.lastName', 'lastName')
      .addSelect('studentCourse.socialName', 'socialName')
      .addSelect('studentCourse.useSocialName', 'useSocialName')
      .addSelect('studentCourse.cod_enrolled', 'codEnrolled')
      .addSelect('studentCourse.whatsapp', 'whatsapp')
      .addSelect('studentCourse.urgencyPhone', 'urgencyPhone')
      .addSelect('COUNT(studentAttendance.id)', 'totalClassRecords')
      .addSelect(
        `SUM(CASE WHEN studentAttendance.present = true THEN 1 ELSE 0 END)`,
        'studentRecords',
      )
      .addSelect(
        `ROUND(
      100.0 * SUM(CASE WHEN studentAttendance.present = true THEN 1 ELSE 0 END) / COUNT(studentAttendance.id),
      2
    )`,
        'presencePercentage',
      )
      .groupBy('studentCourse.firstName')
      .addGroupBy('studentCourse.lastName')
      .addGroupBy('studentCourse.socialName')
      .addGroupBy('studentCourse.useSocialName')
      .addGroupBy('studentCourse.cod_enrolled')
      .addGroupBy('studentCourse.whatsapp')
      .addGroupBy('studentCourse.urgencyPhone')
      .addGroupBy('studentCourse.id')
      .orderBy('presencePercentage', 'DESC')
      .getRawMany();

    return raw.map((item) => ({
      name: item.name,
      lastName: item.lastName,
      socialName: item.socialName,
      useSocialName: item.useSocialName,
      codEnrolled: item.codEnrolled,
      whatsapp: item.whatsapp,
      urgencyPhone: item.urgencyPhone,
      totalClassRecords: item.totalClassRecords,
      studentRecords: item.studentRecords,
      presencePercentage: item.presencePercentage,
    }));
  }
}
