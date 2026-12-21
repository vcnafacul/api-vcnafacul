import { UserRepository } from 'src/modules/user/user.repository';
import { User } from 'src/modules/user/user.entity';
import { DataSource } from 'typeorm';

/**
 * tickets/066 01b: na fase 1, `users.roleId` e a `users_roles` andam juntos —
 * a tabela tem exatamente o perfil da coluna (ou nada, se a coluna é nula).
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
 * Para os testes que trocam o perfil com `user.perfilLegado = X` e salvam: o `update`
 * do repositório não grava mais perfil (066/01b), então o perfil vai pela
 * gravação dupla, como no código de produção.
 */
export async function atualizarComPerfil(
  userRepository: UserRepository,
  user: User,
) {
  await userRepository.update(user);
  if (user.perfilLegado)
    await userRepository.definirPerfis(user.id, [user.perfilLegado.id]);
}
