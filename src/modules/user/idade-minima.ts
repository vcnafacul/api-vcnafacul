import { calculateAge } from 'src/utils/age';

export const IDADE_MINIMA = 14;

/**
 * A pessoa confirma na caixa que tem 14 anos ou mais. O client antigo não tem a
 * caixa e manda o nascimento: vale a conta (sai no 05c do tickets/073).
 */
export function temIdadeMinima({
  isAtLeast14,
  birthday,
}: {
  isAtLeast14?: boolean;
  birthday?: Date | string;
}): boolean {
  if (typeof isAtLeast14 === 'boolean') return isAtLeast14;
  return !!birthday && calculateAge(birthday) >= IDADE_MINIMA;
}
