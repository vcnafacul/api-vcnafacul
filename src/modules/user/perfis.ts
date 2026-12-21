import { HttpException, HttpStatus } from '@nestjs/common';
import { EntityManager, In } from 'typeorm';
import { Role } from '../role/role.entity';
import { User } from './user.entity';

/**
 * tickets/066: onde ainda é preciso **um** perfil (`users.roleId`, campos
 * antigos dos DTOs, claim `roleId`), vale o principal — menor `name`,
 * desempate por `id`. N:N não tem ordem: sem critério fixo, o "um perfil"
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
 * usuário na `users_roles` e grava `users.roleId` com o perfil principal —
 * as duas no `manager` recebido, para valer a transação de quem chama.
 * Até o card 09, nenhum ponto grava `user.role` direto.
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

  await manager
    .getRepository(User)
    .update(
      { id: userId },
      { perfilLegado: (perfilPrincipal(roles) ?? null) as Role | null },
    );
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
