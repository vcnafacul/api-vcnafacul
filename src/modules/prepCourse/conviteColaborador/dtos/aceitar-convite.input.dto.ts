import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsObject,
  IsOptional,
  IsString,
  ValidateNested,
} from 'class-validator';
import { CollaboratorPersonalDataDtoInput } from '../../collaborator/dtos/collaborator-personal-data.dto.input';

export class AceitarConviteDtoInput {
  @ApiProperty({ description: 'o token do link do email' })
  @IsString()
  token: string;

  /** Opcional até o card 05 de tickets/074: sem ele, os dados vêm da conta. */
  @ApiProperty({ required: false, type: CollaboratorPersonalDataDtoInput })
  @IsOptional()
  @IsObject() // o `ValidateNested` sozinho deixa passar `[]`
  @ValidateNested()
  @Type(() => CollaboratorPersonalDataDtoInput)
  dados?: CollaboratorPersonalDataDtoInput;
}
