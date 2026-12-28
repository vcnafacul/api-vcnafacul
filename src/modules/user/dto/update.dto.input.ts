import { ApiProperty, PartialType, PickType } from '@nestjs/swagger';
import {
  IsBoolean,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
} from 'class-validator';
import { Gender } from '../enum/gender';
import { CreateUserDtoInput } from './create.dto.input';

/**
 * O "Meu perfil". Além do apelido, os campos pessoais que o client antigo ainda
 * edita; saem quando a tela tiver só o apelido (tickets/073 05c).
 */
class CamposDoPerfil extends PickType(CreateUserDtoInput, [
  'nickname',
  'socialName',
  'birthday',
] as const) {
  @IsNotEmpty()
  @IsString()
  @ApiProperty()
  firstName: string;

  @IsNotEmpty()
  @IsString()
  @ApiProperty()
  lastName: string;

  @IsNotEmpty()
  @IsString()
  @ApiProperty()
  phone: string;

  @IsEnum(Gender)
  @ApiProperty()
  gender: Gender;

  @IsNotEmpty()
  @IsString()
  @ApiProperty()
  state: string;

  @IsNotEmpty()
  @IsString()
  @ApiProperty()
  city: string;

  @IsNotEmpty()
  @IsString()
  @ApiProperty()
  about: string;
}

export class UpdateUserDTOInput extends PartialType(CamposDoPerfil) {
  @IsOptional()
  @IsBoolean()
  @ApiProperty({ required: false })
  useSocialName?: boolean;
}
