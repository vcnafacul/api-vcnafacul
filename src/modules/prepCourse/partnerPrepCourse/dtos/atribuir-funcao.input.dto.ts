import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsArray, IsOptional, IsString } from 'class-validator';

export class AtribuirFuncaoDtoInput {
  @ApiProperty({ description: 'o usuário colaborador' })
  @IsString()
  userId: string;

  /** tickets/066 07a: as funções do cursinho (lista vazia = nenhuma). */
  @ApiPropertyOptional({
    type: [String],
    description: 'as funções do cursinho',
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  roleIds?: string[];

  /** Antigo (uma função): aceito por um deploy, vira `[roleId]`. */
  @ApiPropertyOptional({
    deprecated: true,
    description: 'a função do cursinho',
  })
  @IsOptional()
  @IsString()
  roleId?: string;
}
