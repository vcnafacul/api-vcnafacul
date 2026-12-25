import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import { AppModule } from 'src/app.module';
import { RoleSeedService } from 'src/db/seeds/1-role.seed';
import { RoleUpdateAdminSeedService } from 'src/db/seeds/2-role-update-admin.seed';
import { GeoRepository } from 'src/modules/geo/geo.repository';
import { GeoService } from 'src/modules/geo/geo.service';
import { LogGeoRepository } from 'src/modules/geo/log-geo/log-geo.repository';
import { Collaborator } from 'src/modules/prepCourse/collaborator/collaborator.entity';
import { CollaboratorRepository } from 'src/modules/prepCourse/collaborator/collaborator.repository';
import { PartnerPrepCourseService } from 'src/modules/prepCourse/partnerPrepCourse/partner-prep-course.service';
import { Role } from 'src/modules/role/role.entity';
import { User } from 'src/modules/user/user.entity';
import { UserRepository } from 'src/modules/user/user.repository';
import { UserService } from 'src/modules/user/user.service';
import { FormService } from 'src/modules/vcnafacul-form/form/form.service';
import { S3Service } from 'src/shared/services/blob/s3-service';
import { EmailService } from 'src/shared/services/email/email.service';
import { DiscordWebhook } from 'src/shared/services/webhooks/discord';
import * as request from 'supertest';
import { DataSource } from 'typeorm';
import { CreateGeoDTOInputFaker } from './faker/create-geo.dto.input.faker';
import { CreateUserDtoInputFaker } from './faker/create-user.dto.input.faker';
import { inserirColaborador } from './utils/colaborador';
import { createNestAppTest } from './utils/createNestAppTest';
import { atualizarComPerfil } from './utils/gravacao-dupla';

jest.mock('src/shared/services/email/email.service');
jest.mock('src/shared/services/blob/blob-service.ts');
jest.mock('src/shared/services/webhooks/discord.ts');

/**
 * tickets/074 — nome e telefone próprios do colaborador, contra o banco real:
 * quem cria grava (01), as leituras usam os do colaborador e só a própria
 * pessoa os muda (06).
 */
describe('Dados pessoais do colaborador (e2e)', () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let jwtService: JwtService;
  let userService: UserService;
  let userRepository: UserRepository;
  let geoService: GeoService;
  let partnerPrepCourseService: PartnerPrepCourseService;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
      providers: [EmailService, ConfigService],
    })
      .overrideProvider(DiscordWebhook)
      .useValue({ sendMessage: jest.fn() })
      .overrideProvider(FormService)
      .useValue({ createPartnerForm: jest.fn(), hasActiveForm: jest.fn() })
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .compile();

    app = createNestAppTest(moduleFixture);
    dataSource = moduleFixture.get(DataSource);
    jwtService = moduleFixture.get(JwtService);
    userService = moduleFixture.get(UserService);
    userRepository = moduleFixture.get(UserRepository);
    geoService = moduleFixture.get(GeoService);
    partnerPrepCourseService = moduleFixture.get(PartnerPrepCourseService);
    const geoRepository = moduleFixture.get(GeoRepository);

    jest
      .spyOn(geoService, 'create')
      .mockImplementation(async (dto) =>
        geoRepository.create(geoService['convertDtoToDomain'](dto)),
      );
    jest
      .spyOn(moduleFixture.get(LogGeoRepository), 'create')
      .mockImplementation(async () => ({}) as any);
    const email = moduleFixture.get(EmailService);
    jest.spyOn(email, 'sendCreateUser').mockImplementation(async () => {});
    jest.spyOn(email, 'sendEmailGeo').mockImplementation(async () => {});

    await app.init();
    await moduleFixture.get(RoleSeedService).seed();
    await moduleFixture.get(RoleUpdateAdminSeedService).seed();
  });

  afterAll(async () => {
    if (app) await app.close();
  }, 30000);

  const novoUsuario = async () => {
    const dto = CreateUserDtoInputFaker();
    await userService.create(dto);
    return userRepository.findOneBy({ email: dto.email });
  };

  const novoCursinho = async (representanteId: string) => {
    const geo = await geoService.create(CreateGeoDTOInputFaker());
    return partnerPrepCourseService.create(
      { geoId: geo.id, representative: representanteId },
      representanteId,
    );
  };

  /** Direto da tabela: o `phone` tem `select: false` na entidade. */
  const dadosDe = (userId: string) =>
    dataSource.query(
      `SELECT first_name, last_name, social_name, use_social_name, phone
         FROM collaborators WHERE user_id = ? ORDER BY created_at`,
      [userId],
    );

  const daConta = (u: User) => ({
    first_name: u.firstName,
    last_name: u.lastName,
    social_name: u.socialName ?? null,
    use_social_name: u.useSocialName ? 1 : 0,
    phone: u.phone,
  });

  const editarPerfil = async (userId: string, dados: object) => {
    const token = await jwtService.signAsync({ user: { id: userId } });
    return request(app.getHttpServer())
      .put('/user')
      .set({ Authorization: `Bearer ${token}` })
      .send(dados);
  };

  it('criar cursinho: o representante novo nasce colaborador com os dados da conta', async () => {
    const user = await novoUsuario();
    await userRepository.update(
      Object.assign(user, { socialName: 'Ana', useSocialName: true }),
    );

    await novoCursinho(user.id);

    expect(await dadosDe(user.id)).toEqual([
      expect.objectContaining({
        ...daConta(user),
        social_name: 'Ana',
        use_social_name: 1,
      }),
    ]);
  }, 30000);

  it('trocar o representante: o novo colaborador recebe os dados da conta', async () => {
    const [antigo, novo] = [await novoUsuario(), await novoUsuario()];
    const { id } = await novoCursinho(antigo.id);

    await partnerPrepCourseService.updateRepresentative(id, novo.id);

    expect(await dadosDe(novo.id)).toEqual([daConta(novo)]);
  }, 30000);

  it('⚠️ o telefone não sai na entidade crua, só com `addSelect`', async () => {
    const user = await novoUsuario();
    await novoCursinho(user.id);
    const repo = dataSource.getRepository(Collaborator);

    const cru = await repo.findOneBy({ user: { id: user.id } });
    expect(cru.firstName).toBe(user.firstName);
    expect(cru).not.toHaveProperty('phone');

    // ler sem o telefone e salvar não pode apagá-lo
    await repo.save(Object.assign(cru, { description: 'outra' }));
    const comTelefone = await repo
      .createQueryBuilder('c')
      .addSelect('c.phone')
      .where('c.id = :id', { id: cru.id })
      .getOne();
    expect(comTelefone.phone).toBe(user.phone);
  }, 30000);

  it('editar a conta não muda o colaborador (074/06: sem espelho)', async () => {
    const user = await novoUsuario();
    await novoCursinho(user.id);

    const r = await editarPerfil(user.id, {
      firstName: 'Novo',
      phone: '11900001111',
      socialName: 'Nina',
      useSocialName: true,
    });

    expect(r.status).toBe(200);
    expect((await userRepository.findOneBy({ id: user.id })).firstName).toBe(
      'Novo',
    );
    expect(await dadosDe(user.id)).toEqual([daConta(user)]);
  }, 30000);

  describe('leituras: sempre o nome do colaborador (074/06)', () => {
    const repo = () => app.get(CollaboratorRepository, { strict: false });
    const auth = async (userId: string) => ({
      Authorization: `Bearer ${await jwtService.signAsync({ user: { id: userId } })}`,
    });
    const get = async (userId: string, rota: string) => {
      const r = await request(app.getHttpServer())
        .get(rota)
        .set(await auth(userId));
      expect({ rota, status: r.status }).toEqual({ rota, status: 200 });
      return r.body;
    };
    /** Representante cuja conta diz "Conta Global" e o colaborador, "Nina Lima". */
    const cenario = async () => {
      const user = await novoUsuario();
      const { id: cursinhoId } = await novoCursinho(user.id);
      const admin = await dataSource
        .getRepository(Role)
        .findOneBy({ name: 'admin' });
      await atualizarComPerfil(userRepository, user, admin);
      await dataSource.query(
        `UPDATE users SET firstName = 'Conta', lastName = 'Global',
           phone = '11000000000' WHERE id = ?`,
        [user.id],
      );
      await dataSource.query(
        `UPDATE collaborators SET first_name = 'Ana', last_name = 'Lima',
           social_name = 'Nina', use_social_name = 1, phone = '11988887777'
         WHERE user_id = ?`,
        [user.id],
      );
      return { user, cursinhoId };
    };

    it('lista do gestor e "Quem Somos"', async () => {
      const { user, cursinhoId } = await cenario();

      const lista = await get(user.id, '/collaborator?page=1&limit=10');
      expect(lista.data[0].user).toMatchObject({
        id: user.id,
        name: 'Nina Lima',
        email: user.email,
        phone: '11988887777',
      });

      const publica = await get(
        user.id,
        `/collaborator/${cursinhoId}/prepCourse`,
      );
      expect(publica).toEqual([
        expect.objectContaining({ name: 'Nina Lima', actived: true }),
      ]);
      expect(JSON.stringify(publica)).not.toContain('11988887777');
    }, 30000);

    it('⚠️ trocar a descrição não devolve a conta do colaborador (nem o hash da senha)', async () => {
      const { user } = await cenario();
      const { id } = await dataSource
        .getRepository(Collaborator)
        .findOneBy({ user: { id: user.id } });
      const r = await request(app.getHttpServer())
        .patch(`/collaborator/${id}/description`)
        .set(await auth(user.id))
        .send({ description: 'Professora' });
      expect(r.status).toBe(200);
      expect(r.body).toEqual({ id, description: 'Professora' });
    }, 30000);

    it('⚠️ descrição só aceita texto: objeto não grava outras colunas', async () => {
      const { user } = await cenario();
      const outro = await cenario();
      const headers = await auth(user.id);
      const linha = async () =>
        (
          await dataSource.query(
            'SELECT * FROM collaborators WHERE user_id = ?',
            [user.id],
          )
        )[0];
      const antes = await linha();
      const trocar = (corpo: object) =>
        request(app.getHttpServer())
          .patch(`/collaborator/${antes.id}/description`)
          .set(headers)
          .send(corpo);

      for (const corpo of [
        {
          description: {
            actived: 1,
            first_name: 'Trocado',
            partner_prep_course_id: outro.cursinhoId,
          },
        },
        { description: ['a'] },
        { description: null },
        { description: 'x'.repeat(256) },
        {},
      ]) {
        await trocar(corpo).expect(400);
      }
      expect(await linha()).toEqual(antes);

      await trocar({ description: 'x'.repeat(255) }).expect(200);
      await trocar({ description: '' }).expect(200);
      expect((await linha()).description).toBe('');
    }, 30000);

    it('⚠️ mudar o nome durante o envio da foto: ficam os dois, o nome novo e a foto', async () => {
      const { user } = await cenario();
      const headers = await auth(user.id);
      // no prototype: o serviço de arquivos é instanciado por módulo
      const envio = jest
        .spyOn(S3Service.prototype, 'uploadFile')
        .mockImplementationOnce(async () => {
          await request(app.getHttpServer())
            .patch('/collaborator/me')
            .set(headers)
            .send({ firstName: 'Bia', lastName: 'Reis', phone: '11977776666' })
            .expect(200);
          return 'collaborators/nova.jpg';
        });
      const leitura = jest
        .spyOn(S3Service.prototype, 'getFile')
        .mockResolvedValue({ buffer: '', contentType: 'image/jpeg' } as never);
      try {
        await request(app.getHttpServer())
          .patch('/collaborator/photo')
          .set(headers)
          .attach('file', Buffer.from('x'), 'foto.jpg')
          .expect(200);
      } finally {
        envio.mockRestore();
        leitura.mockRestore();
      }
      const c = await dataSource
        .getRepository(Collaborator)
        .findOneBy({ user: { id: user.id } });
      expect(c).toMatchObject({
        firstName: 'Bia',
        lastName: 'Reis',
        useSocialName: false,
        photo: 'collaborators/nova.jpg',
      });
    }, 30000);

    it('convites: gestor no e-mail e em "por", e os logs do aceite e do cadastro', async () => {
      const { user, cursinhoId } = await cenario();
      const headers = await auth(user.id);
      const enviar = EmailService.prototype
        .sendConviteColaborador as unknown as jest.Mock;
      const funcao = await partnerPrepCourseService.createRole(
        { name: `Professor ${Date.now()}`, base: false } as any,
        user.id,
      );
      const convidar = async (email: string) => {
        enviar.mockClear();
        const { body } = await request(app.getHttpServer())
          .post('/convites-colaborador')
          .set(headers)
          .send({ email, roleIds: [funcao.id] })
          .expect(201);
        expect(body.convidadoPor).toBe('Nina Lima');
        expect(enviar.mock.calls[0][0].nomeGestor).toBe('Nina Lima');
        return body.id as string;
      };
      const logs = async (trecho: string) =>
        (
          await dataSource.query(
            `SELECT description FROM log_partner
              WHERE partner_id = ? AND description LIKE ?`,
            [cursinhoId, `%${trecho}%`],
          )
        ).map((l: { description: string }) => l.description);

      // quem já tem conta: o log usa o nome informado no aceite
      const convidada = await novoUsuario();
      const id = await convidar(convidada.email);
      enviar.mockClear();
      const reenviado = await request(app.getHttpServer())
        .post(`/convites-colaborador/${id}/reenviar`)
        .set(headers)
        .expect(201);
      expect(reenviado.body.convidadoPor).toBe('Nina Lima');
      const { nomeGestor, token } = enviar.mock.calls[0][0];
      expect(nomeGestor).toBe('Nina Lima');
      const trocado = await request(app.getHttpServer())
        .patch(`/convites-colaborador/${id}`)
        .set(headers)
        .send({ roleIds: [funcao.id] })
        .expect(200);
      expect(trocado.body.convidadoPor).toBe('Nina Lima');
      const lista = await get(user.id, '/convites-colaborador');
      expect(lista.map((c: any) => c.convidadoPor)).toEqual(['Nina Lima']);

      await request(app.getHttpServer())
        .post('/convites-colaborador/aceitar')
        .set(await auth(convidada.id))
        .send({
          token,
          dados: { firstName: 'Bia', lastName: 'Reis', phone: '11977776666' },
        })
        .expect(201);
      expect(await logs('aceitou o convite')).toEqual([
        expect.stringMatching(/^Bia Reis \(/),
      ]);

      // conta nova pelo convite: o nome social informado no cadastro
      const nova = { ...CreateUserDtoInputFaker(), socialName: 'Lua' };
      await convidar(nova.email);
      await request(app.getHttpServer())
        .post('/convites-colaborador/cadastrar')
        .send({ ...nova, token: enviar.mock.calls[0][0].token })
        .expect(201);
      expect(await logs('criou a conta pelo convite')).toEqual([
        expect.stringMatching(new RegExp(`^Lua ${nova.lastName} \\(`)),
      ]);
    }, 30000);

    it('log da troca de representante: nome do colaborador que já é do cursinho', async () => {
      const { cursinhoId } = await cenario();
      const novo = await novoUsuario();
      await inserirColaborador(dataSource, { userId: novo.id, cursinhoId });
      await partnerPrepCourseService.updateRepresentative(cursinhoId, novo.id);
      const linhas = await dataSource.query(
        `SELECT description FROM log_partner
          WHERE partner_id = ? AND description LIKE 'Representante alterado%'`,
        [cursinhoId],
      );
      expect(linhas).toEqual([
        {
          description: `Representante alterado para Colaborador Teste (${novo.email})`,
        },
      ]);
    }, 30000);

    it('representante: detalhe e lista de cursinhos', async () => {
      const { cursinhoId } = await cenario();

      const detalhe = await partnerPrepCourseService.getOneById(cursinhoId);
      expect(detalhe.representative).toMatchObject({
        name: 'Nina Lima',
        phone: '11988887777',
      });
      const lista = await partnerPrepCourseService.getAll(1, 1000);
      expect(
        lista.data.find((c) => c.id === cursinhoId).representative,
      ).toMatchObject({ name: 'Nina Lima', phone: '11988887777' });
    }, 30000);

    it('⚠️ representante sem nome social aparece com o nome civil, nunca "null"', async () => {
      const { user, cursinhoId } = await cenario();
      const nome = async () =>
        (await partnerPrepCourseService.getOneById(cursinhoId)).representative
          .name;
      for (const usa of [0, 1]) {
        await dataSource.query(
          `UPDATE collaborators SET social_name = NULL, use_social_name = ?
            WHERE user_id = ?`,
          [usa, user.id],
        );
        expect(await nome()).toBe('Ana Lima');
      }
    }, 30000);

    it('quem saiu e voltou: vale a linha atual, uma vez só; ex-membro mantém o nome', async () => {
      const { user, cursinhoId } = await cenario();
      const nome = async () =>
        (await repo().nomesNoCursinho([user.id], cursinhoId)).get(user.id);

      await dataSource
        .getRepository(Collaborator)
        .softDelete({ user: { id: user.id } });
      expect(await nome()).toBe('Nina Lima');

      // saída mais antiga que a atual: não pode ganhar
      await inserirColaborador(dataSource, {
        userId: user.id,
        cursinhoId,
        excluidoEm: new Date('2020-01-01'),
      });
      expect(await nome()).toBe('Nina Lima');

      await inserirColaborador(dataSource, { userId: user.id, cursinhoId });
      expect(await nome()).toBe('Colaborador Teste');

      const lista = await partnerPrepCourseService.getAll(1, 1000);
      expect(lista.data.filter((c) => c.id === cursinhoId)).toHaveLength(1);
    }, 30000);

    it('quem nunca foi colaborador daquele cursinho fica com o nome da conta', async () => {
      const a = await cenario();
      const b = await cenario();
      const contatoDe = await repo().contatosNosCursinhos([
        { userId: a.user.id, cursinhoId: b.cursinhoId },
        { userId: b.user.id, cursinhoId: b.cursinhoId },
      ]);
      expect(contatoDe(a.user.id, b.cursinhoId)).toEqual({
        name: 'Conta Global',
        phone: '11000000000',
      });
      expect(contatoDe(b.user.id, b.cursinhoId).name).toBe('Nina Lima');
      expect(contatoDe('nao-existe', b.cursinhoId)).toBeNull();
    }, 30000);

    it('quem excluiu, na lista de ex-membros', async () => {
      const { user, cursinhoId } = await cenario();
      const ex = await novoUsuario();
      const id = await inserirColaborador(dataSource, {
        userId: ex.id,
        cursinhoId,
        ativo: false,
        excluidoEm: new Date(),
      });
      await dataSource.query(
        'UPDATE collaborators SET excluded_by_id = ? WHERE id = ?',
        [user.id, id],
      );
      const { data } = await get(
        user.id,
        '/collaborator/ex-membros?page=1&limit=10',
      );
      expect(data).toEqual([
        expect.objectContaining({
          nome: 'Colaborador Teste',
          excluidoPor: 'Nina Lima',
        }),
      ]);
    }, 30000);
  });

  describe('PATCH /collaborator/me (074/06)', () => {
    const dados = {
      firstName: ' Ana ',
      lastName: 'Lima',
      socialName: 'Nina',
      useSocialName: true,
      phone: '(11) 98888-7777',
    };
    const editar = async (userId: string, corpo: object) =>
      request(app.getHttpServer())
        .patch('/collaborator/me')
        .set({
          Authorization: `Bearer ${await jwtService.signAsync({ user: { id: userId } })}`,
        })
        .send(corpo);
    const auditoria = (userId: string) =>
      dataSource.query(
        `SELECT a.changes, a.updated_by AS por FROM audit_logs a
           JOIN collaborators c ON c.id = a.entity_id
          WHERE a.entity_type = 'Collaborator' AND c.user_id = ?`,
        [userId],
      );

    it('muda só o próprio colaborador, não a conta, e audita com o telefone mascarado', async () => {
      const [user, outro] = [await novoUsuario(), await novoUsuario()];
      await novoCursinho(user.id);
      await novoCursinho(outro.id);

      const r = await editar(user.id, dados);

      expect(r.status).toBe(200);
      expect(r.body).toEqual({
        firstName: 'Ana',
        lastName: 'Lima',
        socialName: 'Nina',
        useSocialName: true,
        phone: '11988887777',
      });
      expect(await dadosDe(user.id)).toEqual([
        {
          first_name: 'Ana',
          last_name: 'Lima',
          social_name: 'Nina',
          use_social_name: 1,
          phone: '11988887777',
        },
      ]);
      expect(await dadosDe(outro.id)).toEqual([daConta(outro)]);
      const conta = await userRepository.findOneBy({ id: user.id });
      expect(daConta(conta)).toEqual(daConta(user));

      const [log, ...resto] = await auditoria(user.id);
      expect(resto).toHaveLength(0);
      expect(log.por).toBe(user.id);
      const texto = JSON.stringify(log.changes);
      expect(texto).toContain('(11) *****-7777');
      expect(texto).not.toContain('11988887777');
      expect(texto).not.toContain(user.phone);

      // salvar de novo sem mudar nada não audita
      expect((await editar(user.id, dados)).status).toBe(200);
      expect(await auditoria(user.id)).toHaveLength(1);
    }, 30000);

    it('dados inválidos: 400, sem gravar', async () => {
      const user = await novoUsuario();
      await novoCursinho(user.id);
      for (const errado of [
        { firstName: '  ' },
        { phone: '123' },
        { socialName: '', useSocialName: true },
      ]) {
        const r = await editar(user.id, { ...dados, ...errado });
        expect(r.status).toBe(400);
      }
      expect(await dadosDe(user.id)).toEqual([daConta(user)]);
    }, 30000);

    it('⚠️ inativo, ex-membro e quem não é colaborador: 403', async () => {
      const [inativo, ex, ninguem] = [
        await novoUsuario(),
        await novoUsuario(),
        await novoUsuario(),
      ];
      await novoCursinho(inativo.id);
      await novoCursinho(ex.id);
      const repo = dataSource.getRepository(Collaborator);
      await repo.update({ user: { id: inativo.id } }, { actived: false });
      await repo.softDelete({ user: { id: ex.id } });

      for (const u of [inativo, ex, ninguem]) {
        expect((await editar(u.id, dados)).status).toBe(403);
      }
      expect(await dadosDe(inativo.id)).toEqual([daConta(inativo)]);
      expect(await dadosDe(ex.id)).toEqual([daConta(ex)]);
    }, 30000);
  });
});
