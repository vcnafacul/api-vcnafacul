import { respostaComoTexto } from './resposta-como-texto';

/**
 * tickets/065, card 04c — o e-mail de confirmação da inscrição lista as
 * respostas do formulário; a renda em moeda aparecia como `1234.56`.
 */
describe('respostaComoTexto', () => {
  it('⚠️ moeda sai com R$, milhar e centavos', () => {
    expect(respostaComoTexto({ answer: 1234.56, format: 'currency' })).toBe(
      'R$ 1.234,56',
    );
    expect(respostaComoTexto({ answer: 0, format: 'currency' })).toBe(
      'R$ 0,00',
    );
    expect(respostaComoTexto({ answer: 1000000, format: 'currency' })).toBe(
      'R$ 1.000.000,00',
    );
  });

  it('decimal sai com vírgula', () => {
    expect(respostaComoTexto({ answer: 7.5, format: 'decimal' })).toBe('7,5');
  });

  it('resposta sem formato sai como sempre saiu', () => {
    expect(respostaComoTexto({ answer: 1234.56 })).toBe(1234.56);
    expect(respostaComoTexto({ answer: 4, format: 'integer' })).toBe(4);
    expect(respostaComoTexto({ answer: 'Centro' })).toBe('Centro');
    expect(respostaComoTexto({ answer: true })).toBe(true);
    expect(respostaComoTexto({ answer: ['BPC', 'Bolsa Família'] })).toBe(
      'BPC, Bolsa Família',
    );
  });

  it('o formato só vale para número', () => {
    expect(respostaComoTexto({ answer: '1,5', format: 'currency' })).toBe(
      '1,5',
    );
  });
});
