import {
  chavesDoToken,
  permissoesEfetivas,
  tem,
  temPermissaoAlemDeAluno,
} from './permissoes-efetivas';
import { Permissions } from './permissions/permissions';
import { Role } from './role.entity';

/** O `mapperRole` de antes do 066, para comparar com o `chavesDoToken`. */
function mapperRoleAntigo(role: Role) {
  const roles: string[] = [];
  if (role.name == 'aluno') return ['aluno'];
  const notBoolean = ['id', 'createdAt', 'updatedAt', 'name'];
  Object.keys(role).forEach((key) => {
    if (!notBoolean.includes(key) && role[key]) roles.push(key);
  });
  return roles;
}

const perfil = (campos: Partial<Role>) =>
  Object.assign(new Role(), {
    id: `r-${Math.random()}`,
    createdAt: new Date(),
    updatedAt: new Date(),
    deletedAt: null,
    name: 'Perfil',
    base: false,
    isRecommended: false,
    gerenciarEstudantes: false,
    gerenciarTurmas: false,
    ...campos,
  });

describe('permissões efetivas (066/02a)', () => {
  describe('tem', () => {
    it('⚠️ recebe o enum (snake_case da coluna), como o 02b vai chamar', () => {
      expect(Permissions.gerenciarEstudantes).toBe('gerenciar_estudantes');
      expect(
        tem(
          [perfil({ gerenciarEstudantes: true })],
          Permissions.gerenciarEstudantes,
        ),
      ).toBe(true);
    });

    it('⚠️ o que não é permissão nunca vale (base, isRecommended, texto solto)', () => {
      const r = [perfil({ base: true, isRecommended: true })];
      for (const chave of [
        'base',
        'isRecommended',
        'gerenciarEstudantes',
        'x',
      ]) {
        expect(tem(r, chave as unknown as Permissions)).toBe(false);
      }
    });

    it('sem perfil → não tem', () => {
      expect(tem([], Permissions.gerenciarEstudantes)).toBe(false);
      expect(tem(undefined, Permissions.gerenciarEstudantes)).toBe(false);
    });

    it('um perfil com a flag → tem; sem a flag → não tem', () => {
      expect(
        tem(
          [perfil({ gerenciarEstudantes: true })],
          Permissions.gerenciarEstudantes,
        ),
      ).toBe(true);
      expect(tem([perfil({})], Permissions.gerenciarEstudantes)).toBe(false);
    });

    it('⚠️ dois perfis, só o segundo com a flag → tem', () => {
      const roles = [
        perfil({ name: 'A' }),
        perfil({ name: 'B', gerenciarEstudantes: true }),
      ];
      expect(tem(roles, Permissions.gerenciarEstudantes)).toBe(true);
      expect(tem(roles, Permissions.gerenciarTurmas)).toBe(false);
    });
  });

  it('permissoesEfetivas é a união das flags', () => {
    expect(
      permissoesEfetivas([
        perfil({ gerenciarEstudantes: true }),
        perfil({ gerenciarTurmas: true }),
      ]),
    ).toEqual({ gerenciarEstudantes: true, gerenciarTurmas: true });
    expect(permissoesEfetivas([])).toEqual({});
  });

  describe('chavesDoToken', () => {
    it('⚠️ com um perfil é idêntico ao mapperRole antigo (inclusive base e isRecommended)', () => {
      for (const r of [
        perfil({ gerenciarEstudantes: true }),
        perfil({ base: true, isRecommended: true, gerenciarTurmas: true }),
        perfil({}),
      ]) {
        expect(chavesDoToken([r])).toEqual(mapperRoleAntigo(r));
      }
    });

    it('05b: o nome `aluno` não tem mais caso especial', () => {
      const aluno = perfil({ name: 'aluno', isRecommended: true });
      // até o 05a o nome escondia as chaves verdadeiras (dava `[]`)
      expect(chavesDoToken([aluno])).toEqual(['isRecommended']);
    });

    it('dois perfis → união sem repetir', () => {
      expect(
        chavesDoToken([
          perfil({ gerenciarEstudantes: true, base: true }),
          perfil({ gerenciarEstudantes: true, gerenciarTurmas: true }),
        ]),
      ).toEqual(['base', 'gerenciarEstudantes', 'gerenciarTurmas']);
    });

    it('sem perfil → lista vazia', () => {
      expect(chavesDoToken([])).toEqual([]);
      expect(chavesDoToken(null)).toEqual([]);
    });
  });

  describe('temPermissaoAlemDeAluno (05a, A3)', () => {
    it('sem perfil, aluno, estudante e perfil sem flag → não', () => {
      expect(temPermissaoAlemDeAluno([])).toBe(false);
      expect(temPermissaoAlemDeAluno(null)).toBe(false);
      expect(temPermissaoAlemDeAluno([perfil({ name: 'aluno' })])).toBe(false);
      expect(
        temPermissaoAlemDeAluno([
          perfil({ name: 'estudante', visualizarMinhasInscricoes: true }),
        ]),
      ).toBe(false);
      // base/isRecommended não são permissão
      expect(
        temPermissaoAlemDeAluno([perfil({ base: true, isRecommended: true })]),
      ).toBe(false);
    });

    it('qualquer permissão de gestão, em qualquer perfil → sim', () => {
      expect(
        temPermissaoAlemDeAluno([
          perfil({ name: 'estudante', visualizarMinhasInscricoes: true }),
          perfil({ name: 'Z-Professor', gerenciarTurmas: true }),
        ]),
      ).toBe(true);
      expect(temPermissaoAlemDeAluno([perfil({ supportAgent: true })])).toBe(
        true,
      );
    });
  });
});
