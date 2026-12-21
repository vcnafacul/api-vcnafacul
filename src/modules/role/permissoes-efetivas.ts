import { Role } from './role.entity';

/**
 * tickets/066: as permissões de quem tem vários perfis são a **união** (OR).
 * Nenhuma permissão tira acesso, então somar perfis nunca dá menos do que um
 * deles nem mais do que o concedido. Ninguém lê `user.perfilLegado` para
 * decidir permissão: é sempre por aqui.
 */

/** Chaves do `Role` que não são flags (o resto que for verdadeiro vira permissão). */
const NAO_SAO_FLAGS = ['id', 'createdAt', 'updatedAt', 'name'];

/** O perfil dá a permissão `chave` (nome da propriedade do `Role`, camelCase)? */
export function tem(roles: Role[] | undefined | null, chave: string): boolean {
  return !!roles?.some((r) => !!r?.[chave as keyof Role]);
}

/** Todas as flags verdadeiras em algum dos perfis, como objeto `{ flag: true }`. */
export function permissoesEfetivas(
  roles: Role[] | undefined | null,
): Record<string, boolean> {
  const efetivas: Record<string, boolean> = {};
  for (const chave of chavesVerdadeiras(roles)) efetivas[chave] = true;
  return efetivas;
}

/**
 * A lista `roles` do JWT. ⚠️ Reproduz o `mapperRole` antigo: toda chave
 * verdadeira menos id/datas/nome — `base` e `isRecommended` vão junto, como
 * sempre foram. Só o perfil `aluno` vira `['aluno']` (sai no card 05a).
 */
export function chavesDoToken(roles: Role[] | undefined | null): string[] {
  if (roles?.length && roles.every((r) => r.name === 'aluno')) {
    return ['aluno'];
  }
  return chavesVerdadeiras(roles);
}

function chavesVerdadeiras(roles: Role[] | undefined | null): string[] {
  const chaves: string[] = [];
  for (const role of roles ?? []) {
    for (const chave of Object.keys(role)) {
      if (
        !NAO_SAO_FLAGS.includes(chave) &&
        role[chave as keyof Role] &&
        !chaves.includes(chave)
      ) {
        chaves.push(chave);
      }
    }
  }
  return chaves;
}
