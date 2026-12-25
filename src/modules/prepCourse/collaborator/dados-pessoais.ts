import type { User } from 'src/modules/user/user.entity';
import type { Collaborator } from './collaborator.entity';

export type DadosPessoaisDoColaborador = Pick<
  Collaborator,
  'firstName' | 'lastName' | 'socialName' | 'useSocialName' | 'phone'
>;

/**
 * tickets/074 01: os dados pessoais que o colaborador guarda, copiados da
 * conta. `useSocialName` sem nome social vira `false` — senão a tela mostraria
 * um nome vazio.
 */
export function dadosPessoaisDoUsuario(
  user: Pick<
    User,
    'firstName' | 'lastName' | 'socialName' | 'useSocialName' | 'phone'
  >,
): DadosPessoaisDoColaborador {
  const socialName = user.socialName?.trim() || null;
  return {
    firstName: user.firstName,
    lastName: user.lastName,
    socialName,
    useSocialName: !!user.useSocialName && !!socialName,
    phone: user.phone,
  };
}
