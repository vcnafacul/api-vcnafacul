import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsArray, IsEmail, IsOptional, IsString } from 'class-validator';

export class CriarConviteDtoInput {
  @ApiProperty()
  @IsEmail({}, { message: 'Informe um email válido' })
  email: string;

  /** tickets/066 07b: as funções do cursinho (1 a 5). */
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  roleIds?: string[];

  /** Antigo (uma função): aceito por um deploy, vira `[roleId]`. */
  @ApiPropertyOptional({ deprecated: true })
  @IsOptional()
  @IsString()
  roleId?: string;
}
