import { SocioeconomicAnswer } from 'src/modules/prepCourse/studentCourse/types/student-course-full';

export interface CreateSubmissionDtoInput {
  inscriptionId: string;
  userId: string;
  studentId: string;
  answers: SocioeconomicAnswer[];
}
