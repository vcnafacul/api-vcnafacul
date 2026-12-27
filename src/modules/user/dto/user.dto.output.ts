import {
  IsBoolean,
  IsDateString,
  IsEnum,
  IsNotEmpty,
  IsString,
} from 'class-validator';
import { AfinidadeDto } from 'src/modules/prepCourse/collaborator/dtos/collaborator-frentes.dto.output';
import { DadosPessoaisDoColaborador } from 'src/modules/prepCourse/collaborator/dados-pessoais';
import { Gender } from '../enum/gender';

export class UserDtoOutput {
  @IsString()
  id: string = '';

  /** tickets/073 05a. */
  @IsString()
  nickname: string = '';

  @IsNotEmpty()
  firstName: string = '';

  @IsNotEmpty()
  lastName: string = '';

  @IsNotEmpty()
  email: string = '';

  @IsNotEmpty()
  socialName: string = '';

  @IsNotEmpty()
  phone: string = '';

  @IsEnum(Gender)
  gender: Gender = Gender.Other;

  @IsDateString()
  birthday: Date = new Date();

  @IsNotEmpty()
  street: string = '';

  @IsNotEmpty()
  number: number = 0;

  @IsNotEmpty()
  postalCode: string = '';

  @IsNotEmpty()
  complement: string = '';

  @IsNotEmpty()
  neighborhood: string = '';

  @IsNotEmpty()
  state: string = '';

  @IsNotEmpty()
  city: string = '';

  @IsNotEmpty()
  about?: string = '';

  @IsBoolean()
  collaborator: boolean = false;

  @IsString()
  collaboratorDescription?: string = undefined;

  @IsString()
  collaboratorPhoto?: string = undefined;

  @IsBoolean()
  useSocialName: boolean = false;

  collaboratorFrentes?: string[] = undefined;
  afinidades?: AfinidadeDto[] = undefined;
  profiles?: string[] = undefined;

  /** tickets/074 02: nome e telefone do colaborador; só em `GET /user/me`. */
  dadosDoColaborador?: DadosPessoaisDoColaborador & { ativo: boolean } =
    undefined;

  /** tickets/068 07: com matrícula ativa, "Meu perfil" não edita o cadastro. */
  cadastroBloqueado?: boolean = undefined;
}
