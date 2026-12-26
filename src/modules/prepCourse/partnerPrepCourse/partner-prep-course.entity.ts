import { Column, Entity, JoinColumn, OneToMany, OneToOne } from 'typeorm';
import { BaseEntity } from '../../../shared/modules/base/entity.base';
import { Geolocation } from '../../geo/geo.entity';
import { Role } from '../../role/role.entity';
import { User } from '../../user/user.entity';
import { Class } from '../class/class.entity';
import { Collaborator } from '../collaborator/collaborator.entity';
import { CoursePeriod } from '../coursePeriod/course-period.entity';
import { InscriptionCourse } from '../InscriptionCourse/inscription-course.entity';
import { StudentCourse } from '../studentCourse/student-course.entity';
import { LogPartner } from './log-partner/log-partner.entity';

//Cursinho Parceiro
@Entity('partner_prep_course')
export class PartnerPrepCourse extends BaseEntity {
  @Column({ name: 'geo_id' })
  geoId: string;

  @OneToOne(() => Geolocation)
  @JoinColumn({ name: 'geo_id' })
  public geo: Geolocation;

  /** `null`: cursinho sem representante (tickets/075 01). */
  @OneToOne(() => User)
  @JoinColumn({ name: 'representative' })
  representative: User | null;

  @Column({ nullable: true })
  partnershipAgreement: string;

  @Column({ nullable: true })
  logo?: string;

  @Column({ nullable: true, type: 'blob' })
  thumbnail?: Buffer;

  /**
   * % de faltas não justificadas a partir do qual a chamada mostra o aluno em
   * risco de evasão (tickets/054). `null` = alerta desligado.
   * ⚠️ Evasão em si continua sendo matrícula cancelada (tickets/033).
   */
  @Column({
    name: 'alerta_evasao_percentual',
    type: 'tinyint',
    unsigned: true,
    nullable: true,
  })
  alertaEvasaoPercentual: number | null;

  /** Só avisa depois de o aluno ter este nº de aulas (tickets/054, D4). */
  @Column({
    name: 'alerta_evasao_minimo_aulas',
    type: 'smallint',
    unsigned: true,
    default: 10,
  })
  alertaEvasaoMinimoAulas: number;

  @OneToMany(
    () => InscriptionCourse,
    (inscriptionCourse) => inscriptionCourse.partnerPrepCourse,
  )
  public inscriptionCourses: InscriptionCourse[];

  @OneToMany(
    () => StudentCourse,
    (studentCourse) => studentCourse.partnerPrepCourse,
  )
  public students: StudentCourse[];

  @OneToMany(
    () => Collaborator,
    (collaborator) => collaborator.partnerPrepCourse,
  )
  public members: Collaborator[];

  @OneToMany(() => Class, (c) => c.partnerPrepCourse)
  public classes: Class[];

  @OneToMany(
    () => CoursePeriod,
    (coursePeriod) => coursePeriod.partnerPrepCourse,
  )
  public coursePeriods: CoursePeriod[];

  @OneToMany(() => Role, (role) => role.partnerPrepCourse)
  public roles: Role[];

  @OneToMany(() => LogPartner, (logPartner) => logPartner.partner)
  public logs: LogPartner[];
}
