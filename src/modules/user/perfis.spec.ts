import { perfilPrincipal, perfisParaSaida } from './perfis';

describe('perfilPrincipal (066/01b)', () => {
  const p = (id: string, name: string) => ({ id, name });

  it('lista vazia ou ausente → nenhum', () => {
    expect(perfilPrincipal([])).toBeUndefined();
    expect(perfilPrincipal(undefined)).toBeUndefined();
    expect(perfilPrincipal(null)).toBeUndefined();
  });

  it('um perfil → ele mesmo', () => {
    expect(perfilPrincipal([p('1', 'Professor')])).toEqual(p('1', 'Professor'));
  });

  it('vários → o de menor nome, sem depender da ordem de chegada', () => {
    const lista = [
      p('1', 'Professor'),
      p('2', 'Coordenação'),
      p('3', 'Gestão'),
    ];
    expect(perfilPrincipal(lista)?.id).toBe('2');
    expect(perfilPrincipal([...lista].reverse())?.id).toBe('2');
  });

  it('nome empatado → desempata pelo id', () => {
    expect(
      perfilPrincipal([p('b', 'Professor'), p('a', 'Professor')])?.id,
    ).toBe('a');
  });

  it('não altera a lista recebida', () => {
    const lista = [p('1', 'Z'), p('2', 'A')];
    perfilPrincipal(lista);
    expect(lista.map((r) => r.id)).toEqual(['1', '2']);
  });
});

describe('perfisParaSaida (066/03)', () => {
  const p = (id: string, name: string) => ({ id, name, base: true });

  it('vazio ou ausente → lista vazia', () => {
    expect(perfisParaSaida([])).toEqual([]);
    expect(perfisParaSaida(undefined)).toEqual([]);
    expect(perfisParaSaida(null)).toEqual([]);
  });

  it('só id e nome, na ordem do principal — o primeiro é o perfilPrincipal', () => {
    const lista = [
      p('2', 'Professor'),
      p('1', 'Coordenação'),
      p('0', 'Professor'),
    ];
    const saida = perfisParaSaida(lista);
    expect(saida).toEqual([
      { id: '1', name: 'Coordenação' },
      { id: '0', name: 'Professor' },
      { id: '2', name: 'Professor' },
    ]);
    expect(saida[0].id).toBe(perfilPrincipal(lista)?.id);
  });
});
