// O `render` do react-email usa import dinâmico, que o jest daqui não roda: o
// HTML sai do mesmo componente pelo react-dom.
jest.mock('@react-email/components', () => ({
  ...jest.requireActual('@react-email/components'),
  render: async (el: unknown) =>
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    require('react-dom/server').renderToStaticMarkup(el),
}));

import {
  semCpfCompleto,
  linhasDaAlteracao,
  sendEmailAlteracaoCadastral,
} from './alteracao-cadastral';

/** tickets/068 06 — e-mail ao estudante sobre a correção cadastral. */
const campos = {
  cpf: { antes: '111.444.777-35', depois: '529.982.247-25' },
  lastName: { antes: 'Sousa', depois: 'Souza' },
  birthday: { antes: '2008-05-10', depois: '2008-05-11' },
  useSocialName: { antes: false, depois: true },
  'legalGuardian.fullName': { antes: null, depois: 'Maria' },
  'legalGuardian.cpf': { antes: null, depois: '390.533.447-05' },
};

describe('e-mail de alteração cadastral (068/06)', () => {
  it('linhas na ordem do cadastro, com antes → depois, CPF mascarado e data dd/MM/aaaa', () => {
    expect(linhasDaAlteracao(campos)).toEqual([
      { rotulo: 'Sobrenome', antes: 'Sousa', depois: 'Souza' },
      {
        rotulo: 'Data de nascimento',
        antes: '10/05/2008',
        depois: '11/05/2008',
      },
      { rotulo: 'Usar nome social', antes: 'Não', depois: 'Sim' },
      { rotulo: 'CPF', antes: '***.***.777-35', depois: '***.***.247-25' },
      { rotulo: 'Nome do responsável', antes: '(vazio)', depois: 'Maria' },
      {
        rotulo: 'CPF do responsável',
        antes: '(vazio)',
        depois: '***.***.447-05',
      },
    ]);
  });

  it('o corpo traz o cursinho, os campos e a justificativa — sem CPF completo', async () => {
    const sendMail = jest.fn().mockResolvedValue(undefined);
    await sendEmailAlteracaoCadastral({
      transporter: { sendMail },
      options: {
        to: 'ana@x.com',
        subject: 'Seu cadastro foi corrigido',
        context: {
          nome: 'Ana',
          nomeCursinho: 'Cursinho Popular UFSCar',
          campos,
          justificativa:
            'Estudante pediu na secretaria; CPF certo é 52998224725, não 111.444.777-35',
        },
      },
    });
    const { html, to } = sendMail.mock.calls[0][0];
    expect(to).toBe('ana@x.com');
    expect(html).toMatch(/Olá, (<!-- -->)?Ana(<!-- -->)?\./);
    expect(html).toContain('Cursinho Popular UFSCar');
    expect(html).toContain('Estudante pediu na secretaria');
    // nem nos campos nem na justificativa: CPF sempre mascarado
    expect(html).not.toContain('52998224725');
    expect(html).not.toContain('390.533.447-05');
    expect(html).toContain('Souza');
    expect(html).toContain('***.***.247-25');
    expect(html).not.toContain('529.982.247-25');
    expect(html).not.toContain('111.444.777-35');
  });

  it('mascara CPF digitado na justificativa, com ou sem pontuação, sem mexer em outros números', () => {
    expect(
      semCpfCompleto(
        'Era 111.444.777-35, o certo é 52998224725 (RG 12.345.678-9).',
      ),
    ).toBe('Era ***.***.777-35, o certo é ***.***.247-25 (RG 12.345.678-9).');
  });
});
