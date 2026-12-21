import { execSync } from 'child_process';

/**
 * tickets/066 02b: `perfilLegado` é a coluna antiga (`users.roleId`). Só a
 * entidade e a gravação dupla podem tocá-la — qualquer outra leitura decide
 * com um perfil só e ignora o segundo. Quem precisa de permissão usa
 * `permissoes-efetivas`; quem precisa de "um perfil", `perfilPrincipal`.
 */
describe('perfilLegado só na entidade e na gravação dupla (066/02b)', () => {
  it('não aparece em outro arquivo de src', () => {
    const achados = execSync('git grep -l "perfilLegado" -- src', {
      encoding: 'utf8',
    })
      .split('\n')
      .filter(Boolean)
      .filter((f) => !f.endsWith('.spec.ts'));
    expect(achados.sort()).toEqual(
      [
        'src/modules/role/role.entity.ts',
        'src/modules/user/perfis.ts',
        'src/modules/user/user.entity.ts',
        'src/modules/user/user.repository.ts',
      ].sort(),
    );
  });
});
