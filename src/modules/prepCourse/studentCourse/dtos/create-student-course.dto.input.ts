import { ApiProperty } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsArray,
  IsDateString,
  IsNotEmpty,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { CPF } from 'src/shared/validator/cpf.validator';
import { UF } from 'src/shared/validator/uf.validator';
import { isMinor } from 'src/utils/age';
import { InscriptionCourseExist } from '../../InscriptionCourse/validator/inscription-course-exist.validator';
import { SocioeconomicAnswer } from '../types/student-course-full';
import { CreateLegalGuardianInput } from './create-legal-guardian.dto.input';

export class CreateStudentCourseInput {
  /**
   * Ignorado: a inscrição é sempre do usuário do token (tickets/069). O campo
   * fica opcional porque o client ainda manda o próprio id.
   */
  @ApiProperty({ required: false, deprecated: true })
  @IsOptional()
  @IsString()
  userId?: string;

  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsNotEmpty()
  @IsString()
  @ApiProperty()
  firstName: string;

  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsNotEmpty()
  @IsString()
  @ApiProperty()
  lastName: string;

  @ApiProperty()
  @IsOptional()
  @IsString()
  socialName?: string | undefined;

  @IsNotEmpty()
  @IsString()
  @ApiProperty()
  whatsapp: string;

  @IsDateString()
  @ApiProperty()
  birthday: Date;

  /** Ignorado: vale o e-mail da conta (tickets/069). O client ainda manda. */
  @ApiProperty({ required: false, deprecated: true })
  @IsOptional()
  @IsString()
  email?: string;

  @IsString()
  @ApiProperty()
  @IsOptional()
  rg?: string;

  @IsString()
  @ApiProperty()
  @UF({ message: 'Invalid UF' })
  @IsOptional()
  uf?: string;

  @IsString()
  @ApiProperty()
  @CPF({ message: 'Invalid CPF' })
  cpf: string;

  @IsString()
  @ApiProperty()
  @IsOptional()
  urgencyPhone?: string | undefined;

  @IsString()
  @ApiProperty()
  street: string;

  @IsNumber()
  @ApiProperty()
  number: number;

  @IsString()
  @ApiProperty()
  postalCode: string;

  @IsString()
  @IsOptional()
  @ApiProperty()
  complement?: string | undefined;

  @IsString()
  @ApiProperty()
  city: string;

  @IsString()
  @ApiProperty()
  state: string;

  @IsString()
  @ApiProperty()
  neighborhood: string;

  @ApiProperty()
  @IsString()
  @InscriptionCourseExist({ message: 'Processo seletivo não encontrado' })
  inscriptionId: string;

  @ApiProperty()
  @IsOptional()
  // A tela manda o objeto vazio quando a pessoa é maior de idade.
  @ValidateIf(({ birthday }) => isMinor(birthday))
  @ValidateNested()
  @Type(() => CreateLegalGuardianInput)
  legalGuardian?: CreateLegalGuardianInput;

  @ApiProperty()
  @IsArray()
  @IsObject({ each: true })
  socioeconomic: SocioeconomicAnswer[];
}
