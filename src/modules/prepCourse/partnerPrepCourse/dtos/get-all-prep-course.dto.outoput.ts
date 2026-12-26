import { ApiProperty } from '@nestjs/swagger';

class PrepCourseGeoDtoOutput {
  @ApiProperty()
  id: string;
  @ApiProperty()
  name: string;
  @ApiProperty()
  category: string;

  @ApiProperty()
  street: string;

  @ApiProperty()
  number: string;

  @ApiProperty()
  complement: string;

  @ApiProperty()
  neighborhood: string;

  @ApiProperty()
  state: string;

  @ApiProperty()
  city: string;
}

export class PrepCourseRepresentativeDtoOutput {
  @ApiProperty()
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty()
  email: string;

  @ApiProperty()
  phone: string;
}

export class PrepCourseDtoOutput {
  @ApiProperty()
  id: string;

  @ApiProperty()
  geo: PrepCourseGeoDtoOutput;

  /** `null`: cursinho sem representante (tickets/075 01). */
  @ApiProperty({ type: PrepCourseRepresentativeDtoOutput, nullable: true })
  representative: PrepCourseRepresentativeDtoOutput | null;

  @ApiProperty()
  logo: string;

  @ApiProperty()
  thumbnail: string;

  @ApiProperty()
  numberStudents: number;

  @ApiProperty()
  numberMembers: number;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty()
  updatedAt: Date;
}
