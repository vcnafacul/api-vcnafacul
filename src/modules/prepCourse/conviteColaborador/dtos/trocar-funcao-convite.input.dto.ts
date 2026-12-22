import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsArray, IsOptional, IsString } from 'class-validator';

export class TrocarFuncaoDoConviteDtoInput {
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
