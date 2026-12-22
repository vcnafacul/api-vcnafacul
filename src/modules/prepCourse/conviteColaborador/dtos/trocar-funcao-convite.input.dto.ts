import { ApiProperty } from '@nestjs/swagger';
import { IsArray, IsString } from 'class-validator';

export class TrocarFuncaoDoConviteDtoInput {
  /** tickets/066 07b: as funções do cursinho (1 a 5). */
  @ApiProperty({ type: [String] })
  @IsArray()
  @IsString({ each: true })
  roleIds: string[];
}
