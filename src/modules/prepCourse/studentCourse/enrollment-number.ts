import { ValueTransformer } from 'typeorm';

/** O número de matrícula como as telas esperam: texto, ou nulo sem matrícula. */
export const enrollmentNumberToText = <T extends null | undefined>(
  valor: string | number | T,
): string | T =>
  valor === null || valor === undefined ? (valor as T) : String(valor);

/**
 * `student_course.cod_enrolled` lido sempre como texto, com a coluna em texto
 * ou em número (tickets/085). A gravação não converte: o banco aceita os dígitos
 * em texto nos dois casos, e um código antigo fora do padrão não vira `NaN`.
 */
export const enrollmentNumberTransformer: ValueTransformer = {
  from: enrollmentNumberToText,
  to: (valor: unknown) => valor,
};

/**
 * O número digitado ou lido do cartão, só se tiver o formato certo (8 dígitos).
 *
 * ⚠️ Comparando com uma coluna numérica, o banco lê `20260001abc` como
 * `20260001` e acharia a matrícula de outra pessoa.
 */
export const parseEnrollmentNumber = (valor: unknown): string | null => {
  const texto = String(valor ?? '').trim();
  return /^\d{8}$/.test(texto) ? texto : null;
};
