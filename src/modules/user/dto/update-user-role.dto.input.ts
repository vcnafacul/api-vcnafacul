import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsArray, IsOptional, IsString } from 'class-validator';
import { RoleExist } from 'src/modules/role/validator/role-exist.validator';
import { UserExist } from 'src/modules/user/validator/user-exist.validator';

export class UpdateUserRoleInput {
  @UserExist({ message: 'User not exist' })
  @ApiProperty()
  userId: string;

  /** tickets/066 07a: os perfis de plataforma (lista vazia = nenhum). */
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  roleIds?: string[];

  /** Antigo (um perfil): aceito por um deploy, vira `[roleId]`. */
  @ApiPropertyOptional({ deprecated: true })
  @IsOptional()
  @RoleExist({ message: 'Role not exist' })
  roleId?: string;
}
