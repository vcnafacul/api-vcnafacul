import { QuestaoService } from './questao.service';

/** Quem mexeu na questão aparece pelo apelido (tickets/073 07a). */
describe('QuestaoService — autores do histórico e dos logs', () => {
  const user = {
    id: 'u1',
    nickname: 'Aninha',
    firstName: 'Ana',
    lastName: 'Lima',
    email: 'ana@x.com',
  };
  const esperado = { id: 'u1', name: 'Aninha', email: 'ana@x.com' };
  const item = {
    user: 'u1',
    entityId: 'q1',
    changes: {},
    entityType: 'questao',
    createdAt: new Date('2026-01-01'),
  };
  const service = new QuestaoService(
    {} as any,
    { create: () => ({ get: async () => [item] }) } as any,
    { get: () => 'http://ms' } as any,
    { getMSByEntityId: async () => [item] } as any,
    { findUserById: async () => user } as any,
    {} as any,
  );

  it('getLogs', async () => {
    expect((await service.getLogs('q1'))[0].user).toEqual(esperado);
  });

  it('getHistory', async () => {
    expect(JSON.stringify(await service.getHistory('q1'))).toContain(
      JSON.stringify(esperado),
    );
  });
});
