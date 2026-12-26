import { ApiProperty } from '@nestjs/swagger';
import { IsArray, IsBoolean, IsNotEmpty, IsString } from 'class-validator';

class InscriptionCourseIdDtoInput {
  @ApiProperty({ description: 'o processo seletivo' })
  @IsString()
  @IsNotEmpty()
  id: string;
}

export class UpdateWaitingListDtoInput extends InscriptionCourseIdDtoInput {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  studentId: string;

  @ApiProperty()
  @IsBoolean()
  waitingList: boolean;
}

export class UpdateOrderWaitingListDtoInput extends InscriptionCourseIdDtoInput {
  @ApiProperty({ type: [String] })
  @IsArray()
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  studentsId: string[];
}
