import { ApiProperty } from '@nestjs/swagger';
import { IsArray, IsEmail, IsString } from 'class-validator';
import { GeoExist } from 'src/modules/geo/validator/geo-exist.validator';

export class PartnerPrepCourseDtoInput {
  @ApiProperty()
  @IsString()
  @GeoExist({ message: 'GeoLocation não existe not exist' })
  geoId: string;

  /**
   * O email de quem vai representar (tickets/075 02): o cursinho nasce sem
   * representante e o convite sai para este email.
   */
  @ApiProperty()
  @IsEmail({}, { message: 'Informe um email válido' })
  representativeEmail: string;

  /** Os perfis de quem aceitar (1 a 5 perfis base). */
  @ApiProperty({ type: [String] })
  @IsArray({ message: 'Escolha ao menos um perfil para o representante.' })
  @IsString({ each: true })
  roleIds: string[];
}
