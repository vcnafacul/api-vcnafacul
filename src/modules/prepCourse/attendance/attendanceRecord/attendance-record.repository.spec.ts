import { AttendanceRecordRepository } from './attendance-record.repository';

// tickets/085: consulta crua, não passa pelo conversor da entidade.
it.each([
  [20260001, '20260001'],
  ['20260001', '20260001'],
  [null, null],
])(
  'resumo de presença: número de matrícula %p sai como %p',
  async (doBanco, esperado) => {
    const qb: any = new Proxy(
      { getRawMany: jest.fn().mockResolvedValue([{ codEnrolled: doBanco }]) },
      { get: (alvo, nome) => alvo[nome] ?? (() => qb) },
    );
    const entityManager: any = {
      getRepository: () => ({ createQueryBuilder: () => qb }),
    };
    const repo = new AttendanceRecordRepository(entityManager);

    const [linha] = await repo.studentAttendanceReportByClassId(
      't1',
      new Date(),
      new Date(),
    );

    expect(linha.codEnrolled).toBe(esperado);
  },
);
