import { AfinidadeDto } from 'src/modules/prepCourse/collaborator/dtos/collaborator-frentes.dto.output';
import { DadosPessoaisDoColaborador } from 'src/modules/prepCourse/collaborator/dados-pessoais';
import { User } from '../user.entity';

/**
 * tickets/073 08: o que o token de login leva do usuário. ⚠️ Fica no
 * localStorage de quem entra: nada de dado pessoal aqui.
 */
export type UsuarioDoToken = Pick<User, 'id' | 'email' | 'nickname'>;

/** Campo a campo, e não por cópia: coluna nova na conta não vaza no token. */
export function usuarioDoToken({ id, email, nickname }: User): UsuarioDoToken {
  return { id, email, nickname };
}

/** `GET /user/me`: a conta e, se houver, o vínculo de colaborador. */
export interface UserDtoOutput extends UsuarioDoToken {
  /** Também `true` para o inativo: ver `dadosDoColaborador.ativo`. */
  collaborator: boolean;
  collaboratorDescription?: string;
  collaboratorPhoto?: string;
  collaboratorFrentes?: string[];
  afinidades?: AfinidadeDto[];
  profiles?: string[];

  /** tickets/074 02: nome e telefone do colaborador. */
  dadosDoColaborador?: DadosPessoaisDoColaborador & { ativo: boolean };

  /** tickets/068 07: com matrícula ativa, os dados são do cursinho. */
  cadastroBloqueado?: boolean;
}
