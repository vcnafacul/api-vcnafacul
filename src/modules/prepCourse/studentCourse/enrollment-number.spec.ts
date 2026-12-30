import { getMetadataArgsStorage } from 'typeorm';
import {
  enrollmentNumberTransformer as transformer,
  parseEnrollmentNumber,
} from './enrollment-number';
import { StudentCourse } from './student-course.entity';

describe('número de matrícula (tickets/085)', () => {
  it('a coluna da entidade usa o conversor', () => {
    const coluna = getMetadataArgsStorage().columns.find(
      (c) => c.target === StudentCourse && c.propertyName === 'cod_enrolled',
    );
    expect(coluna.options.transformer).toBe(transformer);
  });

  it.each([
    [20260001, '20260001'],
    ['20260001', '20260001'],
    [null, null],
    [undefined, undefined],
  ])('lê %p do banco como %p', (doBanco, lido) => {
    expect(transformer.from(doBanco)).toBe(lido);
  });

  it.each(['20260001', 'SEED-013', null, undefined])(
    'grava %p sem mudar',
    (valor) => {
      expect(transformer.to(valor)).toBe(valor);
    },
  );

  it.each([
    ['20260001', '20260001'],
    [' 20260001 ', '20260001'],
    ['20260001abc', null],
    ['2026000', null],
    ['202600010', null],
    ['2026000.1', null],
    ['', null],
    [null, null],
    [undefined, null],
  ])('⚠️ recebido %p → %p', (recebido, esperado) => {
    expect(parseEnrollmentNumber(recebido)).toBe(esperado);
  });
});
