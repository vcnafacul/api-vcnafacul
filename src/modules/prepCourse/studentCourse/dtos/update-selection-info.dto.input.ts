import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean, IsNotEmpty, IsString } from 'class-validator';

class StudentCourseIdDtoInput {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  idStudentCourse: string;
}

export class UpdateIsFreeDtoInput extends StudentCourseIdDtoInput {
  @ApiProperty()
  @IsBoolean()
  isFree: boolean;
}

export class UpdateSelectEnrolledDtoInput extends StudentCourseIdDtoInput {
  @ApiProperty()
  @IsBoolean()
  enrolled: boolean;
}
