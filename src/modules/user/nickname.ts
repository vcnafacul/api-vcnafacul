import { User } from './user.entity';

/** Tamanho da coluna `users.nickname`. */
export const NICKNAME_MAX = 30;

/**
 * O apelido de quem ainda não escolheu um: nome social de quem usa, senão o
 * primeiro nome. É a mesma regra do UPDATE da migration (tickets/073 05a); sai
 * quando o apelido for obrigatório (05c).
 */
export function apelidoPadrao(
  user: Pick<User, 'firstName' | 'socialName' | 'useSocialName'>,
): string | null {
  const social = user.useSocialName ? user.socialName?.trim() : '';
  const nome = social || user.firstName?.trim() || '';
  // por caractere, como o LEFT do MySQL: `slice` cortaria um emoji ao meio
  return [...nome].slice(0, NICKNAME_MAX).join('').trim() || null;
}
