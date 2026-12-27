import { ApiProperty } from '@nestjs/swagger';
import {
  IsBoolean,
  IsDateString,
  IsNumber,
  IsOptional,
  IsString,
  Min,
} from 'class-validator';

export class CreateInscriptionCourseInput {
  @ApiProperty()
  @IsString()
  name: string;

  @ApiProperty()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiProperty()
  @IsDateString()
  startDate: Date;

  @ApiProperty()
  @IsDateString()
  endDate: Date;

  @ApiProperty({
    description:
      'Representa o numero de vagas esperada para o periodo de inscrição',
  })
  @IsNumber()
  @Min(1)
  expectedOpening: number;

  @ApiProperty()
  @IsOptional()
  @IsBoolean()
  requestDocuments: boolean = false;

  @ApiProperty({
    required: false,
    default: true,
    description: 'Indica se o processo é de teste',
  })
  @IsOptional()
  @IsBoolean()
  isTest: boolean = false;
}
