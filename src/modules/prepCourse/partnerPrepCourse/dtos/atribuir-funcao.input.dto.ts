import { ApiProperty } from '@nestjs/swagger';
import { IsArray, IsString } from 'class-validator';

export class AtribuirFuncaoDtoInput {
  @ApiProperty({ description: 'o usuário colaborador' })
  @IsString()
  userId: string;

  /** tickets/066 07a: as funções do cursinho (lista vazia = nenhuma). */
  @ApiProperty({ type: [String], description: 'as funções do cursinho' })
  @IsArray()
  @IsString({ each: true })
  roleIds: string[];
}
