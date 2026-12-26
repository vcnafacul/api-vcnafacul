import {
  MotivoParaNaoAtivar as A,
  MotivoParaNaoAtribuir as M,
  motivosParaNaoAtivar,
  motivosParaNaoAtribuir,
  SituacaoDaAtivacao,
  SituacaoDaAtribuicao,
} from './atribuicao-de-funcao';

/** Um pedido válido de quem só gerencia colaboradores — cada teste quebra uma regra. */
const valido = (
  over: Partial<SituacaoDaAtribuicao> = {},
): SituacaoDaAtribuicao => ({
  quemPedeId: 'gestor',
  quemPedeEhAdmin: false,
  quemPedeEhDaPlataforma: false,
  cursinhoId: 'c1',
  alvo: {
    userId: 'ana',
    cursinhoId: 'c1',
    ativo: true,
    ehAdmin: false,
    ehRepresentante: false,
  },
  funcoes: [{ cursinhoId: 'c1', ehDeAdmin: false }],
  ...over,
});

describe('motivosParaNaoAtribuir (convite 02)', () => {
  it('pedido válido: sem motivo', () => {
    expect(motivosParaNaoAtribuir(valido())).toEqual([]);
  });

  describe('para todos — admin ou não', () => {
    it.each([true, false])(
      '⚠️ alvo que não é colaborador DESTE cursinho (admin=%s)',
      (quemPedeEhAdmin) => {
        // O buraco do `user/updateRole`: dava função a QUALQUER usuário.
        expect(
          motivosParaNaoAtribuir(
            valido({
              quemPedeEhAdmin,
              alvo: { ...valido().alvo!, cursinhoId: 'outro' },
            }),
          ),
        ).toContain(M.alvoForaDoCursinho);
        expect(
          motivosParaNaoAtribuir(valido({ quemPedeEhAdmin, alvo: null })),
        ).toContain(M.alvoForaDoCursinho);
      },
    );

    it.each([true, false])(
      '⚠️ função de OUTRO cursinho ou da plataforma (admin=%s)',
      (quemPedeEhAdmin) => {
        // Inclusive a `admin` da plataforma, que não tem cursinho.
        for (const cursinhoId of ['outro', null]) {
          expect(
            motivosParaNaoAtribuir(
              valido({
                quemPedeEhAdmin,
                funcoes: [{ cursinhoId, ehDeAdmin: false }],
              }),
            ),
          ).toContain(M.funcaoForaDoCursinho);
        }
      },
    );

    it('colaborador inativo', () => {
      expect(
        motivosParaNaoAtribuir(
          valido({ alvo: { ...valido().alvo!, ativo: false } }),
        ),
      ).toContain(M.alvoInativo);
    });
  });

  describe('⚠️ quem NÃO é admin — senão é escalada de privilégio', () => {
    it('não atribui função que tem gerenciarPermissoesCursinho', () => {
      expect(
        motivosParaNaoAtribuir(
          valido({ funcoes: [{ cursinhoId: 'c1', ehDeAdmin: true }] }),
        ),
      ).toEqual([M.funcaoDeAdmin]);
    });

    it('não troca a função de quem é admin', () => {
      expect(
        motivosParaNaoAtribuir(
          valido({ alvo: { ...valido().alvo!, ehAdmin: true } }),
        ),
      ).toEqual([M.alvoEhAdmin]);
    });

    it('não troca a própria função', () => {
      expect(
        motivosParaNaoAtribuir(
          valido({ alvo: { ...valido().alvo!, userId: 'gestor' } }),
        ),
      ).toEqual([M.propriaFuncao]);
    });
  });

  describe('066/07a: lista de funções', () => {
    it('basta UMA de outro cursinho para recusar', () => {
      expect(
        motivosParaNaoAtribuir(
          valido({
            funcoes: [
              { cursinhoId: 'c1', ehDeAdmin: false },
              { cursinhoId: 'outro', ehDeAdmin: false },
            ],
          }),
        ),
      ).toEqual([M.funcaoForaDoCursinho]);
    });

    it('⚠️ quem não é admin: basta UMA de admin na lista', () => {
      expect(
        motivosParaNaoAtribuir(
          valido({
            funcoes: [
              { cursinhoId: 'c1', ehDeAdmin: false },
              { cursinhoId: 'c1', ehDeAdmin: true },
            ],
          }),
        ),
      ).toEqual([M.funcaoDeAdmin]);
    });

    it('lista vazia (tirar as funções do cursinho) pode', () => {
      expect(motivosParaNaoAtribuir(valido({ funcoes: [] }))).toEqual([]);
    });
  });

  it('o admin do cursinho pode as três', () => {
    expect(
      motivosParaNaoAtribuir(
        valido({
          quemPedeEhAdmin: true,
          alvo: {
            userId: 'gestor',
            cursinhoId: 'c1',
            ativo: true,
            ehAdmin: true,
            ehRepresentante: false,
          },
          funcoes: [{ cursinhoId: 'c1', ehDeAdmin: true }],
        }),
      ),
    ).toEqual([]);
  });
});

describe('o representante e a função dele (tickets/077 04)', () => {
  const rep = { ...valido().alvo!, ehAdmin: true, ehRepresentante: true };

  it('outro admin do cursinho e quem só gerencia: não trocam', () => {
    for (const quemPedeEhAdmin of [true, false]) {
      expect(
        motivosParaNaoAtribuir(valido({ quemPedeEhAdmin, alvo: rep })),
      ).toEqual([M.alvoEhRepresentante]);
    }
  });

  it('o próprio representante não troca a sua', () => {
    expect(
      motivosParaNaoAtribuir(
        valido({ quemPedeId: 'ana', quemPedeEhAdmin: true, alvo: rep }),
      ),
    ).toEqual([M.alvoEhRepresentante]);
  });

  it('a plataforma troca, inclusive a própria', () => {
    for (const quemPedeId of ['gestor', 'ana']) {
      expect(
        motivosParaNaoAtribuir(
          valido({
            quemPedeId,
            quemPedeEhAdmin: true,
            quemPedeEhDaPlataforma: true,
            alvo: rep,
          }),
        ),
      ).toEqual([]);
    }
  });
});

describe('motivosParaNaoAtivar (tickets-documentacao, card 02)', () => {
  const pedido = (
    over: Partial<SituacaoDaAtivacao> = {},
    alvo: Partial<SituacaoDaAtivacao['alvo']> = {},
  ): SituacaoDaAtivacao => ({
    quemPedeId: 'gestor',
    quemPedeEhAdmin: false,
    quemPedeEhDaPlataforma: false,
    cursinhoId: 'A',
    ...over,
    alvo: {
      userId: 'alvo',
      cursinhoId: 'A',
      ehAdmin: false,
      ehRepresentante: false,
      ...alvo,
    },
  });

  it('colaborador comum do próprio cursinho: pode', () => {
    expect(motivosParaNaoAtivar(pedido())).toEqual([]);
  });

  it('de outro cursinho: só esse motivo, para os dois níveis', () => {
    expect(motivosParaNaoAtivar(pedido({}, { cursinhoId: 'B' }))).toEqual([
      A.alvoForaDoCursinho,
    ]);
    expect(
      motivosParaNaoAtivar(
        pedido({ quemPedeEhAdmin: true }, { cursinhoId: null, ehAdmin: true }),
      ),
    ).toEqual([A.alvoForaDoCursinho]);
  });

  it('a si mesmo: nem o admin', () => {
    expect(
      motivosParaNaoAtivar(
        pedido({ quemPedeEhAdmin: true }, { userId: 'gestor', ehAdmin: true }),
      ),
    ).toEqual([A.proprioCadastro]);
  });

  it('⚠️ representante: nem outro admin nem ele; só a plataforma (077/04)', () => {
    const rep = { ehAdmin: true, ehRepresentante: true };
    expect(motivosParaNaoAtivar(pedido({}, rep))).toEqual([
      A.alvoEhRepresentante,
    ]);
    expect(
      motivosParaNaoAtivar(pedido({ quemPedeEhAdmin: true }, rep)),
    ).toEqual([A.alvoEhRepresentante]);
    const plataforma = { quemPedeEhAdmin: true, quemPedeEhDaPlataforma: true };
    expect(motivosParaNaoAtivar(pedido(plataforma, rep))).toEqual([]);
    expect(
      motivosParaNaoAtivar(pedido(plataforma, { ...rep, userId: 'gestor' })),
    ).toEqual([A.proprioCadastro]);
  });

  it('admin: só o admin mexe', () => {
    expect(motivosParaNaoAtivar(pedido({}, { ehAdmin: true }))).toEqual([
      A.alvoEhAdmin,
    ]);
    expect(
      motivosParaNaoAtivar(
        pedido({ quemPedeEhAdmin: true }, { ehAdmin: true }),
      ),
    ).toEqual([]);
  });
});
