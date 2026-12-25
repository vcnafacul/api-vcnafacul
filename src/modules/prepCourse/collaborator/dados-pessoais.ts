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

/**
 * tickets/074 02: o que mudou na conta, para o espelho não apagar o que a
 * pessoa informou no aceite. Nome social e "usa nome social" andam juntos.
 */
export function dadosPessoaisQueMudaram(
  antes: Parameters<typeof dadosPessoaisDoUsuario>[0],
  depois: Parameters<typeof dadosPessoaisDoUsuario>[0],
): Partial<DadosPessoaisDoColaborador> {
  const [a, d] = [
    dadosPessoaisDoUsuario(antes),
    dadosPessoaisDoUsuario(depois),
  ];
  const mudouSocial =
    a.socialName !== d.socialName || a.useSocialName !== d.useSocialName;
  return {
    ...(a.firstName !== d.firstName && { firstName: d.firstName }),
    ...(a.lastName !== d.lastName && { lastName: d.lastName }),
    ...(a.phone !== d.phone && { phone: d.phone }),
    ...(mudouSocial && {
      socialName: d.socialName,
      useSocialName: d.useSocialName,
    }),
  };
}
