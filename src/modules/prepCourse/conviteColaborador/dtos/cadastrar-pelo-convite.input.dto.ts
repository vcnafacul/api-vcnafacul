import { ApiProperty, IntersectionType, PickType } from '@nestjs/swagger';
import { IsOptional, IsString } from 'class-validator';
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
] as const) {
  /** Se vier, é o nome que ele usa. */
  @IsOptional()
  @IsString()
  @ApiProperty({ required: false })
  socialName?: string;
}

/**
 * O cadastro normal + os dados do colaborador + o token do convite (card 05 de
 * `convite-de-colaborador`).
 */
export class CadastrarPeloConviteDtoInput extends IntersectionType(
  CreateUserDtoInput,
  DadosDoColaborador,
) {
  @ApiProperty({ description: 'o token do link do email' })
  @IsString()
  token: string;
}

/** O 2º passo do Google + os dados do colaborador; o convite vem do cookie. */
export class CadastrarPeloConviteComGoogleDtoInput extends IntersectionType(
  CadastroPeloGoogleDtoInput,
  DadosDoColaborador,
) {}
