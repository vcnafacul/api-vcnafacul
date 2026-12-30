import { StudentCourseRepository } from './student-course.repository';

it('findByEnrollmentCodeAndPrepCourse filtra por cod_enrolled + prepCourse', async () => {
  const qb: any = {};
  qb.where = jest.fn().mockReturnValue(qb);
  qb.andWhere = jest.fn().mockReturnValue(qb);
  qb.innerJoinAndSelect = jest.fn().mockReturnValue(qb);
  qb.getOne = jest.fn().mockResolvedValue({ id: 'sc1' });
  const entityManager: any = {
    getRepository: () => ({ createQueryBuilder: () => qb }),
  };
  const repo = new StudentCourseRepository(entityManager);
  const r = await repo.findByEnrollmentCodeAndPrepCourse('20260001', 'prep1');
  expect(r).toEqual({ id: 'sc1' });
  expect(qb.where).toHaveBeenCalledWith('entity.cod_enrolled = :numero', {
    numero: '20260001',
  });
  expect(qb.andWhere).toHaveBeenCalledWith(
    'partnerPrepCourse.id = :prepCourseId',
    { prepCourseId: 'prep1' },
  );

  // fora do formato, nem consulta
  qb.getOne.mockClear();
  expect(
    await repo.findByEnrollmentCodeAndPrepCourse('20260001abc', 'prep1'),
  ).toBeNull();
  expect(qb.getOne).not.toHaveBeenCalled();
});

// Rota pública: com a coluna em número, o banco leria "20260001abc" como 20260001.
it('⚠️ findOneByCpfAndEnrollmentCode nem consulta fora do formato', async () => {
  const createQueryBuilder = jest.fn();
  const entityManager: any = { getRepository: () => ({ createQueryBuilder }) };
  const repo = new StudentCourseRepository(entityManager);

  expect(
    await repo.findOneByCpfAndEnrollmentCode('111.111.111-11', '20260001abc'),
  ).toBeNull();
  expect(createQueryBuilder).not.toHaveBeenCalled();
});

describe('StudentCourseRepository.findByUserIdAndPrepCourse', () => {
  const montar = () => {
    const qb: any = {};
    qb.innerJoin = jest.fn().mockReturnValue(qb);
    qb.leftJoinAndSelect = jest.fn().mockReturnValue(qb);
    qb.where = jest.fn().mockReturnValue(qb);
    qb.andWhere = jest.fn().mockReturnValue(qb);
    qb.getOne = jest.fn().mockResolvedValue({ id: 's1', class: { id: 't-1' } });
    const repository = { createQueryBuilder: jest.fn().mockReturnValue(qb) };
    // ⚠️ O construtor recebe um EntityManager e chama `getRepository(StudentCourse)`
    // no super — não o repositório direto.
    const entityManager = {
      getRepository: jest.fn().mockReturnValue(repository),
    };
    const repo = new StudentCourseRepository(entityManager as any);
    return { repo, qb };
  };

  it('filtra por usuário E cursinho, e traz a turma junto', async () => {
    const { repo, qb } = montar();

    const r = await repo.findByUserIdAndPrepCourse('u1', 'cur-1');

    expect(r?.class?.id).toBe('t-1');
    // Provado por mutação: trocar {userId} por {prepCourseId} nas duas chamadas
    // deixava o teste anterior verde, porque ele só checava se a string junta
    // continha os dois valores — não qual clausula levava qual parâmetro.
    expect(qb.where).toHaveBeenCalledWith('user.id = :userId', {
      userId: 'u1',
    });
    expect(qb.andWhere).toHaveBeenCalledWith(
      'partnerPrepCourse.id = :prepCourseId',
      { prepCourseId: 'cur-1' },
    );
    // sem a turma carregada, o vínculo iria para o ms sem turmaId
    expect(qb.leftJoinAndSelect).toHaveBeenCalledWith(
      'entity.class',
      expect.any(String),
    );
  });
});

describe('StudentCourseRepository.findEnrolledForRelatorio', () => {
  const montar = () => {
    const qb: any = {};
    qb.innerJoin = jest.fn().mockReturnValue(qb);
    qb.leftJoin = jest.fn().mockReturnValue(qb);
    qb.addSelect = jest.fn().mockReturnValue(qb);
    qb.where = jest.fn().mockReturnValue(qb);
    qb.andWhere = jest.fn().mockReturnValue(qb);
    qb.getMany = jest.fn().mockResolvedValue([]);
    const repository = { createQueryBuilder: jest.fn().mockReturnValue(qb) };
    const entityManager = {
      getRepository: jest.fn().mockReturnValue(repository),
    };
    return { repo: new StudentCourseRepository(entityManager as any), qb };
  };

  const clausulas = (qb: any) =>
    [...qb.where.mock.calls, ...qb.andWhere.mock.calls]
      .map((c) => JSON.stringify(c))
      .join(' ');

  it('escopa no cursinho e só traz matriculado', async () => {
    // ⚠️ afirma as chamadas com os argumentos EXATOS: um `toContain('cur-1')`
    // sobreviveria a trocar os parâmetros entre si, como uma revisão anterior
    // provou por mutação num teste irmão
    const { repo, qb } = montar();

    await repo.findEnrolledForRelatorio('cur-1');

    expect(qb.where).toHaveBeenCalledWith('ppc.id = :prepCourseId', {
      prepCourseId: 'cur-1',
    });
    expect(qb.andWhere).toHaveBeenCalledWith(
      'entity.applicationStatus = :status',
      { status: 'Matriculado' },
    );
  });

  it('com turma, o escopo do cursinho CONTINUA — não é substituído pela turma', async () => {
    // é este escopo que sustenta a afirmação do spec de que o 403 não é o que
    // impede vazamento entre cursinhos
    const { repo, qb } = montar();

    await repo.findEnrolledForRelatorio('cur-1', 't-1');

    expect(qb.where).toHaveBeenCalledWith('ppc.id = :prepCourseId', {
      prepCourseId: 'cur-1',
    });
  });

  it('não lista estudante soft-deletado — `deletedAt` é coluna comum, o TypeORM não filtra sozinho', async () => {
    const { repo, qb } = montar();

    await repo.findEnrolledForRelatorio('cur-1');

    expect(qb.andWhere).toHaveBeenCalledWith('entity.deletedAt IS NULL');
  });

  it('sem classId, não filtra por turma — o geral traz quem não tem turma', async () => {
    const { repo, qb } = montar();

    await repo.findEnrolledForRelatorio('cur-1');

    expect(clausulas(qb)).not.toContain('classId');
  });

  it('com classId, restringe à turma', async () => {
    const { repo, qb } = montar();

    await repo.findEnrolledForRelatorio('cur-1', 't-1');

    expect(qb.andWhere).toHaveBeenCalledWith('class.id = :classId', {
      classId: 't-1',
    });
  });

  it('a turma entra por leftJoin — estudante sem turma não pode sumir do geral', async () => {
    const { repo, qb } = montar();

    await repo.findEnrolledForRelatorio('cur-1');

    expect(qb.leftJoin).toHaveBeenCalledWith(
      'entity.class',
      expect.any(String),
    );
  });
});

describe('StudentCourseRepository.findAllBy — busca por texto', () => {
  const montar = () => {
    const qb: any = {};
    for (const m of [
      'skip',
      'take',
      'leftJoinAndSelect',
      'innerJoin',
      'addSelect',
      'where',
      'andWhere',
      'orderBy',
    ]) {
      qb[m] = jest.fn().mockReturnValue(qb);
    }
    qb.getMany = jest.fn().mockResolvedValue([]);
    qb.getCount = jest.fn().mockResolvedValue(0);
    const repository = { createQueryBuilder: jest.fn().mockReturnValue(qb) };
    const entityManager = {
      getRepository: jest.fn().mockReturnValue(repository),
    };
    const repo = new StudentCourseRepository(entityManager as any);
    return { repo, qb };
  };
  const buscar = async (search: any) => {
    const { repo, qb } = montar();
    await repo.findAllBy({ page: 1, limit: 10, where: {}, search } as any);
    const chamada = qb.andWhere.mock.calls.find(
      ([sql]: [string]) => typeof sql === 'string' && sql.includes(':busca'),
    );
    return chamada as [string, { busca: string }] | undefined;
  };

  it('casa matrícula e o nome exibido (social OU civil, nunca os dois)', async () => {
    const [sql, params] = (await buscar({
      termo: 'ana',
      incluirEmail: false,
    }))!;
    expect(sql).toContain('entity.cod_enrolled LIKE :busca');
    // tickets/068: o nome casado é o da matrícula, não o do perfil global.
    expect(sql).toMatch(/entity\.useSocialName = 1 AND .*entity\.socialName/);
    expect(sql).toMatch(
      /entity\.useSocialName = 0 OR entity\.useSocialName IS NULL\) AND CONCAT\(entity\.firstName/,
    );
    expect(sql).not.toMatch(/users\.(firstName|socialName)/);
    expect(params).toEqual({ busca: '%ana%' });
  });

  it('só busca por email quando quem pede vê o email sem máscara', async () => {
    const [semEmail] = (await buscar({ termo: 'a', incluirEmail: false }))!;
    expect(semEmail).not.toContain('users.email');
    const [comEmail] = (await buscar({ termo: 'a', incluirEmail: true }))!;
    expect(comEmail).toContain('users.email LIKE :busca');
  });

  it('% e _ digitados não viram curinga', async () => {
    const [, params] = (await buscar({ termo: '10%_x', incluirEmail: false }))!;
    expect(params.busca).toBe('%10\\%\\_x%');
  });

  it('termo vazio ou só espaços não filtra', async () => {
    expect(await buscar({ termo: '   ', incluirEmail: true })).toBeUndefined();
    expect(await buscar(undefined)).toBeUndefined();
  });
});
