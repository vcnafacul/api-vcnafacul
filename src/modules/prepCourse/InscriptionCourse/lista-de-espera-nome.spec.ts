import { InscriptionCourseRepository } from './inscription-course.repository';

/**
 * tickets/068 03b: a lista de espera mostra o nome da matrícula e segue a
 * regra única — nome social só quando a matrícula pede para usá-lo. O `user`
 * do mock só tem o e-mail: o nome não pode vir dele.
 */
const listaCom = async (alunos: object[]) => {
  const repo = Object.create(
    InscriptionCourseRepository.prototype,
  ) as InscriptionCourseRepository;
  repo.findOneBy = jest
    .fn()
    .mockResolvedValue({ head: 's1', students: alunos }) as never;
  return repo.getWaitingList('i1');
};

const aluno = (over: object) => ({
  id: 's1',
  next: null,
  firstName: 'Zuleide',
  lastName: 'Matricula',
  socialName: null,
  useSocialName: false,
  user: { email: 'z@z' },
  ...over,
});

describe('lista de espera: nome da matrícula (068/03b)', () => {
  it('nome civil da matrícula, na ordem da fila', async () => {
    const r = await listaCom([
      aluno({ next: 's2' }),
      aluno({ id: 's2', firstName: 'Abel' }),
    ]);
    expect(r.map((a) => a.name)).toEqual([
      'Zuleide Matricula',
      'Abel Matricula',
    ]);
  });

  it('nome social guardado mas não usado: mostra o civil', async () => {
    const r = await listaCom([
      aluno({ socialName: 'Zu', useSocialName: false }),
    ]);
    expect(r[0].name).toBe('Zuleide Matricula');
  });

  it('nome social usado: mostra o social', async () => {
    const r = await listaCom([
      aluno({ socialName: 'Zu', useSocialName: true }),
    ]);
    expect(r[0].name).toBe('Zu Matricula');
  });
});
