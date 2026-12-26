import { HttpException, HttpStatus } from '@nestjs/common';
import { EntityManager, In } from 'typeorm';
import { Role } from '../role/role.entity';

/**
 * tickets/066: onde ainda é preciso **um** perfil (nome na tela, mensagem de
 * log), vale o principal — menor `name`, desempate por `id`. N:N não tem ordem: sem critério fixo, o "um perfil"
 * mudaria de um request para outro.
 */
export function perfilPrincipal<T extends Pick<Role, 'id' | 'name'>>(
  roles: T[] | undefined | null,
): T | undefined {
  if (!roles?.length) return undefined;
  return [...roles].sort(
    (a, b) =>
      a.name.localeCompare(b.name, 'pt-BR') ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  )[0];
}

/**
 * tickets/066 03: os perfis na forma das saídas da api (`{ id, name }`), na
 * ordem do perfil principal (nome, depois id). Lista vazia = sem perfil.
 */
export function perfisParaSaida(
  roles: Pick<Role, 'id' | 'name'>[] | undefined | null,
): { id: string; name: string }[] {
  return [...(roles ?? [])]
    .sort(
      (a, b) =>
        a.name.localeCompare(b.name, 'pt-BR') ||
        (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    )
    .map((r) => ({ id: r.id, name: r.name }));
}

/**
 * tickets/066 01b: **o** jeito de gravar perfis. Substitui as linhas do
 * usuário na `users_roles`, no `manager` recebido, para valer a transação de
 * quem chama.
 */
export async function gravarPerfis(
  manager: EntityManager,
  userId: string,
  roleIds: string[],
): Promise<void> {
  const ids = [...new Set(roleIds)];
  const roles = ids.length
    ? await manager.getRepository(Role).findBy({ id: In(ids) })
    : [];
  if (roles.length !== ids.length) {
    throw new HttpException('Role not found', HttpStatus.NOT_FOUND);
  }

  // ⚠️ Só apaga se houver linha. Na conta nova, um DELETE que não acha nada
  // trava o intervalo do índice (REPEATABLE READ) e dois cadastros ao mesmo
  // tempo se matam com ER_LOCK_DEADLOCK no INSERT. O SELECT simples é leitura
  // consistente: não trava nada.
  const [temLinha] = await manager.query(
    'SELECT 1 AS existe FROM users_roles WHERE user_id = ? LIMIT 1',
    [userId],
  );
  if (temLinha) {
    await manager.query('DELETE FROM users_roles WHERE user_id = ?', [userId]);
  }
  if (ids.length) {
    await manager.query(
      `INSERT INTO users_roles (user_id, role_id) VALUES ${ids
        .map(() => '(?, ?)')
        .join(', ')}`,
      ids.flatMap((roleId) => [userId, roleId]),
    );
  }
}

/** tickets/066 07a (D4): no máximo isto de perfis por atribuição. */
export const MAXIMO_DE_PERFIS = 5;

/** Lista de perfis pedida numa rota: sem repetidos, até `MAXIMO_DE_PERFIS`. */
export function conferirListaDePerfis(roleIds: string[]): void {
  if (new Set(roleIds).size !== roleIds.length) {
    throw new HttpException('Perfil repetido na lista', HttpStatus.BAD_REQUEST);
  }
  if (roleIds.length > MAXIMO_DE_PERFIS) {
    throw new HttpException(
      `No máximo ${MAXIMO_DE_PERFIS} perfis`,
      HttpStatus.BAD_REQUEST,
    );
  }
}

/**
 * tickets/066 07a (D6): de quem é a lista que uma rota troca. A rota do
 * cursinho mexe só nos perfis **daquele** cursinho; a do admin, só nos **de
 * plataforma** (sem cursinho). O resto do que a pessoa tem fica.
 */
export type EscopoDosPerfis =
  | { cursinhoId: string }
  | 'plataforma'
  /**
   * 07b: **todos** os perfis de cursinho (de qualquer cursinho) — o aceite do
   * convite. Quem aceita não é colaborador de cursinho nenhum: perfil de outro
   * cursinho que sobrou é lixo e daria as permissões dele no cursinho novo.
   */
  | 'cursinhos'
  /**
   * tickets/075 02: o de cima **e** os perfis base que gerenciam as permissões
   * do cursinho — o aceite do convite de colaborador e, desde o tickets/075 05,
   * a exclusão. Quem representou um
   * cursinho pode ter um deles, e com ele administraria o cursinho novo, que não
   * consegue tirá-lo (é de plataforma). Quem tem `alterarPermissao` já é da
   * administração do projeto: o perfil fica.
   */
  | 'cursinho-novo'
  /**
   * tickets/075 02: as funções daquele cursinho **e** os perfis base — o que o
   * admin escolhe para o representante e para quem deixa o cargo. Perfil de
   * plataforma que não é base (ex.: admin) fica.
   */
  | { cursinhoId: string; comBase: true }
  /**
   * tickets/075 05: as funções daquele cursinho **e** o perfil base que gerencia
   * as permissões do cursinho (o mesmo recorte do 'cursinho-novo') — inativar.
   */
  | { cursinhoId: string; comBaseDeGestao: true };

interface PerfilAtual {
  id: string;
  cursinhoId: string | null;
  base: number;
  gerenciaCursinho: number;
}

/** O perfil está no `escopo` — é um dos que a troca tira? */
function noEscopo(p: PerfilAtual, escopo: EscopoDosPerfis): boolean {
  const dePlataforma = p.cursinhoId === null;
  const baseDeGestao = dePlataforma && !!Number(p.gerenciaCursinho);
  if (escopo === 'plataforma') return dePlataforma;
  if (escopo === 'cursinhos') return !dePlataforma;
  if (escopo === 'cursinho-novo') return !dePlataforma || baseDeGestao;
  if (p.cursinhoId === escopo.cursinhoId) return true;
  if ('comBase' in escopo) return dePlataforma && !!Number(p.base);
  return 'comBaseDeGestao' in escopo && baseDeGestao;
}

/**
 * Troca só os perfis do `escopo` por `roleIds` e mantém os outros. Trava a
 * linha do usuário: duas trocas ao mesmo tempo (cursinho e admin) não se
 * apagam. Devolve os perfis que ficaram, na ordem de saída.
 *
 * ⚠️ `conferir` roda **depois** da trava: quem decide por permissão confere de
 * novo ali (o alvo pode ter virado admin ou sido inativado entre a leitura e a
 * escrita) e lança para desistir sem gravar.
 */
export async function gravarPerfisNoEscopo(
  manager: EntityManager,
  userId: string,
  escopo: EscopoDosPerfis,
  roleIds: string[],
  conferir?: (m: EntityManager) => Promise<void>,
): Promise<{ id: string; name: string }[]> {
  await manager.query('SELECT id FROM users WHERE id = ? FOR UPDATE', [userId]);
  if (conferir) await conferir(manager);
  const atuais: PerfilAtual[] = await manager.query(
    `SELECT ur.role_id AS id, r.partnerPrepCourseId AS cursinhoId, r.base AS base,
              (r.base AND r.gerenciar_permissoes_cursinho AND NOT r.alterar_permissao) AS gerenciaCursinho
       FROM users_roles ur JOIN roles r ON r.id = ur.role_id
       WHERE ur.user_id = ?`,
    [userId],
  );
  const ficam = atuais.filter((a) => !noEscopo(a, escopo)).map((a) => a.id);
  const ids = [...new Set([...ficam, ...roleIds])];
  await gravarPerfis(manager, userId, ids);
  const roles = ids.length
    ? await manager.getRepository(Role).findBy({ id: In(ids) })
    : [];
  return perfisParaSaida(roles);
}
