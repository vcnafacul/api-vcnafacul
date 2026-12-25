import { AttendanceRecordService } from './attendance-record.service';

/**
 * tickets/068 03b: o nome do aluno na chamada vem da matrícula. O `user` do
 * mock vem vazio de propósito: se o código voltar a ler `user.firstName`, o
 * nome sai "undefined undefined".
 */
const matricula = (over: object = {}) => ({
  id: 'sc1',
  cod_enrolled: 'M1',
  firstName: 'Zuleide',
  lastName: 'Matricula',
  socialName: null,
  useSocialName: false,
  user: {},
  ...over,
});

const montar = (studentCourse: object) => {
  const repository = {
    findOneBy: jest.fn().mockResolvedValue({
      id: 'r1',
      class: { id: 't1' },
      registeredAt: new Date('2026-12-01'),
      period: 'MANHA',
      studentAttendance: [
        { id: 'sa1', present: true, studentCourse, observationBy: null },
      ],
      registeredBy: {
        firstName: 'Prof',
        lastName: 'A',
        user: { email: 'p@a' },
      },
      createdAt: new Date('2026-12-01'),
    }),
  };
  return new AttendanceRecordService(
    {} as never,
    repository as never,
    {} as never,
    { nomesNoCursinho: jest.fn().mockResolvedValue(new Map()) } as never,
    {} as never,
  );
};

describe('chamada: nome do aluno vem da matrícula (068/03b)', () => {
  it('nome civil da matrícula', async () => {
    const r = await montar(matricula()).findOneById('r1');
    expect(r.studentAttendance[0].student.name).toBe('Zuleide Matricula');
  });

  it('nome social da matrícula quando ela usa', async () => {
    const r = await montar(
      matricula({ socialName: 'Zu', useSocialName: true }),
    ).findOneById('r1');
    expect(r.studentAttendance[0].student.name).toBe('Zu Matricula');
  });

  it('usa nome social sem nome social preenchido: cai no civil, nunca "null"', async () => {
    const r = await montar(
      matricula({ socialName: null, useSocialName: true }),
    ).findOneById('r1');
    expect(r.studentAttendance[0].student.name).toBe('Zuleide Matricula');
  });
});
