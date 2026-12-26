import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsArray,
  IsBoolean,
  IsEmail,
  IsOptional,
  IsString,
  ValidateIf,
} from 'class-validator';
import { GeoExist } from 'src/modules/geo/validator/geo-exist.validator';
import { UserExist } from 'src/modules/user/validator/user-exist.validator';

export class PartnerPrepCourseDtoInput {
  @ApiProperty()
  @GeoExist({ message: 'GeoLocation não existe not exist' })
  geoId: string;

  /**
   * O email de quem vai representar (tickets/075 02): o cursinho nasce sem
   * representante e o convite sai para este email.
   */
  @ApiPropertyOptional()
  @IsOptional()
  @IsEmail({}, { message: 'Informe um email válido' })
  representativeEmail?: string;

  /** Os perfis de quem aceitar (1 a 5 perfis base); vem com o email. */
  @ApiPropertyOptional({ type: [String] })
  @ValidateIf((dto) => !!dto.representativeEmail)
  @IsArray()
  @IsString({ each: true })
  roleIds?: string[];

  /** Caminho antigo, sem convite: sai no tickets/075 04. */
  @ApiPropertyOptional()
  @ValidateIf((dto) => !dto.representativeEmail)
  @UserExist({ message: 'Usuário não encontrado' })
  representative?: string;

  @ApiProperty()
  @IsOptional()
  @IsBoolean()
  force?: boolean = false;
}
