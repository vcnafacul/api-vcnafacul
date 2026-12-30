import {
  Column,
  Entity,
  JoinColumn,
  ManyToOne,
  OneToMany,
  OneToOne,
} from 'typeorm';
import { NodeEntity } from '../../../shared/modules/node/node.entity';
import { User } from '../../user/user.entity';
import { PeriodJustification } from '../attendance/periodJustification/period-justification.entity';
import { StudentAttendance } from '../attendance/studentAttendance/student-attendance.entity';
import { Class } from '../class/class.entity';
import { InscriptionCourse } from '../InscriptionCourse/inscription-course.entity';
import { PartnerPrepCourse } from '../partnerPrepCourse/partner-prep-course.entity';
import { DocumentStudent } from './documents/document-students.entity';
import { enrollmentNumberTransformer } from './enrollment-number';
import { StatusApplication } from './enums/stastusApplication';
import { LegalGuardian } from './legal-guardian/legal-guardian.entity';
import { LogStudent } from './log-student/log-student.entity';

//Representa o Estudante do Cursinho
@Entity('student_course')
export class StudentCourse extends NodeEntity {
  @Column({ name: 'user_id' })
  userId: string;

  @Column({ nullable: true })
  rg?: string;

  @Column({ nullable: true })
  uf?: string;

  @Column()
  cpf: string;

  @Column()
  email: string;

  // tickets/068 — dados da carteirinha e da declaração moram na matrícula: a
  // correção feita por um cursinho não vaza para o perfil global do usuário.
  // Tudo o que o cursinho mostra do estudante lê daqui, não de `user`.
  @Column({ name: 'first_name' })
  firstName: string;

  @Column({ name: 'last_name' })
  lastName: string;

  @Column()
  birthday: Date;

  @Column({ name: 'social_name', nullable: true })
  socialName?: string;

  @Column({ name: 'use_social_name', default: false })
  useSocialName: boolean;

  // Em caso de menor de idade, esse telefone será os do responsável
  @Column({ nullable: true })
  urgencyPhone?: string;

  @Column({ nullable: true })
  whatsapp?: string;

  // tickets/073 04 — o endereço informado nesta inscrição. Nulo nas antigas de
  // quem não tinha endereço na conta.
  @Column({ nullable: true })
  street?: string;

  @Column({ nullable: true })
  number?: number;

  @Column({ nullable: true })
  complement?: string;

  @Column({ nullable: true })
  neighborhood?: string;

  @Column({ name: 'postal_code', nullable: true })
  postalCode?: string;

  @Column({ nullable: true })
  city?: string;

  @Column({ nullable: true })
  state?: string;

  @Column({ nullable: true, type: 'text' })
  socioeconomic?: string;

  @Column({ nullable: true, type: 'text' })
  areaInterest?: string;

  @Column({ nullable: true, type: 'text' })
  selectedCourses?: string;

  @OneToMany(
    () => DocumentStudent,
    (documentStudent) => documentStudent.studentCourse,
  )
  public documents: DocumentStudent[];

  @ManyToOne(() => User, (user) => user.studentCourse, {
    eager: true,
  })
  @JoinColumn({ name: 'user_id' })
  public user: User;

  @ManyToOne(
    () => PartnerPrepCourse,
    (partnerInscription) => partnerInscription.students,
  )
  @JoinColumn({ name: 'partner_prep_course_id' })
  partnerPrepCourse: PartnerPrepCourse;

  @ManyToOne(
    () => InscriptionCourse,
    (inscriptionCourse) => inscriptionCourse.students,
  )
  public inscriptionCourse: InscriptionCourse;

  @OneToOne(() => LegalGuardian, (legalGuardian) => legalGuardian.studentCourse)
  public legalGuardian: LegalGuardian;

  @Column({ default: false })
  public selectEnrolled: boolean; // Se ele está sendo selecionado

  @Column({ nullable: true })
  public selectEnrolledAt?: Date;

  @Column({ nullable: true })
  public limitEnrolledAt?: Date;

  @Column({ default: false })
  public waitingList: boolean;

  @Column({ default: true })
  isFree: boolean; // isento

  @Column({ default: StatusApplication.UnderReview })
  public applicationStatus: StatusApplication;

  @Column({
    type: 'int',
    unsigned: true,
    nullable: true,
    unique: true,
    transformer: enrollmentNumberTransformer,
  })
  public cod_enrolled: string;

  @OneToMany(() => LogStudent, (logStudent) => logStudent.student)
  public logs: LogStudent[];

  @Column({ nullable: true })
  public photo: string;

  @Column({ name: 'documents_done', default: false })
  documentsDone: boolean;

  @Column({ name: 'photo_done', default: false })
  photoDone: boolean;

  @Column({ name: 'survey_done', default: false })
  surveyDone: boolean;

  @ManyToOne(() => Class, (classes) => classes.students)
  public class?: Class;

  get list(): string {
    throw new Error('Method not implemented.');
  }

  @OneToMany(
    () => StudentAttendance,
    (studentAttendance) => studentAttendance.studentCourse,
  )
  public attendance: StudentAttendance[];

  @OneToMany(() => PeriodJustification, (pj) => pj.studentCourse)
  public periodJustifications: PeriodJustification[];
}
