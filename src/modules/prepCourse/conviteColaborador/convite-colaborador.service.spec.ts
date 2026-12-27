import { HttpException } from '@nestjs/common';
import { StatusDoConvite } from './convite-colaborador.entity';
import { hashDoToken } from './convite-colaborador.regras';
import { ConviteColaboradorService } from './convite-colaborador.service';

const CURSINHO = { id: 'c1', geo: { name: 'Cursinho Popular' } };
const FUNCAO = { id: 'r1', name: 'Professor', partnerPrepCourse: { id: 'c1' } };
const EM_7_DIAS = () => new Date(Date.now() + 7 * 864e5);

const montar = (
  opcoes: {
    usuario?: unknown;
    vinculos?: { cursinhoId: string; ativo: boolean }[];
    funcao?: unknown;
    vigente?: unknown;
    convite?: unknown;
    erroAoSalvar?: unknown;
    quemPedeEhAdmin?: boolean;
  } = {},
) => {
  const salvos: any[] = [];
  // 1ª chamada da troca: o SELECT ... FOR UPDATE do pendente
  const dataSourceQuery = jest.fn().mockResolvedValue([{ id: 'cv1' }]);
  const repoTx = {
    update: jest.fn().mockResolvedValue({ affected: 1 }),
    findOne: jest.fn().mockResolvedValue(opcoes.vigente ?? null),
    // a conta, lida ao vincular (tickets/074 01)
    findOneByOrFail: jest.fn().mockResolvedValue({
      firstName: 'Bia',
      lastName: 'Lima',
      phone: '11900000000',
    }),
    create: jest.fn((x) => x),
    save: jest.fn(async (x) => {
      if (opcoes.erroAoSalvar) throw opcoes.erroAoSalvar;
      const salvo = { ...x, id: 'cv1', createdAt: new Date() };
      salvos.push(salvo);
      return salvo;
    }),
  };
  const repo = {
    findOne: jest.fn().mockResolvedValue(opcoes.convite ?? null),
    find: jest.fn().mockResolvedValue([]),
    update: jest.fn(),
  };
  const dataSource = {
    getRepository: () => repo,
    query: jest.fn(),
    transaction: jest.fn(async (fn) =>
      fn({ getRepository: () => repoTx, query: dataSourceQuery }),
    ),
  };
  const userService = {
    findOneBy: jest.fn(async (where: { id?: string; email?: string }) =>
      where.id
        ? {
            id: where.id,
            firstName: 'Carla',
            lastName: 'Admin',
            roles: [
              // tickets/066: a flag no SEGUNDO perfil (o principal é o comum)
              { name: 'A-comum', gerenciarPermissoesCursinho: false },
              {
                name: 'Z-flag',
                gerenciarPermissoesCursinho: !!opcoes.quemPedeEhAdmin,
              },
            ],
          }
        : (opcoes.usuario ?? null),
    ),
  };
  const emailService = { sendConviteColaborador: jest.fn() };
  const vinculosDoUsuario = jest.fn().mockResolvedValue(opcoes.vinculos ?? []);
  const service = new ConviteColaboradorService(
    dataSource as any,
    { findOneByUserId: jest.fn().mockResolvedValue(CURSINHO) } as any,
    userService as any,
    {
      vinculosDoUsuario,
      nomesNoCursinho: jest.fn(
        // diferente do nome da conta (tickets/074 06)
        async (ids: string[]) => new Map(ids.map((id) => [id, 'Nina Lima'])),
      ),
    } as any,
    {
      findOneByIdWithPartner: jest
        .fn()
        .mockResolvedValue(
          opcoes.funcao === undefined ? FUNCAO : opcoes.funcao,
        ),
    } as any,
    emailService as any,
    { create: jest.fn() } as any,
    { lerCadastro: jest.fn() } as any,
    { del: jest.fn() } as any,
  );
  return {
    service,
    repoTx,
    repo,
    emailService,
    salvos,
    dataSource,
    dataSourceQuery,
    vinculosDoUsuario,
    userService,
  };
};

const erroDe = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e) => e as HttpException,
  );

describe('ConviteColaboradorService.criar', () => {
  it('cria pendente por 7 dias, com o email normalizado, e manda o email', async () => {
    const { service, salvos, emailService } = montar();

    const saida = await service.criar('gestor', '  Ana@X.com ', ['r1']);

    expect(salvos[0]).toMatchObject({
      email: 'ana@x.com',
      partnerPrepCourseId: 'c1',
      roles: [expect.objectContaining({ id: 'r1' })],
      convidadoPorId: 'gestor',
      status: StatusDoConvite.pendente,
    });
    expect(saida.situacao).toBe('pendente');
    expect(saida.convidadoPor).toBe('Nina Lima');
    expect(emailService.sendConviteColaborador).toHaveBeenCalledWith(
      expect.objectContaining({
        email: 'ana@x.com',
        temConta: false,
        funcao: 'Professor',
        nomeGestor: 'Nina Lima',
      }),
    );
  });

  it('⚠️ grava o HASH do token — e o token do email é o que gera esse hash', async () => {
    const { service, salvos, emailService } = montar();

    await service.criar('gestor', 'ana@x.com', ['r1']);

    const { token } = emailService.sendConviteColaborador.mock.calls[0][0];
    expect(salvos[0].tokenHash).toBe(hashDoToken(token));
    expect(salvos[0].tokenHash).not.toBe(token);
  });

  it('quem já tem conta recebe o texto de aceitar', async () => {
    const { service, emailService } = montar({
      usuario: { id: 'u-ana', nickname: 'Aninha', firstName: 'Ana' },
    });

    await service.criar('gestor', 'ana@x.com', ['r1']);

    expect(emailService.sendConviteColaborador).toHaveBeenCalledWith(
      expect.objectContaining({ temConta: true, nome: 'Aninha' }),
    );
  });

  it('⚠️ já há convite válido: 409 com a data, e não envia', async () => {
    const { service, emailService } = montar({
      vigente: { expiraEm: new Date('2026-10-01T15:00:00Z') },
    });

    const erro = await erroDe(service.criar('gestor', 'ana@x.com', ['r1']));

    expect(erro?.getStatus()).toBe(409);
    expect(erro?.message).toBe(
      'Já existe um convite pendente para este email, válido até 01/10.',
    );
    expect(emailService.sendConviteColaborador).not.toHaveBeenCalled();
  });

  it('⚠️ o vencido é marcado expirado ANTES de procurar o vigente — libera a chave', async () => {
    const { service, repoTx } = montar();

    await service.criar('gestor', 'ana@x.com', ['r1']);

    expect(repoTx.update).toHaveBeenCalledWith(
      expect.objectContaining({
        email: 'ana@x.com',
        status: StatusDoConvite.pendente,
      }),
      { status: StatusDoConvite.expirado },
    );
    expect(repoTx.update.mock.invocationCallOrder[0]).toBeLessThan(
      repoTx.findOne.mock.invocationCallOrder[0],
    );
  });

  it('⚠️ a corrida que passa pela checagem: o índice único vira o mesmo 409', async () => {
    const { service } = montar({ erroAoSalvar: { code: 'ER_DUP_ENTRY' } });

    const erro = await erroDe(service.criar('gestor', 'ana@x.com', ['r1']));

    expect(erro?.getStatus()).toBe(409);
  });

  it('⚠️ DEADLOCK no duplo clique: repete a transação e devolve o 409 de sempre', async () => {
    // 1ª transação morre em deadlock; na 2ª o convite do vencedor já existe.
    const { service, dataSource, repoTx } = montar({
      vigente: { expiraEm: new Date('2026-10-01T15:00:00Z') },
    });
    const original = dataSource.transaction.getMockImplementation()!;
    dataSource.transaction
      .mockRejectedValueOnce({ code: 'ER_LOCK_DEADLOCK' })
      .mockImplementation(original);

    const erro = await erroDe(service.criar('gestor', 'ana@x.com', ['r1']));

    expect(erro?.getStatus()).toBe(409);
    expect(dataSource.transaction).toHaveBeenCalledTimes(2);
    expect(repoTx.save).not.toHaveBeenCalled();
  });

  it('deadlock e depois a vaga está livre: cria no 2º tentativa', async () => {
    const { service, dataSource, salvos } = montar();
    const original = dataSource.transaction.getMockImplementation()!;
    dataSource.transaction
      .mockRejectedValueOnce({ code: 'ER_LOCK_DEADLOCK' })
      .mockImplementation(original);

    await service.criar('gestor', 'ana@x.com', ['r1']);

    expect(dataSource.transaction).toHaveBeenCalledTimes(2);
    expect(salvos).toHaveLength(1);
  });

  it('erro que não é deadlock não é repetido', async () => {
    const { service, dataSource } = montar();
    dataSource.transaction.mockRejectedValueOnce(new Error('caiu o banco'));

    await expect(service.criar('gestor', 'ana@x.com', ['r1'])).rejects.toThrow(
      'caiu o banco',
    );
    expect(dataSource.transaction).toHaveBeenCalledTimes(1);
  });

  it('já é colaboradora DESTE cursinho: 409', async () => {
    const { service } = montar({
      usuario: { id: 'u-ana' },
      vinculos: [{ cursinhoId: 'c1', ativo: true }],
    });

    const erro = await erroDe(service.criar('gestor', 'ana@x.com', ['r1']));

    expect(erro?.message).toBe('Esta pessoa já é colaboradora deste cursinho.');
  });

  it('⚠️ ATIVA em outro cursinho: 409, mesmo que inativa neste', async () => {
    const { service } = montar({
      usuario: { id: 'u-ana' },
      vinculos: [
        { cursinhoId: 'c1', ativo: false },
        { cursinhoId: 'c2', ativo: true },
      ],
    });

    const erro = await erroDe(service.criar('gestor', 'ana@x.com', ['r1']));

    expect(erro?.message).toBe(
      'Esta pessoa já é colaboradora ativa de outro cursinho e não pode ser convidada no momento.',
    );
  });

  it('⚠️ inativa em outro cursinho: convida (077/02)', async () => {
    const { service, emailService } = montar({
      usuario: { id: 'u-ana', firstName: 'Ana' },
      vinculos: [{ cursinhoId: 'c2', ativo: false }],
    });

    await service.criar('gestor', 'ana@x.com', ['r1']);

    expect(emailService.sendConviteColaborador).toHaveBeenCalledTimes(1);
  });

  it('⚠️ inativa NESTE cursinho: 409 mandando reativar (077/02)', async () => {
    const { service, emailService } = montar({
      usuario: { id: 'u-ana' },
      vinculos: [{ cursinhoId: 'c1', ativo: false }],
    });

    const erro = await erroDe(service.criar('gestor', 'ana@x.com', ['r1']));

    expect(erro?.getStatus()).toBe(409);
    expect(erro?.message).toContain('Reative-a na lista de colaboradores');
    expect(emailService.sendConviteColaborador).not.toHaveBeenCalled();
  });

  it('⚠️ função de outro cursinho ou da plataforma: 400', async () => {
    for (const funcao of [
      { ...FUNCAO, partnerPrepCourse: { id: 'c2' } },
      { ...FUNCAO, partnerPrepCourse: null },
      null,
    ]) {
      const { service } = montar({ funcao });

      const erro = await erroDe(service.criar('gestor', 'ana@x.com', ['r1']));

      expect(erro?.getStatus()).toBe(400);
    }
  });
});

describe('ConviteColaboradorService — pendente', () => {
  const pendente = () => ({
    id: 'cv1',
    email: 'ana@x.com',
    partnerPrepCourseId: 'c1',
    status: StatusDoConvite.pendente,
    tokenHash: 'hash-antigo',
    expiraEm: EM_7_DIAS(),
    roles: [FUNCAO],
    convidadoPorId: 'gestor',
  });

  it('⚠️ reenviar gera token NOVO — o hash antigo sai, o link anterior morre', async () => {
    const { service, repo, emailService } = montar({ convite: pendente() });

    await service.reenviar('gestor', 'cv1');

    const [, atualizacao] = repo.update.mock.calls[0];
    const { token } = emailService.sendConviteColaborador.mock.calls[0][0];
    expect(atualizacao.tokenHash).not.toBe('hash-antigo');
    expect(atualizacao.tokenHash).toBe(hashDoToken(token));
  });

  it('cancelar marca cancelado', async () => {
    const { service, repo } = montar({ convite: pendente() });

    await service.cancelar('gestor', 'cv1');

    expect(repo.update).toHaveBeenCalledWith(
      { id: 'cv1' },
      { status: StatusDoConvite.cancelado },
    );
  });

  it('trocar a função exige função do cursinho', async () => {
    const { service } = montar({
      convite: pendente(),
      funcao: { ...FUNCAO, partnerPrepCourse: { id: 'c2' } },
    });

    const erro = await erroDe(service.trocarFuncao('gestor', 'cv1', ['r2']));

    expect(erro?.getStatus()).toBe(400);
  });

  it('⚠️ convite vencido não se reenvia, cancela nem troca: 400', async () => {
    const { service } = montar({
      convite: { ...pendente(), expiraEm: new Date(Date.now() - 1000) },
    });

    for (const acao of [
      service.reenviar('gestor', 'cv1'),
      service.cancelar('gestor', 'cv1'),
      service.trocarFuncao('gestor', 'cv1', ['r1']),
    ]) {
      expect((await erroDe(acao))?.getStatus()).toBe(400);
    }
  });

  it('066/07b: trocar grava a lista, travando o convite ainda pendente', async () => {
    const { service, dataSourceQuery } = montar({
      convite: pendente(),
    });
    const saida = await service.trocarFuncao('gestor', 'cv1', ['r1']);
    expect(dataSourceQuery.mock.calls[0][0]).toMatch(/FOR UPDATE/);
    expect(dataSourceQuery.mock.calls[0][1]).toEqual([
      'cv1',
      StatusDoConvite.pendente,
    ]);
    expect(dataSourceQuery.mock.calls[1][0]).toMatch(/^DELETE/);
    expect(dataSourceQuery.mock.calls[2][1]).toEqual(['cv1', 'r1']);
    expect(saida.funcoes).toEqual([{ id: 'r1', nome: 'Professor' }]);
  });

  it('⚠️ 066/07b: convite aceito/cancelado no meio da troca → 400, lista intacta', async () => {
    const { service, dataSourceQuery } = montar({
      convite: pendente(),
    });
    dataSourceQuery.mockResolvedValueOnce([]); // não está mais pendente
    const erro = await erroDe(service.trocarFuncao('gestor', 'cv1', ['r1']));
    expect(erro?.getStatus()).toBe(400);
    expect(dataSourceQuery).toHaveBeenCalledTimes(1); // só a trava; lista intacta
  });

  it('convite de outro cursinho: 404', async () => {
    const { service } = montar({ convite: null });

    expect((await erroDe(service.cancelar('gestor', 'cv9')))?.getStatus()).toBe(
      404,
    );
  });
});

describe('ConviteColaboradorService — quem só gerencia colaboradores (correção)', () => {
  const FUNCAO_ADMIN = {
    ...FUNCAO,
    id: 'r-adm',
    gerenciarPermissoesCursinho: true,
  };

  it('convida com função comum', async () => {
    const { service, salvos } = montar();

    await service.criar('gestor', 'ana@x.com', ['r1']);

    expect(salvos).toHaveLength(1);
  });

  it('⚠️ NÃO convida com função de admin — seria escalada pelo convite', async () => {
    const { service, salvos, emailService } = montar({ funcao: FUNCAO_ADMIN });

    const erro = await erroDe(service.criar('gestor', 'eu.2@x.com', ['r-adm']));

    expect(erro?.getStatus()).toBe(403);
    expect(salvos).toHaveLength(0);
    expect(emailService.sendConviteColaborador).not.toHaveBeenCalled();
  });

  it('⚠️ não mexe num convite que já é de admin', async () => {
    const { service, repo } = montar({
      convite: {
        id: 'cv1',
        email: 'x@x.com',
        partnerPrepCourseId: 'c1',
        status: StatusDoConvite.pendente,
        expiraEm: EM_7_DIAS(),
        roles: [FUNCAO_ADMIN],
        convidadoPorId: 'gestor',
      },
    });

    for (const acao of [
      service.cancelar('gestor', 'cv1'),
      service.reenviar('gestor', 'cv1'),
      service.trocarFuncao('gestor', 'cv1', ['r1']),
    ]) {
      expect((await erroDe(acao))?.getStatus()).toBe(403);
    }
    expect(repo.update).not.toHaveBeenCalled();
  });

  it('⚠️ 066/07b: convite com UMA função de admin que NÃO é a principal — cancelar, reenviar e trocar: 403', async () => {
    const ADMIN_Z = { ...FUNCAO_ADMIN, name: 'Z-Coordenação' };
    const { service, repo, repoTx } = montar({
      convite: {
        id: 'cv1',
        email: 'x@x.com',
        partnerPrepCourseId: 'c1',
        status: StatusDoConvite.pendente,
        expiraEm: EM_7_DIAS(),
        roles: [FUNCAO, ADMIN_Z],
        convidadoPorId: 'gestor',
      },
    });
    for (const acao of [
      service.cancelar('gestor', 'cv1'),
      service.reenviar('gestor', 'cv1'),
      service.trocarFuncao('gestor', 'cv1', ['r1']),
    ]) {
      expect((await erroDe(acao))?.getStatus()).toBe(403);
    }
    expect(repo.update).not.toHaveBeenCalled();
    expect(repoTx.update).not.toHaveBeenCalled();
  });

  it('⚠️ 066/07b: trocar para uma lista com função de admin no meio: 403, sem gravar', async () => {
    const { service, repoTx } = montar({
      convite: {
        id: 'cv1',
        email: 'x@x.com',
        partnerPrepCourseId: 'c1',
        status: StatusDoConvite.pendente,
        expiraEm: EM_7_DIAS(),
        roles: [FUNCAO],
        convidadoPorId: 'gestor',
      },
    });
    (service as any).roleService.findOneByIdWithPartner = jest.fn(
      async (id: string) =>
        id === 'r-adm' ? { ...FUNCAO_ADMIN, name: 'Z-Coordenação' } : FUNCAO,
    );
    const erro = await erroDe(
      service.trocarFuncao('gestor', 'cv1', ['r1', 'r-adm']),
    );
    expect(erro?.getStatus()).toBe(403);
    expect(repoTx.update).not.toHaveBeenCalled();
  });

  it.each([
    ['repetida', ['r1', 'r1']],
    ['com 6 diferentes', ['a', 'b', 'c', 'd', 'e', 'f']],
  ])(
    '066/07b: lista %s ❌ 400 no criar e no trocar, sem gravar',
    async (_, ids) => {
      const { service, salvos, repoTx } = montar({
        convite: {
          id: 'cv1',
          email: 'x@x.com',
          partnerPrepCourseId: 'c1',
          status: StatusDoConvite.pendente,
          expiraEm: EM_7_DIAS(),
          roles: [FUNCAO],
          convidadoPorId: 'gestor',
        },
      });
      expect(
        (await erroDe(service.criar('gestor', 'y@x.com', ids)))?.getStatus(),
      ).toBe(400);
      expect(
        (await erroDe(service.trocarFuncao('gestor', 'cv1', ids)))?.getStatus(),
      ).toBe(400);
      expect(salvos).toHaveLength(0);
      expect(repoTx.update).not.toHaveBeenCalled();
    },
  );

  it('o admin do cursinho convida com função de admin', async () => {
    const { service, salvos } = montar({
      funcao: FUNCAO_ADMIN,
      quemPedeEhAdmin: true,
    });

    await service.criar('gestor', 'nova.admin@x.com', ['r-adm']);

    expect(salvos).toHaveLength(1);
  });
});

describe('ConviteColaboradorService.aceitar', () => {
  it('⚠️ 077/02: virou inativa neste cursinho depois da 1ª conferência: 409 na trava, nada salvo', async () => {
    const m = montar({
      convite: {
        id: 'cv1',
        email: 'ana@x.com',
        status: StatusDoConvite.pendente,
        expiraEm: EM_7_DIAS(),
        partnerPrepCourseId: 'c1',
        roles: [FUNCAO],
      },
    });
    m.userService.findOneBy.mockResolvedValue({
      id: 'u-ana',
      email: 'ana@x.com',
    } as any);
    m.vinculosDoUsuario
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ cursinhoId: 'c1', ativo: false }]);

    const erro = await erroDe(
      m.service.aceitar('u-ana', 'token', {
        firstName: 'Ana',
        lastName: 'Lima',
        phone: '11900000000',
      } as any),
    );

    expect(erro?.getStatus()).toBe(409);
    expect(erro?.message).toContain('está inativo');
    expect(m.dataSourceQuery).toHaveBeenCalledWith(
      expect.stringContaining('FOR UPDATE'),
      ['u-ana'],
    );
    // a 2ª leitura é na transação
    expect(m.vinculosDoUsuario.mock.calls[1][1]).toBeDefined();
    expect(m.repoTx.update).not.toHaveBeenCalled();
    expect(m.repoTx.save).not.toHaveBeenCalled();
  });
});
