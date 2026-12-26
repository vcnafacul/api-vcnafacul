import { HttpException } from '@nestjs/common';
import { PartnerPrepCourseService } from './partner-prep-course.service';

/**
 * A troca de função no cursinho (card 02 de `convite-de-colaborador`) — o
 * service monta a situação e só escreve quando as regras deixam.
 */
/**
 * tickets/066: todo mundo com dois perfis — o comum vem primeiro (é o
 * principal) e a flag fica no segundo. Ler só o principal dá errado.
 */
const usuario = (id: string, gerenciarPermissoesCursinho = false) => ({
  id,
  firstName: id,
  lastName: 'Silva',
  roles: [
    { name: 'A-comum', gerenciarPermissoesCursinho: false },
    { name: 'Z-flag', gerenciarPermissoesCursinho },
  ],
});

const montar = (opcoes: {
  quemPedeEhAdmin?: boolean;
  alvoCursinho?: string | null;
  alvoAtivo?: boolean;
  funcaoCursinho?: string | null;
  funcaoDeAdmin?: boolean;
  alvoEhAdmin?: boolean;
}) => {
  const {
    quemPedeEhAdmin = false,
    alvoCursinho = 'c1',
    alvoAtivo = true,
    funcaoCursinho = 'c1',
    funcaoDeAdmin = false,
    alvoEhAdmin = false,
  } = opcoes;
  const repository = {
    findOneByUserId: jest.fn().mockResolvedValue({ id: 'c1' }),
  };
  const userService = {
    findOneBy: jest.fn(async ({ id }: { id: string }) =>
      id === 'gestor'
        ? usuario('gestor', quemPedeEhAdmin)
        : usuario(id, alvoEhAdmin),
    ),
    // 066/07a: a função vem da lista pedida, com o cursinho de cada uma
    perfisPedidos: jest.fn(async (ids: string[]) =>
      ids.map((id) => ({
        id,
        name: 'Professor',
        cursinhoId: funcaoCursinho,
        ehDeAdmin: funcaoDeAdmin,
      })),
    ),
    definirPerfisDoCursinho: jest
      .fn()
      .mockResolvedValue([{ id: 'r1', name: 'Professor' }]),
  };
  const collaboratorRepository = {
    // como o banco: só acha o vínculo com o cursinho pedido
    representanteDoCursinho: jest.fn().mockResolvedValue(null),
    findOneByUserIdAndPrepCourse: jest.fn(
      async (_userId: string, cursinhoId: string) =>
        cursinhoId !== alvoCursinho
          ? null
          : {
              actived: alvoAtivo,
              // tickets/074 06: o log usa o nome do colaborador
              firstName: 'Ana',
              lastName: 'Silva',
              partnerPrepCourse: { id: alvoCursinho },
            },
    ),
  };
  const roleService = {
    findAllBy: jest.fn().mockResolvedValue({
      data: [
        { id: 'r-admin', gerenciarPermissoesCursinho: true },
        { id: 'r-prof', gerenciarPermissoesCursinho: false },
      ],
    }),
  };
  const logPartnerRepository = { create: jest.fn() };
  const service = new PartnerPrepCourseService(
    repository as any,
    userService as any,
    {} as any,
    collaboratorRepository as any,
    {} as any,
    logPartnerRepository as any,
    roleService as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
  );
  return { service, userService, logPartnerRepository };
};

describe('PartnerPrepCourseService.atribuirFuncao', () => {
  it('pedido válido: troca a função e registra no log do cursinho', async () => {
    const { service, userService, logPartnerRepository } = montar({});

    await service.atribuirFuncao('gestor', 'ana', ['r1']);

    expect(userService.definirPerfisDoCursinho).toHaveBeenCalledWith(
      'ana',
      'c1',
      ['r1'],
      expect.any(Function), // confere de novo com a linha travada
    );
    expect(logPartnerRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({
        description: 'Funções de Ana Silva alteradas para "Professor"',
      }),
    );
  });

  it('⚠️ alvo de OUTRO cursinho: 403 e não escreve', async () => {
    const { service, userService } = montar({ alvoCursinho: 'c2' });

    const erro = await service
      .atribuirFuncao('gestor', 'ana', ['r1'])
      .catch((e) => e);

    expect(erro).toBeInstanceOf(HttpException);
    expect(erro.getStatus()).toBe(403);
    expect(erro.message).toContain('não é colaboradora deste cursinho');
    expect(userService.definirPerfisDoCursinho).not.toHaveBeenCalled();
  });

  it('⚠️ função da PLATAFORMA (sem cursinho): recusa mesmo para o admin', async () => {
    // O buraco: o gestor dava a função `admin` da plataforma.
    const { service, userService } = montar({
      quemPedeEhAdmin: true,
      funcaoCursinho: null,
    });

    await expect(
      service.atribuirFuncao('gestor', 'ana', ['r1']),
    ).rejects.toThrow(/têm de ser deste cursinho/);
    expect(userService.definirPerfisDoCursinho).not.toHaveBeenCalled();
  });

  it('066/07a: lista vazia tira as funções do cursinho e registra "sem função"', async () => {
    const { service, userService, logPartnerRepository } = montar({});
    await service.atribuirFuncao('gestor', 'ana', []);
    expect(userService.definirPerfisDoCursinho).toHaveBeenCalledWith(
      'ana',
      'c1',
      [],
      expect.any(Function),
    );
    expect(logPartnerRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({
        description: 'Funções de Ana Silva alteradas para sem função',
      }),
    );
  });

  it.each([
    ['repetida', ['r1', 'r1']],
    ['mais de 5', ['a', 'b', 'c', 'd', 'e', 'f']],
  ])('066/07a: lista %s ❌ 400, sem escrever', async (_, ids) => {
    const { service, userService } = montar({});
    const erro = await service
      .atribuirFuncao('gestor', 'ana', ids)
      .catch((e) => e);
    expect(erro.getStatus()).toBe(400);
    expect(userService.definirPerfisDoCursinho).not.toHaveBeenCalled();
  });

  it('⚠️ quem só gerencia colaboradores não dá função de admin', async () => {
    const { service } = montar({ funcaoDeAdmin: true });

    await expect(
      service.atribuirFuncao('gestor', 'ana', ['r1']),
    ).rejects.toThrow(/Só o administrador/);
  });

  it('o admin do cursinho dá função de admin', async () => {
    const { service, userService } = montar({
      quemPedeEhAdmin: true,
      funcaoDeAdmin: true,
    });

    await service.atribuirFuncao('gestor', 'ana', ['r1']);

    expect(userService.definirPerfisDoCursinho).toHaveBeenCalled();
  });
});

describe('PartnerPrepCourseService.getRolesAtribuiveis', () => {
  it('⚠️ quem não é admin NÃO recebe as funções de admin — filtrado no servidor', async () => {
    const { service } = montar({});

    const roles = await service.getRolesAtribuiveis('gestor');

    expect(roles.map((r) => r.id)).toEqual(['r-prof']);
  });

  it('o admin recebe todas', async () => {
    const { service } = montar({ quemPedeEhAdmin: true });

    const roles = await service.getRolesAtribuiveis('gestor');

    expect(roles.map((r) => r.id)).toEqual(['r-admin', 'r-prof']);
  });

  it('⚠️ alvo com o perfil de admin no SEGUNDO perfil: quem não é admin não troca a função (066/02b)', async () => {
    const { service, userService } = montar({ alvoEhAdmin: true });
    await expect(
      service.atribuirFuncao('gestor', 'alvo', ['r1']),
    ).rejects.toBeInstanceOf(HttpException);
    expect(userService.definirPerfisDoCursinho).not.toHaveBeenCalled();
  });

  it('quem pede com o perfil de admin no SEGUNDO perfil: troca a função de um admin (066/02b)', async () => {
    const { service, userService } = montar({
      quemPedeEhAdmin: true,
      alvoEhAdmin: true,
    });
    await service.atribuirFuncao('gestor', 'alvo', ['r1']);
    expect(userService.definirPerfisDoCursinho).toHaveBeenCalled();
  });
});
