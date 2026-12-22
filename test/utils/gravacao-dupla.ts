import { UserRepository } from 'src/modules/user/user.repository';
import { User } from 'src/modules/user/user.entity';
import { DataSource } from 'typeorm';

/** tickets/066: os perfis do usuário na `users_roles` (a coluna saiu no 09c2). */
export async function perfisDoUsuario(dataSource: DataSource, userId: string) {
  const linhas = await dataSource.query(
    'SELECT role_id AS roleId FROM users_roles WHERE user_id = ?',
    [userId],
  );
  return {
    tabela: linhas.map((l: { roleId: string }) => l.roleId) as string[],
  };
}

/** O usuário tem exatamente `roleId` (ou nenhum perfil, com `null`). */
export async function esperarGravacaoDupla(
  dataSource: DataSource,
  userId: string,
  roleId: string | null,
) {
  expect(await perfisDoUsuario(dataSource, userId)).toEqual({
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
