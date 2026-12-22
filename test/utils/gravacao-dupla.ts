import { UserRepository } from 'src/modules/user/user.repository';
import { User } from 'src/modules/user/user.entity';
import { DataSource } from 'typeorm';

/**
 * tickets/066: os perfis do usuário na `users_roles` e a coluna antiga
 * `users.roleId`, que ninguém lê mas o 09c1 ainda grava (o principal) para um
 * rollback para a 1.19.0 — sai no 09c2.
 */
export async function perfisDoUsuario(dataSource: DataSource, userId: string) {
  const [u] = await dataSource.query('SELECT roleId FROM users WHERE id = ?', [
    userId,
  ]);
  const linhas = await dataSource.query(
    'SELECT role_id AS roleId FROM users_roles WHERE user_id = ?',
    [userId],
  );
  return {
    coluna: (u?.roleId as string | null) ?? null,
    tabela: linhas.map((l: { roleId: string }) => l.roleId) as string[],
  };
}

/** O usuário tem exatamente `roleId` (ou nenhum perfil), na lista e na coluna. */
export async function esperarGravacaoDupla(
  dataSource: DataSource,
  userId: string,
  roleId: string | null,
) {
  expect(await perfisDoUsuario(dataSource, userId)).toEqual({
    coluna: roleId,
    tabela: roleId ? [roleId] : [],
  });
}

/**
 * Atualiza o usuário e, com `perfil`, deixa-o só com ele — o `update` do
 * repositório não grava perfil (066/01b): perfil vai pelo `definirPerfis`,
 * como no código de produção.
 */
export async function atualizarComPerfil(
  userRepository: UserRepository,
  user: User,
  perfil?: { id: string } | null,
) {
  await userRepository.update(user);
  if (perfil) await userRepository.definirPerfis(user.id, [perfil.id]);
}
