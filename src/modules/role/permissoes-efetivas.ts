import { Permissions } from './permissions/permissions';
import { Role } from './role.entity';

/**
 * tickets/066: as permissões de quem tem vários perfis são a **união** (OR).
 * Nenhuma permissão tira acesso, então somar perfis nunca dá menos do que um
 * deles nem mais do que o concedido. Ninguém lê a coluna antiga (`users.roleId`) para
 * decidir permissão: é sempre por aqui.
 */

/** Chaves do `Role` que não são flags (o resto que for verdadeiro vira permissão). */
const NAO_SAO_FLAGS = ['id', 'createdAt', 'updatedAt', 'name'];

/**
 * Valor do enum (`gerenciar_estudantes`, o nome da coluna) → propriedade do
 * `Role` (`gerenciarEstudantes`). As chaves do enum são as propriedades.
 */
const PROPRIEDADE_DA_PERMISSAO = new Map<string, keyof Role>(
  Object.entries(Permissions).map(([propriedade, valor]) => [
    valor,
    propriedade as keyof Role,
  ]),
);

/**
 * Algum perfil dá a `permissao`? ⚠️ Recebe **só** o enum `Permissions` —
 * `base`, `isRecommended`, datas e relações não são permissão e nem compilam.
 */
export function tem(
  roles: Role[] | undefined | null,
  permissao: Permissions,
): boolean {
  const propriedade = PROPRIEDADE_DA_PERMISSAO.get(permissao);
  return !!propriedade && !!roles?.some((r) => r?.[propriedade] === true);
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
 * sempre foram. Sem perfil e só o `aluno` dão `[]` (era `['aluno']`, até o
 * card 05a): os dois têm de dar o mesmo token. O `aluno` vai pelo nome porque
 * `base`/`isRecommended` dele entrariam na lista.
 */
export function chavesDoToken(roles: Role[] | undefined | null): string[] {
  if (roles?.length && roles.every((r) => r.name === 'aluno')) return [];
  return chavesVerdadeiras(roles);
}

/**
 * Permissões que o aluno pode ter sem deixar de ser aluno: o perfil
 * `estudante` tem `visualizarMinhasInscricoes`.
 */
const PERMISSOES_DE_ALUNO: Permissions[] = [
  Permissions.visualizarMinhasInscricoes,
];

/**
 * tickets/066 05a (A3): tem alguma permissão além das de aluno? Quem não tem
 * (sem perfil, `aluno`, `estudante`, perfil sem flag) é tratado como aluno.
 */
export function temPermissaoAlemDeAluno(
  roles: Role[] | undefined | null,
): boolean {
  return Object.values(Permissions).some(
    (p) => !PERMISSOES_DE_ALUNO.includes(p) && tem(roles, p),
  );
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
