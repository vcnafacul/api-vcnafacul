import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { CreateUserDtoInput } from 'src/modules/user/dto/create.dto.input';
import { aparado } from '../../collaborator/dtos/collaborator-personal-data.dto.input';

/**
 * O cadastro normal + o token do convite (card 05 de `convite-de-colaborador`).
 * Herda todas as validações do cadastro — nascimento (14+), LGPD...
 *
 * Nome e sobrenome vão também para o colaborador, com a regra dele: só espaços
 * não vale. O telefone ainda não: o campo do client é livre (tickets/079).
 */
export class CadastrarPeloConviteDtoInput extends CreateUserDtoInput {
  @ApiProperty()
  @Transform(aparado)
  @IsString({ message: 'Informe o nome' })
  @IsNotEmpty({ message: 'Informe o nome' })
  @MaxLength(255)
  firstName: string;

  @ApiProperty()
  @Transform(aparado)
  @IsString({ message: 'Informe o sobrenome' })
  @IsNotEmpty({ message: 'Informe o sobrenome' })
  @MaxLength(255)
  lastName: string;

  @ApiProperty({ description: 'o token do link do email' })
  @IsString()
  token: string;
}
