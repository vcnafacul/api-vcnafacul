import { RepresentativeInviteDtoOutput } from '../representative/dtos/representative-invite.output.dto';
import { PrepCourseRepresentativeDtoOutput } from './get-all-prep-course.dto.outoput';
export class GetOnePrepCourseByIdDtoOutput {
  id: string;
  geo: Geolocation;
  /** `null`: cursinho sem representante (tickets/075 01). */
  representative: PrepCourseRepresentativeDtoOutput | null;

  /** O convite de representante em aberto, ou `null` (tickets/075 02). */
  representativeInvite: RepresentativeInviteDtoOutput | null;
  partnershipAgreement: string;
  logo?: string;
  numberMembers: number;
  numberStudents: number;
  createdAt: Date;
  updatedAt: Date;
}
