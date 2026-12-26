import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString } from 'class-validator';

/** Só a inscrição (`student_course`) sobre a qual a rota age. */
export class StudentIdDtoInput {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  studentId: string;
}

export class StudentReasonDtoInput extends StudentIdDtoInput {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  reason?: string;
}
