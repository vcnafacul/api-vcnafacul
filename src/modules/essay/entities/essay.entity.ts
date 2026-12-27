import {
  Column,
  Entity,
  JoinColumn,
  ManyToOne,
  OneToMany,
  Unique,
} from 'typeorm';
import { BaseEntity } from '../../../shared/modules/base/entity.base';
import { StudentCourse } from '../../prepCourse/studentCourse/student-course.entity';
import { EssayTheme } from './essay-theme.entity';
import { EssayReview } from './essay-review.entity';
import { EssayStatus } from '../enums/essay-status.enum';
import { EssayInputType } from '../enums/essay-input-type.enum';

@Entity('essays')
@Unique(['studentCourseId', 'themeId'])
export class Essay extends BaseEntity {
  /**
   * tickets/073 11: a redação é do estudante (matrícula ativa ao escrever). O
   * dono da conta e o cursinho saem dela.
   */
  @Column({ name: 'student_course_id' })
  studentCourseId: string;

  @Column({ name: 'theme_id' })
  themeId: string;

  @Column({ length: 200, nullable: true })
  title: string;

  @Column({ type: 'text', nullable: true })
  text: string;

  @Column({
    name: 'input_type',
    type: 'enum',
    enum: EssayInputType,
    default: EssayInputType.TYPED,
  })
  inputType: EssayInputType;

  @Column({
    type: 'enum',
    enum: EssayStatus,
    default: EssayStatus.DRAFT,
  })
  status: EssayStatus;

  @Column({ name: 'word_count', nullable: true })
  wordCount: number;

  @Column({ name: 'submitted_at', type: 'timestamp', nullable: true })
  submittedAt: Date;

  @Column({ name: 'image_key', type: 'varchar', nullable: true })
  imageKey: string;

  @Column({ name: 'original_filename', type: 'varchar', nullable: true })
  originalFilename: string;

  @Column({ name: 'mime_type', type: 'varchar', length: 50, nullable: true })
  mimeType: string;

  @ManyToOne(() => StudentCourse)
  @JoinColumn({ name: 'student_course_id' })
  studentCourse: StudentCourse;

  @ManyToOne(() => EssayTheme)
  @JoinColumn({ name: 'theme_id' })
  theme: EssayTheme;

  @OneToMany(() => EssayReview, (review) => review.essay)
  reviews: EssayReview[];
}
