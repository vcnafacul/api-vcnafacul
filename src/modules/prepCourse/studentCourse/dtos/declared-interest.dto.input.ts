import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsArray, IsString } from 'class-validator';
import { StudentIdDtoInput } from './student-id.dto.input';

/** No FormData, um valor só chega como texto, e nenhum não chega. */
const toList = ({ value }: { value: unknown }) =>
  value ? (Array.isArray(value) ? value : [value]) : [];

export class DeclaredInterestDtoInput extends StudentIdDtoInput {
  @ApiPropertyOptional({ type: [String] })
  @Transform(toList)
  @IsArray()
  @IsString({ each: true })
  areaInterest: string[] = [];

  @ApiPropertyOptional({ type: [String] })
  @Transform(toList)
  @IsArray()
  @IsString({ each: true })
  selectedCourses: string[] = [];
}
