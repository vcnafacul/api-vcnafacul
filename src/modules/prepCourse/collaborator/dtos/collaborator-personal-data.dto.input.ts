import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  ValidateIf,
} from 'class-validator';

export const aparado = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/** Nome e telefone que o colaborador informa (tickets/074 02). */
export class CollaboratorPersonalDataDtoInput {
  @ApiProperty()
  @Transform(aparado)
  @IsString({ message: 'Informe o nome' })
  @IsNotEmpty({ message: 'Informe o nome' })
  @MaxLength(255)
  firstName: string;

  @ApiProperty()
  @Transform(aparado)
  @IsString({ message: 'Informe o sobrenome' })
  @IsNotEmpty({ message: 'Informe o sobrenome' })
  @MaxLength(255)
  lastName: string;

  @ApiProperty({ required: false, default: false })
  @IsOptional()
  @IsBoolean()
  useSocialName: boolean = false;

  @ApiProperty({
    required: false,
    description: 'obrigatório com `useSocialName`',
  })
  @Transform(({ value }) => aparado({ value }) || null)
  @ValidateIf((d) => d.useSocialName === true || d.socialName !== null)
  @IsString({ message: 'Informe o nome social' })
  @MaxLength(255)
  socialName: string | null = null;

  @ApiProperty({
    description: 'com DDD, 10 ou 11 dígitos; gravado só com os dígitos',
    example: '(11) 98888-0000',
  })
  @Transform(({ value }) =>
    typeof value === 'string' ? value.replace(/[\s().-]/g, '') : value,
  )
  @IsString({ message: 'Informe o telefone' })
  @Matches(/^[1-9]{2}\d{8,9}$/, {
    message: 'Informe o telefone com DDD (10 ou 11 dígitos)',
  })
  phone: string;
}
