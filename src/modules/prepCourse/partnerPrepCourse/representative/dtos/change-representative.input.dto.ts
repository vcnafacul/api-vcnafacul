import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsArray, IsOptional, IsString } from 'class-validator';

export class ChangeRepresentativeDtoInput {
  @ApiProperty({
    description:
      'o colaborador deste cursinho (id do usuário) que passa a representar',
  })
  @IsString()
  representative: string;

  /** Perfis base da plataforma ou funções do cursinho (1 a 5). */
  @ApiProperty({ type: [String] })
  @IsArray({ message: 'Escolha ao menos um perfil para o representante.' })
  @IsString({ each: true })
  roleIds: string[];

  /** O que o representante atual recebe; obrigatório se houver um. */
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  previousRepresentativeRoleIds?: string[];
}
