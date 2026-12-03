import { SocioeconomicAnswer } from '../types/student-course-full';

/**
 * A resposta do formulário como texto, para o e-mail de confirmação
 * (tickets/065, card 04c). A renda é guardada como número (`1234.56`) e o
 * formato da pergunta vem junto da resposta; resposta sem formato sai como
 * sempre saiu.
 */
export function respostaComoTexto(
  item: Pick<SocioeconomicAnswer, 'answer' | 'format'>,
): string | number | boolean {
  const { answer, format } = item;
  if (Array.isArray(answer)) return answer.join(', ');
  if (typeof answer !== 'number') return answer;
  if (format === 'currency') {
    const [inteiro, centavos] = answer.toFixed(2).split('.');
    return `R$ ${inteiro.replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${centavos}`;
  }
  if (format === 'decimal') return String(answer).replace('.', ',');
  return answer;
}
