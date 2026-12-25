import { nomeDoColaborador } from './dados-pessoais';

describe('nomeDoColaborador (tickets/074 06)', () => {
  const ana = { firstName: 'Ana', lastName: 'Lima' };
  it.each([
    ['nome civil', {}, 'Ana Lima'],
    ['nome social', { socialName: 'Nina', useSocialName: true }, 'Nina Lima'],
    [
      'tem, mas não usa',
      { socialName: 'Nina', useSocialName: false },
      'Ana Lima',
    ],
    [
      '⚠️ usa sem ter: nunca "null"',
      { socialName: null, useSocialName: true },
      'Ana Lima',
    ],
  ])('%s', (_, over, esperado) => {
    expect(nomeDoColaborador({ ...ana, ...over })).toBe(esperado);
  });
});
