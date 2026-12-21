import { AtorService } from './ator.service';
import { HEADER_ATOR, headerDoAtor, semAtor } from './ator';

function make(role: Record<string, boolean> | null, cursinhoId: string | null) {
  const userService = {
    findOneBy: jest
      .fn()
      .mockResolvedValue(role ? { id: 'u1', roles: [role] } : null),
  };
  const cursinhoResolver = {
    resolveCursinhoIdOuNull: jest.fn().mockResolvedValue(cursinhoId),
  };
  return new AtorService(userService as any, cursinhoResolver as any);
}

describe('AtorService (tickets/023, card 02)', () => {
  it('⚠️ admin que não é colaborador: cursinhoId null, sem 403', async () => {
    await expect(
      make({ criarQuestao: true }, null).resolver('u1'),
    ).resolves.toEqual({
      userId: 'u1',
      cursinhoId: null,
      admin: true,
      editorCursinho: false,
      validadorProjeto: false,
      validadorCursinho: false,
    });
  });

  it('admin que também é colaborador: cursinho e admin', async () => {
    const ator = await make({ validarQuestao: true }, 'c1').resolver('u1');
    expect(ator).toMatchObject({ cursinhoId: 'c1', admin: true });
  });

  it('editor do cursinho: não é admin', async () => {
    const ator = await make({ editarQuestoesCursinho: true }, 'c1').resolver(
      'u1',
    );
    expect(ator).toMatchObject({
      cursinhoId: 'c1',
      admin: false,
      editorCursinho: true,
    });
  });

  it('só ver o banco não faz de ninguém admin nem editor', async () => {
    const ator = await make(
      { visualizarQuestao: true, visualizarQuestoesCursinho: true },
      'c1',
    ).resolver('u1');
    expect(ator).toMatchObject({ admin: false, editorCursinho: false });
  });

  it('usuário sem papel: tudo falso', async () => {
    const ator = await make(null, null).resolver('u1');
    expect(ator).toMatchObject({ admin: false, editorCursinho: false });
  });
});

describe('header e corpo', () => {
  it('o ator vai em JSON no header x-ator', () => {
    const ator = {
      userId: 'u',
      cursinhoId: null,
      admin: true,
      editorCursinho: false,
    };
    expect(HEADER_ATOR).toBe('x-ator');
    expect(JSON.parse(headerDoAtor(ator)['x-ator'])).toEqual(ator);
  });

  it('semAtor tira o ator forjado e mantém o resto', () => {
    expect(semAtor({ a: 1, ator: { admin: true } })).toEqual({ a: 1 });
    expect(semAtor(null)).toBeNull();
    expect(semAtor([1])).toEqual([1]);
  });
});

describe('AtorService — validadores (024 · 02)', () => {
  it('⚠️ validadorProjeto é só validarQuestao; criarQuestao é admin mas não valida', async () => {
    const soCria = await make({ criarQuestao: true }, null).resolver('u1');
    expect(soCria).toMatchObject({ admin: true, validadorProjeto: false });
    const valida = await make({ validarQuestao: true }, null).resolver('u1');
    expect(valida).toMatchObject({ validadorProjeto: true });
  });

  it('validadorCursinho vem de validarQuestoesCursinho', async () => {
    const ator = await make({ validarQuestoesCursinho: true }, 'c1').resolver(
      'u1',
    );
    expect(ator).toMatchObject({
      cursinhoId: 'c1',
      validadorCursinho: true,
      admin: false,
      editorCursinho: false,
    });
  });
});

describe('AtorService com vários perfis (066/02b)', () => {
  it('⚠️ dois perfis, só o segundo valida: vale', async () => {
    const userService = {
      findOneBy: jest.fn().mockResolvedValue({
        id: 'u1',
        roles: [{ criarQuestao: false }, { validarQuestao: true }],
      }),
    };
    const resolver = {
      resolveCursinhoIdOuNull: jest.fn().mockResolvedValue(null),
    };
    const ator = await new AtorService(
      userService as any,
      resolver as any,
    ).resolver('u1');
    expect(ator).toMatchObject({ admin: true, validadorProjeto: true });
  });
});
