import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsObject, IsString, ValidateNested } from 'class-validator';
import { CollaboratorPersonalDataDtoInput } from '../../collaborator/dtos/collaborator-personal-data.dto.input';

export class AceitarConviteDtoInput {
  @ApiProperty({ description: 'o token do link do email' })
  @IsString()
  token: string;

  @ApiProperty({ type: CollaboratorPersonalDataDtoInput })
  // o `ValidateNested` sozinho deixa passar `[]` e a falta de `dados`
  @IsObject({ message: 'Preencha seus dados para aceitar o convite' })
  @ValidateNested()
  @Type(() => CollaboratorPersonalDataDtoInput)
  dados: CollaboratorPersonalDataDtoInput;
}
