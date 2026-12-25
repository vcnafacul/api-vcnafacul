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
import { User } from 'src/modules/user/user.entity';
import { UserRepository } from 'src/modules/user/user.repository';
import { UserService } from 'src/modules/user/user.service';
import { FormService } from 'src/modules/vcnafacul-form/form/form.service';
import { EmailService } from 'src/shared/services/email/email.service';
import { DiscordWebhook } from 'src/shared/services/webhooks/discord';
import * as request from 'supertest';
import { DataSource } from 'typeorm';
import { copiarDadosPessoais } from '../scripts/colaborador-copiar-dados-pessoais';
import { CreateGeoDTOInputFaker } from './faker/create-geo.dto.input.faker';
import { CreateUserDtoInputFaker } from './faker/create-user.dto.input.faker';
import { createNestAppTest } from './utils/createNestAppTest';

jest.mock('src/shared/services/email/email.service');
jest.mock('src/shared/services/blob/blob-service.ts');
jest.mock('src/shared/services/webhooks/discord.ts');

/**
 * tickets/074, card 01 — nome e telefone próprios do colaborador, contra o banco
 * real: quem cria grava, o script preenche os antigos e o `PUT /user` espelha.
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

  /** Volta o colaborador ao estado de antes da série: sem dados próprios. */
  const esquecer = (userId: string) =>
    dataSource.query(
      `UPDATE collaborators SET first_name = NULL, last_name = NULL,
         social_name = NULL, use_social_name = 0, phone = NULL
       WHERE user_id = ?`,
      [userId],
    );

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

  describe('espelho do PUT /user', () => {
    it('editar o perfil muda também o colaborador', async () => {
      const user = await novoUsuario();
      await novoCursinho(user.id);

      const r = await editarPerfil(user.id, {
        firstName: 'Novo',
        phone: '11900001111',
        socialName: 'Nina',
        useSocialName: true,
      });

      expect(r.status).toBe(200);
      expect(await dadosDe(user.id)).toEqual([
        {
          first_name: 'Novo',
          last_name: user.lastName,
          social_name: 'Nina',
          use_social_name: 1,
          phone: '11900001111',
        },
      ]);
    }, 30000);

    it('não toca em outro colaborador nem no ex-membro', async () => {
      const [user, outro] = [await novoUsuario(), await novoUsuario()];
      await novoCursinho(user.id);
      await novoCursinho(outro.id);
      await dataSource
        .getRepository(Collaborator)
        .softDelete({ user: { id: user.id } });

      const r = await editarPerfil(user.id, {
        firstName: 'Novo',
        useSocialName: false,
      });

      expect(r.status).toBe(200);
      expect(await dadosDe(user.id)).toEqual([daConta(user)]);
      expect(await dadosDe(outro.id)).toEqual([daConta(outro)]);
    }, 30000);

    it('⚠️ se gravar a conta falha, o colaborador também não muda', async () => {
      const user = await novoUsuario();
      await novoCursinho(user.id);

      const r = await editarPerfil(user.id, {
        firstName: 'Novo',
        useSocialName: false,
        city: 'x'.repeat(300), // maior que a coluna
      });

      expect(r.status).toBe(500);
      expect(await dadosDe(user.id)).toEqual([daConta(user)]);
    }, 30000);

    it('⚠️ se o espelho falha, a conta volta ao que era', async () => {
      const user = await novoUsuario();
      await novoCursinho(user.id);
      // no prototype: o repositório é provider de mais de um módulo
      const espelho = jest
        .spyOn(CollaboratorRepository.prototype, 'espelharDadosDoUsuario')
        .mockRejectedValueOnce(new Error('falhou no meio'));
      try {
        const r = await editarPerfil(user.id, {
          firstName: 'Novo',
          useSocialName: false,
        });
        expect(r.status).toBe(500);
        expect(espelho).toHaveBeenCalledTimes(1);
      } finally {
        espelho.mockRestore();
      }

      const conta = await userRepository.findOneBy({ id: user.id });
      expect(conta.firstName).toBe(user.firstName);
      expect(await dadosDe(user.id)).toEqual([daConta(user)]);
    }, 30000);

    it('quem não é colaborador edita o perfil normalmente', async () => {
      const user = await novoUsuario();
      const r = await editarPerfil(user.id, {
        firstName: 'Novo',
        useSocialName: false,
      });
      expect(r.status).toBe(200);
      expect(await dadosDe(user.id)).toEqual([]);
    }, 30000);
  });

  /*
   * O script só tem trabalho antes do NOT NULL (074/05): aqui as colunas voltam
   * a aceitar nulo. Sai com ele no card 06.
   */
  describe('script colaborador:copiar-dados-pessoais', () => {
    const colunas = async (nulo: 'NULL' | 'NOT NULL') => {
      for (const c of ['first_name', 'last_name', 'phone']) {
        await dataSource.query(
          `ALTER TABLE collaborators MODIFY ${c} varchar(255) ${nulo}`,
        );
      }
    };
    beforeAll(() => colunas('NULL'));
    afterAll(() => colunas('NOT NULL'));

    it('dry-run não grava; --apply copia em lotes, com ex-membro; rodar de novo copia 0', async () => {
      // o script olha a tabela inteira: zera o que outras suítes deixaram
      const base = await copiarDadosPessoais(dataSource, { aplicar: true });
      const sobra = base.pendentesDepois;
      const users = [
        await novoUsuario(),
        await novoUsuario(),
        await novoUsuario(),
      ];
      // usa nome social, mas ele está vazio: não pode ficar ligado
      await userRepository.update(
        Object.assign(users[1], { socialName: ' ', useSocialName: true }),
      );
      for (const u of users) {
        await novoCursinho(u.id);
        await esquecer(u.id);
      }
      await dataSource
        .getRepository(Collaborator)
        .softDelete({ user: { id: users[2].id } });

      const seco = await copiarDadosPessoais(dataSource, { aplicar: false });
      expect(seco).toMatchObject({
        pendentesAntes: sobra + 3,
        copiados: 0,
      });
      expect((await dadosDe(users[0].id))[0].first_name).toBeNull();

      const r = await copiarDadosPessoais(dataSource, {
        aplicar: true,
        lote: 2,
      });
      expect(r).toMatchObject({
        pendentesAntes: sobra + 3,
        semUsuario: base.semUsuario,
        copiados: 3,
        pendentesDepois: sobra,
      });
      expect(await dadosDe(users[0].id)).toEqual([daConta(users[0])]);
      expect(await dadosDe(users[1].id)).toEqual([
        { ...daConta(users[1]), social_name: null, use_social_name: 0 },
      ]);
      expect(await dadosDe(users[2].id)).toEqual([daConta(users[2])]);

      expect(
        await copiarDadosPessoais(dataSource, { aplicar: true }),
      ).toMatchObject({ pendentesAntes: sobra, copiados: 0 });
    }, 60000);

    it('conta com telefone vazio aparece no relatório, antes e depois de copiar', async () => {
      const antes = await copiarDadosPessoais(dataSource, { aplicar: false });
      const user = await novoUsuario();
      await userRepository.update(Object.assign(user, { phone: '' }));
      await novoCursinho(user.id);
      await esquecer(user.id);

      const r = await copiarDadosPessoais(dataSource, { aplicar: true });
      expect(r.comDadoVazio).toBe(antes.comDadoVazio + 1);
      const depois = await copiarDadosPessoais(dataSource, { aplicar: false });
      expect(depois.comDadoVazio).toBe(antes.comDadoVazio + 1);
    }, 30000);
  });
});
