import { PrepCourseRepresentativeDtoOutput } from './get-all-prep-course.dto.outoput';
export class GetOnePrepCourseByIdDtoOutput {
  id: string;
  geo: Geolocation;
  /** `null`: cursinho sem representante (tickets/075 01). */
  representative: PrepCourseRepresentativeDtoOutput | null;
  partnershipAgreement: string;
  logo?: string;
  numberMembers: number;
  numberStudents: number;
  createdAt: Date;
  updatedAt: Date;
}
