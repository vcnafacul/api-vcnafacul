import { ApiProperty } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsNotEmpty,
  IsOptional,
  IsString,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { CPF } from 'src/shared/validator/cpf.validator';

/** Responsável legal na correção (tickets/068 04). */
export class CorrecaoResponsavelDtoInput {
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  fullName?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @CPF({ message: 'CPF do responsável inválido' })
  cpf?: string;

  // Só para CRIAR o responsável (estudante que passa a ser menor).
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  phone?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  family_relationship?: string;
}

/**
 * Correção cadastral do estudante pelo cursinho (tickets/068 04). Todos os
 * campos são opcionais — só vai o que muda —, menos a justificativa.
 */
export class CorrecaoCadastralDtoInput {
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  firstName?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  lastName?: string;

  @ApiProperty({ required: false, example: '2008-05-01' })
  @IsOptional()
  @IsDateString()
  birthday?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  socialName?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsBoolean()
  useSocialName?: boolean;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @CPF({ message: 'CPF inválido' })
  cpf?: string;

  @ApiProperty({ required: false, type: CorrecaoResponsavelDtoInput })
  @IsOptional()
  @ValidateNested()
  @Type(() => CorrecaoResponsavelDtoInput)
  legalGuardian?: CorrecaoResponsavelDtoInput;

  @ApiProperty({
    description: 'Por que o dado foi corrigido (mín. 10 caracteres)',
  })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(10, {
    message: 'A justificativa precisa de pelo menos 10 caracteres',
  })
  justificativa: string;
}
