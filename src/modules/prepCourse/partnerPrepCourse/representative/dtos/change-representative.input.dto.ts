import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsArray, IsBoolean, IsOptional, IsString } from 'class-validator';

export class ChangeRepresentativeDtoInput {
  @ApiProperty({ description: 'o usuário que passa a representar' })
  @IsString()
  representative: string;

  /** Com `roleIds`: promove quem já é colaborador deste cursinho. */
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  roleIds?: string[];

  /** O que o representante atual recebe; obrigatório se houver um. */
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  previousRepresentativeRoleIds?: string[];

  /** Caminho antigo, sem `roleIds`: sai no tickets/075 04. */
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  force?: boolean;
}
