import { ApiProperty } from '@nestjs/swagger';
import { IsArray, IsString } from 'class-validator';
import { UserExist } from 'src/modules/user/validator/user-exist.validator';

export class UpdateUserRoleInput {
  @IsString()
  @UserExist({ message: 'User not exist' })
  @ApiProperty()
  userId: string;

  /** tickets/066 07a: os perfis de plataforma (lista vazia = nenhum). */
  @ApiProperty({ type: [String] })
  @IsArray()
  @IsString({ each: true })
  roleIds: string[];
}
