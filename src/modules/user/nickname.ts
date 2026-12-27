import { User } from './user.entity';

/** Mínimo do apelido escolhido; o que vem do nome pode ter 1 letra. */
export const NICKNAME_MIN = 2;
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

/**
 * O apelido ainda é o do nome (ninguém escolheu outro): quem troca o nome da
 * conta recalcula o apelido junto. Perguntar **antes** de trocar o nome.
 */
export function apelidoVemDoNome(
  user: Pick<User, 'nickname' | 'firstName' | 'socialName' | 'useSocialName'>,
): boolean {
  return !user.nickname || user.nickname === apelidoPadrao(user);
}
