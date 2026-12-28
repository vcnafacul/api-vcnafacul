import {
  ApiProperty,
  IntersectionType,
  OmitType,
  PickType,
} from '@nestjs/swagger';
import { IsString } from 'class-validator';
import { CreateUserDtoInput } from 'src/modules/user/dto/create.dto.input';
import { CadastroPeloGoogleDtoInput } from 'src/modules/user/google/cadastro-pelo-google.dto.input';
import { CollaboratorPersonalDataDtoInput } from '../../collaborator/dtos/collaborator-personal-data.dto.input';

/**
 * Nome, sobrenome e telefone são do **colaborador**, com a regra dele
 * (tickets/079) — a conta não os guarda (tickets/073 05b).
 */
class DadosDoColaborador extends PickType(CollaboratorPersonalDataDtoInput, [
  'firstName',
  'lastName',
  'phone',
] as const) {}

/**
 * O cadastro normal + os dados do colaborador + o token do convite (card 05 de
 * `convite-de-colaborador`). O nome social, se vier, é o que ele usa.
 */
export class CadastrarPeloConviteDtoInput extends IntersectionType(
  OmitType(CreateUserDtoInput, ['firstName'] as const),
  DadosDoColaborador,
) {
  @ApiProperty({ description: 'o token do link do email' })
  @IsString()
  token: string;
}

/** O 2º passo do Google + os dados do colaborador; o convite vem do cookie. */
export class CadastrarPeloConviteComGoogleDtoInput extends IntersectionType(
  OmitType(CadastroPeloGoogleDtoInput, ['firstName'] as const),
  DadosDoColaborador,
) {}
