import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsArray, IsEmail, IsOptional, IsString } from 'class-validator';

export class InviteRepresentativeDtoInput {
  @ApiProperty()
  @IsEmail({}, { message: 'Informe um email válido' })
  email: string;

  /** Perfis base da plataforma ou funções do cursinho (1 a 5). */
  @ApiProperty({ type: [String] })
  @IsArray()
  @IsString({ each: true })
  roleIds: string[];

  /** O que o representante atual recebe no aceite; obrigatório se houver um. */
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  previousRepresentativeRoleIds?: string[];
}
