import { ApiProperty } from '@nestjs/swagger';
import { IsArray, IsEmail, IsString } from 'class-validator';

export class CriarConviteDtoInput {
  @ApiProperty()
  @IsEmail({}, { message: 'Informe um email válido' })
  email: string;

  /** tickets/066 07b: as funções do cursinho (1 a 5). */
  @ApiProperty({ type: [String] })
  @IsArray()
  @IsString({ each: true })
  roleIds: string[];
}
