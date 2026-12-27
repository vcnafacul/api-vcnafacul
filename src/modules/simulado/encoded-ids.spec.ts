import { FrenteProxyService } from './frente/frente.service';
import { SubjectProxyService } from './subject/subject.service';

describe('id na URL do ms-simulado (tickets/082)', () => {
  const axios = { get: jest.fn(), patch: jest.fn() };
  const novo = (Service: new (...args: any[]) => any) =>
    new Service({ create: () => axios }, { get: () => 'http://ms' });

  beforeEach(() => jest.clearAllMocks());

  it.each([
    ['subject', novo(SubjectProxyService)],
    ['frente', novo(FrenteProxyService)],
  ])('%s: o id ocupa um segmento só', async (rota, service) => {
    await service.update('a/b?c', {});
    expect(axios.patch).toHaveBeenCalledWith(
      `v1/${rota}/a%2Fb%3Fc`,
      expect.anything(),
    );
    await service.update('652f1c', {});
    expect(axios.patch).toHaveBeenLastCalledWith(
      `v1/${rota}/652f1c`,
      expect.anything(),
    );
  });
});
