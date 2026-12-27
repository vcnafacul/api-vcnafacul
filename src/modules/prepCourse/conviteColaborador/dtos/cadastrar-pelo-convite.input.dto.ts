import {
  ApiProperty,
  IntersectionType,
  OmitType,
  PickType,
} from '@nestjs/swagger';
import { IsString } from 'class-validator';
import { CreateUserDtoInput } from 'src/modules/user/dto/create.dto.input';
import { CollaboratorPersonalDataDtoInput } from '../../collaborator/dtos/collaborator-personal-data.dto.input';

/**
 * O cadastro normal + o token do convite (card 05 de `convite-de-colaborador`).
 * Herda todas as validações do cadastro — nascimento (14+), LGPD...
 *
 * Nome, sobrenome e telefone vão também para o colaborador, com a regra dele
 * (tickets/079).
 */
export class CadastrarPeloConviteDtoInput extends IntersectionType(
  OmitType(CreateUserDtoInput, ['firstName', 'lastName', 'phone'] as const),
  PickType(CollaboratorPersonalDataDtoInput, [
    'firstName',
    'lastName',
    'phone',
  ] as const),
) {
  @ApiProperty({ description: 'o token do link do email' })
  @IsString()
  token: string;
}
