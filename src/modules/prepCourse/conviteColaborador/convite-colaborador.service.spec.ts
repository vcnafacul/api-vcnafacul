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
    colaborador?: unknown;
    funcao?: unknown;
    vigente?: unknown;
    convite?: unknown;
    erroAoSalvar?: unknown;
    quemPedeEhAdmin?: boolean;
  } = {},
) => {
  const salvos: any[] = [];
  const dataSourceQuery = jest.fn();
  const repoTx = {
    update: jest.fn().mockResolvedValue({ affected: 1 }),
    findOne: jest.fn().mockResolvedValue(opcoes.vigente ?? null),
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
  const service = new ConviteColaboradorService(
    dataSource as any,
    { findOneByUserId: jest.fn().mockResolvedValue(CURSINHO) } as any,
    userService as any,
    {
      findOneByUserId: jest.fn().mockResolvedValue(opcoes.colaborador ?? null),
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
  );
  return {
    service,
    repoTx,
    repo,
    emailService,
    salvos,
    dataSource,
    dataSourceQuery,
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
      roleId: 'r1',
      convidadoPorId: 'gestor',
      status: StatusDoConvite.pendente,
    });
    expect(saida.situacao).toBe('pendente');
    expect(emailService.sendConviteColaborador).toHaveBeenCalledWith(
      expect.objectContaining({
        email: 'ana@x.com',
        temConta: false,
        funcao: 'Professor',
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
      usuario: { id: 'u-ana', firstName: 'Ana' },
    });

    await service.criar('gestor', 'ana@x.com', ['r1']);

    expect(emailService.sendConviteColaborador).toHaveBeenCalledWith(
      expect.objectContaining({ temConta: true, nome: 'Ana' }),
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
      colaborador: { partnerPrepCourse: { id: 'c1' } },
    });

    const erro = await erroDe(service.criar('gestor', 'ana@x.com', ['r1']));

    expect(erro?.message).toBe('Esta pessoa já é colaboradora deste cursinho.');
  });

  it('⚠️ vinculada a OUTRO cursinho: 409 — "outro cursinho = Não"', async () => {
    const { service } = montar({
      usuario: { id: 'u-ana' },
      colaborador: { partnerPrepCourse: { id: 'c2' }, actived: false },
    });

    const erro = await erroDe(service.criar('gestor', 'ana@x.com', ['r1']));

    expect(erro?.message).toBe(
      'Esta pessoa já está vinculada a outro cursinho e não pode ser convidada no momento.',
    );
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
    roleId: 'r1',
    role: FUNCAO,
    roles: [FUNCAO],
    convidadoPor: { firstName: 'Carla', lastName: 'Admin' },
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

  it('066/07b: trocar grava só a principal e a lista, condicionado a pendente', async () => {
    const { service, repoTx, dataSourceQuery } = montar({
      convite: pendente(),
    });
    const saida = await service.trocarFuncao('gestor', 'cv1', ['r1']);
    expect(repoTx.update).toHaveBeenCalledWith(
      { id: 'cv1', status: StatusDoConvite.pendente },
      { roleId: 'r1' },
    );
    expect(dataSourceQuery.mock.calls[0][0]).toMatch(/^DELETE/);
    expect(dataSourceQuery.mock.calls[1][1]).toEqual(['cv1', 'r1']);
    expect(saida.funcoes).toEqual([{ id: 'r1', nome: 'Professor' }]);
  });

  it('⚠️ 066/07b: convite aceito/cancelado no meio da troca → 400, lista intacta', async () => {
    const { service, repoTx, dataSourceQuery } = montar({
      convite: pendente(),
    });
    repoTx.update.mockResolvedValueOnce({ affected: 0 });
    const erro = await erroDe(service.trocarFuncao('gestor', 'cv1', ['r1']));
    expect(erro?.getStatus()).toBe(400);
    expect(dataSourceQuery).not.toHaveBeenCalled();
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
        roleId: 'r-adm',
        role: FUNCAO_ADMIN,
        roles: [FUNCAO_ADMIN],
        convidadoPor: { firstName: 'A', lastName: 'B' },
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
        roleId: 'r1',
        role: FUNCAO, // a principal é a comum
        roles: [FUNCAO, ADMIN_Z],
        convidadoPor: { firstName: 'A', lastName: 'B' },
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
        role: FUNCAO,
        roles: [FUNCAO],
        convidadoPor: { firstName: 'A', lastName: 'B' },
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

  it('⚠️ 066/07b: convite gravado pela api antiga (sem lista) cai na `role` — a de admin continua barrando', async () => {
    const { service } = montar({
      convite: {
        id: 'cv1',
        email: 'x@x.com',
        partnerPrepCourseId: 'c1',
        status: StatusDoConvite.pendente,
        expiraEm: EM_7_DIAS(),
        role: FUNCAO_ADMIN,
        roles: [],
        convidadoPor: { firstName: 'A', lastName: 'B' },
      },
    });
    expect((await erroDe(service.cancelar('gestor', 'cv1')))?.getStatus()).toBe(
      403,
    );
  });

  it('⚠️ 066/07b: a api antiga trocou só a role_id (lista velha com a de admin) — a escalada olha as duas', async () => {
    const { service } = montar({
      convite: {
        id: 'cv1',
        email: 'x@x.com',
        partnerPrepCourseId: 'c1',
        status: StatusDoConvite.pendente,
        expiraEm: EM_7_DIAS(),
        roleId: 'r1',
        role: FUNCAO,
        roles: [FUNCAO_ADMIN], // lista velha: principal ≠ role_id
        convidadoPor: { firstName: 'A', lastName: 'B' },
      },
    });
    // 066/07c: a escalada olha a lista E a role_id (o lado mais restritivo):
    // com uma de admin em qualquer das duas, quem não é admin não mexe
    expect((await erroDe(service.cancelar('gestor', 'cv1')))?.getStatus()).toBe(
      403,
    );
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
          roleId: 'r1',
          role: FUNCAO,
          roles: [FUNCAO],
          convidadoPor: { firstName: 'A', lastName: 'B' },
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
