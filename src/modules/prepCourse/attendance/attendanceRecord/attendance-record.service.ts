import { presenceByClassIdKey } from '../../class/class-cache-keys';
import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { format } from 'date-fns/format';
import * as ExcelJS from 'exceljs';
import { Response } from 'express';
import { BaseService } from 'src/shared/modules/base/base.service';
import { GetAllOutput } from 'src/shared/modules/base/interfaces/get-all.output';
import { CacheService } from 'src/shared/modules/cache/cache.service';
import { DataSource } from 'typeorm';
import { ClassRepository } from '../../class/class.repository';
import { CollaboratorRepository } from '../../collaborator/collaborator.repository';
import { nomeDoColaborador } from '../../collaborator/dados-pessoais';
import { AbsenceJustification } from '../absenceJustification/absence-justification.entity';
import { PeriodJustification } from '../periodJustification/period-justification.entity';
import { StudentAttendance } from '../studentAttendance/student-attendance.entity';
import { AttendanceRecord } from './attendance-record.entity';
import { AttendanceRecordRepository } from './attendance-record.repository';
import { AttendanceRecordByClassInput } from './dtos/attendance-record-by-class.dto.input';
import {
  AttendanceRecordByClassOutput,
  AttendanceRecordItem,
} from './dtos/attendance-record-by-class.dto.output';
import { AttendanceRecordByStudentDtoOutput } from './dtos/attendance-record-by-student.dto.output';
import { CreateAttendanceRecordDtoInput } from './dtos/create-attendance-record.dto.input';
import { AttendanceRecordDtoOutput } from './dtos/attendance-record.dto.output';
import { ExportAttendanceRecordDtoInput } from './dtos/export-attendance-record.dto.input';
import { GetAttendanceRecordByIdDtoOutput } from './dtos/get-attendance-record-by-id.dto.output';
import { GetAttendanceRecordByStudent } from './dtos/get-attendance-record-by-student';
import { GetAttendanceRecord } from './dtos/get-attendance-record.dto.input';

@Injectable()
export class AttendanceRecordService extends BaseService<AttendanceRecord> {
  constructor(
    @InjectDataSource()
    private dataSource: DataSource,
    private readonly repository: AttendanceRecordRepository,
    private readonly classRepository: ClassRepository,
    private readonly collaboratorRepository: CollaboratorRepository,
    private readonly cache: CacheService,
  ) {
    super(repository);
  }

  async create(dto: CreateAttendanceRecordDtoInput, userId: string) {
    const classEntity =
      await this.classRepository.findOneByIdToAttendanceRecord(dto.classId);
    if (!classEntity) {
      throw new HttpException('Turma não encontrada', HttpStatus.NOT_FOUND);
    }
    // Chamada sem ninguém não registra presença, mas contaria como aula
    // registrada nos indicadores (card 11).
    if (classEntity.students.length === 0) {
      throw new HttpException(
        'Esta turma não tem alunos matriculados',
        HttpStatus.BAD_REQUEST,
      );
    }

    const isAttendanceRecordToday =
      (await this.repository.findByClassIdAndDateAndPeriod(
        classEntity.id,
        dto.date,
        dto.period,
      )) !== null;
    if (isAttendanceRecordToday) {
      throw new HttpException(
        'Já existe um registro de presença para esta data e período',
        HttpStatus.BAD_REQUEST,
      );
    }

    const collaborator =
      await this.collaboratorRepository.findActiveByUserId(userId);
    if (!collaborator) {
      throw new HttpException(
        'Você não é colaborador deste cursinho',
        HttpStatus.NOT_FOUND,
      );
    }
    const attendanceRecord = new AttendanceRecord();
    attendanceRecord.class = classEntity;
    attendanceRecord.registeredAt = dto.date;
    attendanceRecord.period = dto.period;
    attendanceRecord.registeredBy = collaborator;

    let record: AttendanceRecord = null;
    try {
      await this.dataSource.transaction(async (manager) => {
        record = await manager
          .getRepository(AttendanceRecord)
          .save(attendanceRecord);

        const studentAttendances: StudentAttendance[] =
          classEntity.students.map((student) => {
            const studentAttendance = new StudentAttendance();
            studentAttendance.attendanceRecord = record;
            studentAttendance.studentCourse = student;
            studentAttendance.present = dto.studentIds.includes(student.id);
            return studentAttendance;
          });
        await manager.getRepository(StudentAttendance).save(studentAttendances);

        // Auto-apply period justifications for absent students
        const absentAttendances = studentAttendances.filter(
          (sa) => !sa.present,
        );
        if (absentAttendances.length > 0) {
          const pjRepo = manager.getRepository(PeriodJustification);
          const ajRepo = manager.getRepository(AbsenceJustification);

          const absentStudentCourseIds = absentAttendances.map((sa) =>
            typeof sa.studentCourse === 'string'
              ? sa.studentCourse
              : sa.studentCourse.id,
          );

          const recordDate = dto.date; // the date string from the DTO
          const activePJs = await pjRepo
            .createQueryBuilder('pj')
            .leftJoinAndSelect('pj.studentCourse', 'sc')
            .where('pj.student_course_id IN (:...ids)', {
              ids: absentStudentCourseIds,
            })
            .andWhere('pj.start_date <= :date', { date: recordDate })
            .andWhere('pj.end_date >= :date', { date: recordDate })
            .andWhere('pj.deleted_at IS NULL')
            .getMany();

          if (activePJs.length > 0) {
            const pjByStudentId = new Map<string, PeriodJustification>();
            for (const pj of activePJs) {
              const scId =
                pj.studentCourse?.id || (pj as any).student_course_id;
              pjByStudentId.set(scId, pj);
            }

            const justificationsToCreate: AbsenceJustification[] = [];
            for (const sa of absentAttendances) {
              const scId =
                typeof sa.studentCourse === 'string'
                  ? sa.studentCourse
                  : sa.studentCourse.id;
              const pj = pjByStudentId.get(scId);
              if (pj) {
                justificationsToCreate.push(
                  ajRepo.create({
                    studentAttendance: sa,
                    justification: pj.justification,
                    periodJustification: pj,
                  }),
                );
              }
            }

            if (justificationsToCreate.length > 0) {
              await ajRepo.save(justificationsToCreate);
            }
          }
        }
      });
    } catch (error) {
      console.error('Error creating attendance record:', error);
      throw new HttpException(
        'Não foi possível registrar a presença',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
    if (!record) {
      throw new HttpException(
        'Não foi possível registrar a presença',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
    await this.cache.del(presenceByClassIdKey(dto.classId));

    // Invalidate student dashboard cache for all students in the class
    await Promise.all(
      classEntity.students.map((student) => {
        if (student.userId) {
          return this.cache.del(`dashboard:student:${student.userId}`);
        }
        return Promise.resolve();
      }),
    );

    return paraSaida(record);
  }

  async findOneById(id: string): Promise<GetAttendanceRecordByIdDtoOutput> {
    const record = await this.repository.findOneBy({ id });
    if (!record) {
      throw new HttpException(
        `Attendance record not found by id ${id}`,
        HttpStatus.NOT_FOUND,
      );
    }
    const quemObservou = await this.collaboratorRepository.nomesNoCursinho(
      [
        ...new Set(
          record.studentAttendance
            .map((sa) => sa.observationBy?.id)
            .filter(Boolean),
        ),
      ],
      record.class.partnerPrepCourse?.id,
    );
    return {
      id: record.id,
      classId: record.class.id,
      registeredAt: record.registeredAt,
      period: record.period,
      studentAttendance: record.studentAttendance.map((studentAttendance) => ({
        id: studentAttendance.id,
        present: studentAttendance.present,
        justification: studentAttendance.justification?.justification,
        observation: studentAttendance.observation
          ? {
              text: studentAttendance.observation,
              by: quemObservou.get(studentAttendance.observationBy?.id) ?? null,
              at: studentAttendance.observationAt,
            }
          : null,
        student: {
          name:
            (studentAttendance.studentCourse.useSocialName &&
            studentAttendance.studentCourse.socialName
              ? studentAttendance.studentCourse.socialName
              : studentAttendance.studentCourse.firstName) +
            ' ' +
            studentAttendance.studentCourse.lastName,
          cod_enrolled: studentAttendance.studentCourse.cod_enrolled,
        },
      })),
      registeredBy: {
        name: nomeDoColaborador(record.registeredBy),
        email: record.registeredBy.user.email,
      },
      createdAt: record.createdAt,
    };
  }

  async findAll({
    page,
    limit,
    classId,
  }: GetAttendanceRecord): Promise<GetAllOutput<AttendanceRecordDtoOutput>> {
    if (!classId) {
      throw new HttpException('Turma não encontrada', HttpStatus.NOT_FOUND);
    }
    const cl = await this.classRepository.findOneBy({ id: classId });
    if (!cl) {
      throw new HttpException('Turma não encontrada', HttpStatus.NOT_FOUND);
    }
    const where = { class: cl };

    const data = await this.repository.findAllBy({
      page,
      limit,
      where,
    });
    return { ...data, data: data.data.map(paraSaida) };
  }

  async findManyByStudentId({
    page,
    limit,
    studentId,
  }: GetAttendanceRecordByStudent): Promise<GetAllOutput<AttendanceRecord>> {
    return await this.repository.findManyByStudentId(page, limit, studentId);
  }

  async delete(id: string): Promise<void> {
    const record = await this.repository.findOneBy({ id });
    await this.repository.delete(id);
    if (record?.class?.id) {
      await this.cache.del(presenceByClassIdKey(record.class.id));
    }
  }

  groupByDate(records: AttendanceRecordItem[]): AttendanceRecordItem[] {
    const grouped = new Map<
      string,
      {
        date: string;
        period: AttendanceRecordItem['period'];
        total: number;
        presentCount: number;
      }
    >();

    for (const record of records) {
      const dateKey = format(new Date(record.date), 'yyyy-MM-dd');
      const key = `${dateKey}__${record.period}`;

      if (!grouped.has(key)) {
        grouped.set(key, {
          date: dateKey,
          period: record.period,
          total: 0,
          presentCount: 0,
        });
      }

      const agg = grouped.get(key)!;
      agg.total += Number(record.total);
      agg.presentCount += Number(record.presentCount);
    }

    return Array.from(grouped.values());
  }

  async getAttendanceRecordByClassId({
    classId,
    startDate,
    endDate,
  }: AttendanceRecordByClassInput): Promise<AttendanceRecordByClassOutput> {
    const classEntity =
      await this.classRepository.findOneByIdWithPartner(classId);
    if (!classEntity) {
      throw new HttpException('Turma não encontrada', HttpStatus.NOT_FOUND);
    }

    const endDateCopy = new Date(endDate);
    endDateCopy.setDate(endDateCopy.getDate() + 1);

    const classReport = await this.repository.dailyAttendanceByClassId(
      classId,
      startDate,
      endDateCopy,
    );

    const generalReport = await this.repository.dailyAttendanceForClassIds(
      [],
      classEntity.partnerPrepCourse.id,
      startDate,
      endDateCopy,
    );

    return {
      class: {
        name: classEntity.name,
        year: classEntity.coursePeriod?.year || 0,
      },
      startDate,
      endDate,
      classReport: classReport
        .map((item) => ({
          ...item,
          date: format(new Date(item.date), 'yyyy-MM-dd'),
          period: item.period,
          total: Number(item.total),
          presentCount: Number(item.presentCount),
        }))
        .sort((a, b) => {
          const byDate = b.date.localeCompare(a.date);
          return byDate !== 0 ? byDate : a.period.localeCompare(b.period);
        }),

      generalReport: this.groupByDate(generalReport).sort((a, b) => {
        const byDate = b.date.localeCompare(a.date);
        return byDate !== 0 ? byDate : a.period.localeCompare(b.period);
      }),
    };
  }

  async getStudentPresenceReportByClassId({
    classId,
    startDate,
    endDate,
  }: AttendanceRecordByClassInput): Promise<any> {
    const classEntity =
      await this.classRepository.findOneByIdWithPartner(classId);
    if (!classEntity) {
      throw new HttpException('Turma não encontrada', HttpStatus.NOT_FOUND);
    }

    const report = await this.repository.studentAttendanceReportByClassId(
      classId,
      startDate,
      endDate,
    );

    return Object.assign(new AttendanceRecordByStudentDtoOutput(), {
      class: {
        name: classEntity.name,
        year: classEntity.coursePeriod?.year || 0,
      },
      startDate,
      endDate,
      report,
    });
  }

  async exportToExcel(
    dto: ExportAttendanceRecordDtoInput,
    res: Response,
  ): Promise<void> {
    const startDate = new Date(dto.startDate);
    const endDate = new Date(dto.endDate);

    const records = await this.repository.findAllInRange(
      dto.classId,
      dto.startDate,
      dto.endDate,
    );

    const classEntity = await this.classRepository.findOneByIdWithCoursePeriod(
      dto.classId,
    );

    // Build unique student list from records (includes user data via joins)
    const studentMap = new Map<
      string,
      {
        id: string;
        codEnrolled: string;
        name: string;
        email: string;
        whatsapp: string;
        urgencyPhone: string;
      }
    >();
    for (const record of records) {
      for (const sa of record.studentAttendance) {
        if (!studentMap.has(sa.studentCourse.id)) {
          const user = sa.studentCourse.user;
          // tickets/068: nome da matrícula; o e-mail continua no usuário.
          const matricula = sa.studentCourse;
          const name =
            matricula.useSocialName && matricula.socialName
              ? matricula.socialName
              : `${matricula.firstName} ${matricula.lastName}`;
          studentMap.set(sa.studentCourse.id, {
            id: sa.studentCourse.id,
            codEnrolled: sa.studentCourse.cod_enrolled,
            name,
            email: user.email,
            whatsapp: sa.studentCourse.whatsapp ?? '',
            urgencyPhone: sa.studentCourse.urgencyPhone ?? '',
          });
        }
      }
    }

    const students = [...studentMap.values()].sort((a, b) =>
      a.name.localeCompare(b.name, 'pt-BR'),
    );

    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Frequência');

    const className = classEntity?.name || '';
    const year = classEntity?.coursePeriod?.year || '';
    sheet.addRow([`Turma: ${className} - ${year}`]);
    sheet.addRow([
      `Período: ${startDate.toLocaleDateString('pt-BR')} a ${endDate.toLocaleDateString('pt-BR')}`,
    ]);
    sheet.addRow([
      `Limite máximo de faltas injustificadas: ${dto.maxAbsencePercent}%`,
    ]);
    sheet.addRow([]);

    const periodShort: Record<string, string> = {
      MANHA: 'M',
      TARDE: 'T',
      NOITE: 'N',
    };
    const dates = records.map((r) => ({
      id: r.id,
      date: new Date(r.registeredAt),
      label:
        new Date(r.registeredAt).toLocaleDateString('pt-BR', {
          day: '2-digit',
          month: '2-digit',
        }) + ` ${periodShort[r.period] ?? ''}`,
    }));

    const headerRow = [
      'Matrícula',
      'Nome Completo',
      'Email',
      'Contato (WhatsApp)',
      'Contato de Referência',
      '% Presença',
      '% Faltas',
      '% Faltas Justif.',
      'Excedeu Limite',
      ...dates.map((d) => d.label),
    ];
    const excelHeaderRow = sheet.addRow(headerRow);
    excelHeaderRow.font = { bold: true };

    const attendanceMap = new Map<
      string,
      Map<string, { present: boolean; justified: boolean }>
    >();
    for (const record of records) {
      const sMap = new Map<string, { present: boolean; justified: boolean }>();
      for (const sa of record.studentAttendance) {
        sMap.set(sa.studentCourse.id, {
          present: sa.present,
          justified: !!sa.justification,
        });
      }
      attendanceMap.set(record.id, sMap);
    }

    for (const student of students) {
      let totalRecords = 0;
      let presentCount = 0;
      let justifiedAbsences = 0;

      const dayCells = dates.map((d) => {
        const sMap = attendanceMap.get(d.id);
        const entry = sMap?.get(student.id);
        if (!entry) return '-';
        totalRecords++;
        if (entry.present) {
          presentCount++;
          return 'P';
        }
        if (entry.justified) {
          justifiedAbsences++;
          return 'FJ';
        }
        return 'F';
      });

      const presencePercent =
        totalRecords > 0 ? Math.round((presentCount / totalRecords) * 100) : 0;
      const justifiedPercent =
        totalRecords > 0
          ? Math.round((justifiedAbsences / totalRecords) * 100)
          : 0;
      const absencePercent =
        totalRecords > 0 ? 100 - presencePercent - justifiedPercent : 0;
      const exceededLimit =
        absencePercent > dto.maxAbsencePercent ? 'Sim' : 'Não';

      sheet.addRow([
        student.codEnrolled,
        student.name,
        student.email,
        student.whatsapp,
        student.urgencyPhone,
        `${presencePercent}%`,
        `${absencePercent}%`,
        `${justifiedPercent}%`,
        exceededLimit,
        ...dayCells,
      ]);
    }

    sheet.columns.forEach((column) => {
      let maxLength = 10;
      column.eachCell({ includeEmpty: true }, (cell) => {
        const len = cell.value ? cell.value.toString().length : 0;
        if (len > maxLength) maxLength = len;
      });
      column.width = Math.min(maxLength + 2, 40);
    });

    const fileName = `frequencia-${className}-${dto.startDate}-${dto.endDate}.xlsx`;
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${encodeURIComponent(fileName)}"`,
    );

    await workbook.xlsx.write(res);
    res.end();
  }
}

/** A chamada na lista e na resposta de quem a cria (tickets/074 06). */
function paraSaida(record: AttendanceRecord): AttendanceRecordDtoOutput {
  const { registeredBy: c } = record;
  return {
    id: record.id,
    registeredAt: record.registeredAt,
    period: record.period,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    registeredBy: {
      name: nomeDoColaborador(c),
      user: {
        firstName: c.useSocialName && c.socialName ? c.socialName : c.firstName,
        lastName: c.lastName,
      },
    },
  };
}
