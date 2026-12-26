import { EntityManager } from 'typeorm';
import {
  conferirListaDePerfis,
  gravarPerfisNoEscopo,
} from 'src/modules/user/perfis';
import {
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { StatusLogGeo } from 'src/modules/geo/enum/status-log-geo';
import { LogGeo } from 'src/modules/geo/log-geo/log-geo.entity';
import { CreateRoleDtoInput } from 'src/modules/role/dto/create-role.dto';
import { UpdateRoleDtoInput } from 'src/modules/role/dto/update.role.dto';
import { Role } from 'src/modules/role/role.entity';
import { RoleService } from 'src/modules/role/role.service';
import { User } from 'src/modules/user/user.entity';
import { UserService } from 'src/modules/user/user.service';
import { BaseService } from 'src/shared/modules/base/base.service';
import { GetAllOutput } from 'src/shared/modules/base/interfaces/get-all.output';
import { CacheService } from 'src/shared/modules/cache/cache.service';
import { EnvService } from 'src/shared/modules/env/env.service';
import { BlobService } from 'src/shared/services/blob/blob-service';
import { EmailService } from 'src/shared/services/email/email.service';
import { FormService } from 'src/modules/vcnafacul-form/form/form.service';
import { createThumbnail } from 'src/utils/createThumbnail';
import { DataSource } from 'typeorm';
import { Collaborator } from '../collaborator/collaborator.entity';
import {
  dadosPessoaisDoUsuario,
  nomeDoColaborador,
} from '../collaborator/dados-pessoais';
import { CollaboratorRepository } from '../collaborator/collaborator.repository';
import { PartnerPrepCourseDtoInput } from './dtos/create-partner-prep-course.input.dto';
import {
  PrepCourseDtoOutput,
  PrepCourseRepresentativeDtoOutput,
} from './dtos/get-all-prep-course.dto.outoput';
import { GetOnePrepCourseByIdDtoOutput } from './dtos/get-one-prep-course-by-id.dto.output';
import { LogPartner } from './log-partner/log-partner.entity';
import { LogPartnerRepository } from './log-partner/log-partner.repository';
import { PartnerPrepCourse } from './partner-prep-course.entity';
import { PartnerPrepCourseRepository } from './partner-prep-course.repository';
import { cancelOpenInvites } from './representative/representative-change';
import { RepresentativeService } from './representative/representative.service';
import { RepresentativeInviteDtoOutput } from './representative/dtos/representative-invite.output.dto';
import { createTermOfUse } from './utils/create-term-of-use';
import {
  motivosParaNaoAtribuir,
  SituacaoDaAtribuicao,
  TEXTO_DO_MOTIVO,
} from './atribuicao-de-funcao';
import {
  camposDeProjetoAcimaDaBase,
  comCamposDeProjetoDaBase,
  ehPerfilBaseDaPlataforma,
  textoDePermissaoDeProjeto,
} from './permissoes-do-cursinho';
import { tem } from 'src/modules/role/permissoes-efetivas';
import { Permissions } from 'src/modules/role/permissions/permissions';

@Injectable()
export class PartnerPrepCourseService extends BaseService<PartnerPrepCourse> {
  constructor(
    private readonly repository: PartnerPrepCourseRepository,
    private readonly userService: UserService,
    private readonly emailService: EmailService,
    private readonly collaboratorRepository: CollaboratorRepository,
    private readonly logPartnerRepository: LogPartnerRepository,
    private readonly roleService: RoleService,
    @Inject('BlobService') private readonly blobService: BlobService,
    @InjectDataSource()
    private dataSource: DataSource,
    private envService: EnvService,
    private readonly cache: CacheService,
    private readonly formService: FormService,
    private readonly representatives: RepresentativeService,
  ) {
    super(repository);
  }

  private readonly logger = new Logger(PartnerPrepCourseService.name);

  async create(
    dto: PartnerPrepCourseDtoInput,
    userId: string,
  ): Promise<PrepCourseDtoOutput | null | undefined> {
    if (!dto.representativeEmail === !dto.representative) {
      throw new HttpException(
        'Informe o email do representante.',
        HttpStatus.BAD_REQUEST,
      );
    }
    const user = await this.userService.findOneBy({ id: userId });

    const existingCourse = await this.repository.findOneBy({
      geoId: dto.geoId,
    });
    if (existingCourse) {
      throw new HttpException(
        'Cursinho parceiro já existe',
        HttpStatus.CONFLICT,
      );
    }

    let convite: RepresentativeInviteDtoOutput | null = null;
    let partnerPrepCourse: PartnerPrepCourse;
    if (dto.representativeEmail) {
      ({ partnerPrepCourse, convite } = await this.criarComConvite(dto, user));
    } else {
      partnerPrepCourse = await this.criarComRepresentante(dto, user);
    }
    // Cria form do parceiro no vcnafacul-form (best-effort, não bloqueia criação do cursinho)
    if (partnerPrepCourse) {
      try {
        await this.formService.createPartnerForm(partnerPrepCourse.id);
      } catch (error) {
        this.logger.warn(
          `Falha ao criar form para parceiro ${partnerPrepCourse.id}: ${error.message}`,
        );
      }
    }
    if (partnerPrepCourse) {
      const newPrep = await this.repository.findOneByIdRes(
        partnerPrepCourse.id,
      );
      const contagem = (
        await this.repository.contagensPorCursinho([newPrep.id])
      ).get(newPrep.id);
      const representanteDe = await this.representantesDe([newPrep]);
      return {
        id: newPrep.id,
        geo: {
          id: newPrep.geo.id,
          name: newPrep.geo.name,
          category: newPrep.geo.category,
          street: newPrep.geo.street,
          number: newPrep.geo.number,
          complement: newPrep.geo.complement,
          neighborhood: newPrep.geo.neighborhood,
          city: newPrep.geo.city,
          state: newPrep.geo.state,
          phone: newPrep.geo.phone,
        },
        representative: representanteDe(newPrep),
        representativeInvite: convite,
        logo: newPrep.logo,
        agreement: newPrep.partnershipAgreement,
        thumbnail: newPrep.thumbnail
          ? `data:image/webp;base64,${newPrep.thumbnail.toString('base64')}`
          : null,
        numberStudents: contagem.numberStudents,
        numberMembers: contagem.numberMembers,
        createdAt: newPrep.createdAt,
        updatedAt: newPrep.updatedAt,
      } as unknown as PrepCourseDtoOutput;
    }
    return null;
  }

  /**
   * tickets/075 02: o cursinho nasce sem representante e sem colaborador, com o
   * convite pendente. As recusas vêm antes de gravar; o email, depois.
   */
  private async criarComConvite(
    dto: PartnerPrepCourseDtoInput,
    user: User,
  ): Promise<{
    partnerPrepCourse: PartnerPrepCourse;
    convite: RepresentativeInviteDtoOutput;
  }> {
    const preparado = await this.representatives.prepareInvite(
      dto.representativeEmail,
      dto.roleIds,
      null,
    );
    const { cursinhoId, invite, token } =
      await this.representatives.saveTranslatingRace(() =>
        this.dataSource.transaction(async (manager) => {
          const novo = new PartnerPrepCourse();
          novo.geoId = dto.geoId;
          await manager.getRepository(PartnerPrepCourse).save(novo);
          await registrarCriacaoNoMapa(manager, novo, user);
          return {
            cursinhoId: novo.id,
            ...(await this.representatives.saveInvite(
              manager,
              novo.id,
              user.id,
              preparado,
            )),
          };
        }),
      );
    const partnerPrepCourse = await this.repository.findOneById(cursinhoId);
    return {
      partnerPrepCourse,
      convite: await this.representatives.announce(
        invite,
        token,
        preparado.user,
        partnerPrepCourse,
      ),
    };
  }

  /** O caminho antigo: a conta vira representante na hora. Sai no 075/04. */
  private async criarComRepresentante(
    dto: PartnerPrepCourseDtoInput,
    user: User,
  ): Promise<PartnerPrepCourse> {
    let partnerPrepCourse: PartnerPrepCourse = null;
    const futureRepresentative = await this.userService.findOneBy({
      id: dto.representative,
    });
    if (!futureRepresentative) {
      throw new HttpException(
        'Representante nao encontrado',
        HttpStatus.BAD_REQUEST,
      );
    }

    // Verificar se o usuário já é representante de outro cursinho
    const existingRepresentative = await this.repository.findOneBy({
      representative: { id: futureRepresentative.id },
    });
    if (existingRepresentative && !dto.force) {
      throw new HttpException(
        'Usuário já é representante de outro cursinho',
        HttpStatus.CONFLICT,
      );
    }

    // Verificar se o colaborador já está associado a outro cursinho
    const existingCollaborador =
      await this.collaboratorRepository.findAnyByUserId(
        futureRepresentative.id,
      );
    recusarRepresentanteInativo(existingCollaborador);
    if (
      existingCollaborador &&
      existingCollaborador.partnerPrepCourse &&
      !dto.force
    ) {
      throw new HttpException(
        'Representante já cadastrado como colaborador em outro cursinho',
        HttpStatus.CONFLICT,
      );
    }
    try {
      await this.dataSource.transaction(async (manager) => {
        await tirarFuncoesDoCursinhoAntigo(
          manager,
          futureRepresentative.id,
          existingCollaborador,
        );
        // Criar o cursinho primeiro
        partnerPrepCourse = new PartnerPrepCourse();
        partnerPrepCourse.geoId = dto.geoId;
        partnerPrepCourse.representative = futureRepresentative;

        // Salvar o cursinho primeiro
        await manager.getRepository(PartnerPrepCourse).save(partnerPrepCourse);

        // Depois, lidar com o colaborador
        if (!existingCollaborador) {
          const collaborator = new Collaborator();
          collaborator.user = futureRepresentative;
          Object.assign(
            collaborator,
            dadosPessoaisDoUsuario(futureRepresentative),
          );
          collaborator.description = 'Representante Cursinho';
          collaborator.partnerPrepCourse = {
            id: partnerPrepCourse.id,
          } as PartnerPrepCourse;
          await manager.getRepository(Collaborator).save(collaborator);
        } else {
          // Atualizar colaborador existente para associar ao novo cursinho
          await manager
            .getRepository(Collaborator)
            .update(existingCollaborador.id, {
              partnerPrepCourse: { id: partnerPrepCourse.id },
              description: 'Representante Cursinho',
            });
        }
        await registrarCriacaoNoMapa(manager, partnerPrepCourse, user);
      });
    } catch (error) {
      throw new HttpException(
        `Erro ao criar cursinho parceiro: ${error.message}`,
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
    return partnerPrepCourse;
  }

  async updateLogo(id: string, file: Express.Multer.File) {
    const partnerPrepCourse = await this.repository.findOneBy({ id });
    if (!partnerPrepCourse) {
      throw new HttpException('Cursinho não encontrado', HttpStatus.NOT_FOUND);
    }
    const logoKey = await this.blobService.uploadFile(
      file,
      this.envService.get('BUCKET_PARTNERSHIP_DOC'),
    );
    partnerPrepCourse.logo = logoKey;
    const thumbnail = await createThumbnail(file.buffer);
    partnerPrepCourse.thumbnail = thumbnail;
    await this.repository.update(partnerPrepCourse);

    const logPartner = new LogPartner();
    logPartner.partnerId = id;
    logPartner.description = 'Logo do cursinho atualizado';
    await this.logPartnerRepository.create(logPartner);

    return `data:image/webp;base64,${thumbnail.toString('base64')}`;
  }

  async getLogo(id: string) {
    const partnerPrepCourse = await this.repository.findOneBy({ id });
    if (!partnerPrepCourse) {
      throw new HttpException('Cursinho não encontrado', HttpStatus.NOT_FOUND);
    }
    // cache - logo único por dia para o mesmo id
    const cachedLogo = await this.cache.wrap<{
      buffer: string;
      contentType: string;
    }>(
      `partner:logo:${id}`,
      async () =>
        await this.blobService.getFile(
          partnerPrepCourse.logo,
          this.envService.get('BUCKET_PARTNERSHIP_DOC'),
        ),
      60 * 60 * 24 * 1000, // 1 dia em milissegundos
    );
    return cachedLogo;
  }

  async updateAgreement(id: string, file: Express.Multer.File) {
    const partnerPrepCourse = await this.repository.findOneBy({ id });
    if (!partnerPrepCourse) {
      throw new HttpException('Cursinho não encontrado', HttpStatus.NOT_FOUND);
    }
    const agreementKey = await this.blobService.uploadFile(
      file,
      this.envService.get('BUCKET_PARTNERSHIP_DOC'),
    );
    partnerPrepCourse.partnershipAgreement = agreementKey;
    await this.repository.update(partnerPrepCourse);

    const logPartner = new LogPartner();
    logPartner.partnerId = id;
    logPartner.description = 'Termo de parceria atualizado';
    await this.logPartnerRepository.create(logPartner);

    return agreementKey;
  }

  async getAgreement(id: string) {
    const partnerPrepCourse = await this.repository.findOneBy({ id });
    if (!partnerPrepCourse) {
      throw new HttpException('Cursinho não encontrado', HttpStatus.NOT_FOUND);
    }
    const ag = await this.blobService.getFile(
      partnerPrepCourse.partnershipAgreement,
      this.envService.get('BUCKET_PARTNERSHIP_DOC'),
    );
    return ag;
  }

  async getAll(
    page: number,
    limit: number,
  ): Promise<GetAllOutput<PrepCourseDtoOutput>> {
    const prepCourses = await this.repository.findAllBy({
      page: page,
      limit: limit,
    });
    const contagens = await this.repository.contagensPorCursinho(
      prepCourses.data.map((i) => i.id),
    );
    const [representanteDe, convites] = await Promise.all([
      this.representantesDe(prepCourses.data),
      this.representatives.openInvites(prepCourses.data.map((i) => i.id)),
    ]);
    return {
      data: prepCourses.data.map((i) =>
        Object.assign(new PrepCourseDtoOutput(), {
          id: i.id,
          geo: {
            id: i.geo.id,
            name: i.geo.name,
            category: i.geo.category,
            street: i.geo.street,
            number: i.geo.number,
            complement: i.geo.complement,
            neighborhood: i.geo.neighborhood,
            city: i.geo.city,
            state: i.geo.state,
            phone: i.geo.phone,
          },
          representative: representanteDe(i),
          representativeInvite: convites.get(i.id) ?? null,
          logo: i.logo,
          agreement: i.partnershipAgreement,
          thumbnail: i.thumbnail
            ? `data:image/webp;base64,${i.thumbnail.toString('base64')}`
            : null,
          numberStudents: contagens.get(i.id).numberStudents,
          numberMembers: contagens.get(i.id).numberMembers,
          createdAt: i.createdAt,
          updatedAt: i.updatedAt,
        }),
      ),
      page: prepCourses.page,
      limit: prepCourses.limit,
      totalItems: prepCourses.totalItems,
    };
  }

  async getOneById(id: string): Promise<GetOnePrepCourseByIdDtoOutput> {
    const prepCourses = await this.repository.findOneById(id);
    const contagem = (await this.repository.contagensPorCursinho([id])).get(id);
    const [representanteDe, convites] = await Promise.all([
      this.representantesDe([prepCourses]),
      this.representatives.openInvites([id]),
    ]);
    return Object.assign(new GetOnePrepCourseByIdDtoOutput(), {
      id: prepCourses.id,
      geo: prepCourses.geo,
      representative: representanteDe(prepCourses),
      representativeInvite: convites.get(id) ?? null,
      partnershipAgreement: prepCourses.partnershipAgreement,
      logo: prepCourses.logo,
      numberMembers: contagem.numberMembers,
      numberStudents: contagem.numberStudents,
      createdAt: prepCourses.createdAt,
      updatedAt: prepCourses.updatedAt,
    });
  }

  /**
   * O representante de cada cursinho, ou `null` se não houver (tickets/075 01).
   * Nome e telefone são os de colaborador do próprio cursinho (tickets/074 06).
   */
  private async representantesDe(
    cursinhos: PartnerPrepCourse[],
  ): Promise<
    (c: PartnerPrepCourse) => PrepCourseRepresentativeDtoOutput | null
  > {
    const pares = cursinhos
      .filter((c) => c.representative)
      .map((c) => ({ userId: c.representative.id, cursinhoId: c.id }));
    const [contatoDe, vinculoDe] = await Promise.all([
      this.collaboratorRepository.contatosNosCursinhos(pares),
      this.collaboratorRepository.vinculosAtivosNosCursinhos(pares),
    ]);
    return (c) => {
      if (!c.representative) return null;
      const contato = contatoDe(c.representative.id, c.id);
      return {
        id: c.representative.id,
        name: contato?.name,
        email: c.representative.email,
        phone: contato?.phone,
        collaboratorId: vinculoDe(c.representative.id, c.id),
      };
    };
  }

  async update(entity: PartnerPrepCourse): Promise<void> {
    await this.repository.update(entity);
  }

  async getByUserId(userId: string): Promise<PartnerPrepCourse> {
    let parnetPrepCourse = null;
    parnetPrepCourse = await this.repository.findOneByUserId(userId);
    if (!parnetPrepCourse) {
      throw new HttpException(
        'Cursinho parceiro não encontrado',
        HttpStatus.NOT_FOUND,
      );
    }
    return parnetPrepCourse;
  }

  async getBaseRoles(userId: string): Promise<Role[]> {
    const partnerPrepCourse = await this.repository.findOneByUserId(userId);
    if (!partnerPrepCourse) {
      throw new HttpException('Cursinho não encontrado', HttpStatus.NOT_FOUND);
    }
    const roles = await this.roleService.findAllBy({
      page: 1,
      limit: 1000,
      where: {
        base: true,
      },
    });
    return roles.data;
  }

  async createRole(dto: CreateRoleDtoInput, userId: string) {
    const partnerPrepCourse = await this.repository.findOneByUserId(userId);
    if (!partnerPrepCourse) {
      throw new HttpException('Cursinho não encontrado', HttpStatus.NOT_FOUND);
    }
    // tickets/023, card 00: permissão de projeto só herdada de um perfil base.
    let base: Role | null = null;
    if (dto.roleBase) {
      base = await this.roleService.findOneByIdWithPartner(dto.roleBase);
      if (!ehPerfilBaseDaPlataforma(base)) {
        throw new HttpException(
          'Perfil base inválido: escolha um dos perfis base da plataforma.',
          HttpStatus.BAD_REQUEST,
        );
      }
    }
    const acima = camposDeProjetoAcimaDaBase(dto, base);
    if (acima.length) {
      throw new HttpException(
        textoDePermissaoDeProjeto(acima),
        HttpStatus.BAD_REQUEST,
      );
    }
    const role = await this.roleService.create(
      comCamposDeProjetoDaBase(dto, base),
      partnerPrepCourse,
    );

    const logPartner = new LogPartner();
    logPartner.partnerId = partnerPrepCourse.id;
    logPartner.description = `Cargo "${dto.name}" criado`;
    await this.logPartnerRepository.create(logPartner);

    return role;
  }

  async getRoles(userId: string): Promise<Role[]> {
    const partnerPrepCourse = await this.repository.findOneByUserId(userId);
    if (!partnerPrepCourse) {
      throw new HttpException('Cursinho não encontrado', HttpStatus.NOT_FOUND);
    }
    const roles = await this.roleService.findAllBy({
      page: 1,
      limit: 1000,
      where: {
        partnerPrepCourse,
      },
    });
    return roles.data;
  }

  /**
   * As funções que quem pede pode atribuir (card 02 de
   * `convite-de-colaborador`).
   *
   * ⚠️ **Filtrada no servidor**: quem não é admin do cursinho não recebe as
   * funções com `gerenciarPermissoesCursinho` — não basta esconder no client.
   * Mesmo formato do `getRoles`, para a tela não mudar.
   */
  async getRolesAtribuiveis(quemPedeId: string): Promise<Role[]> {
    const roles = await this.getRoles(quemPedeId);
    const quemPede = await this.userService.findOneBy({ id: quemPedeId });
    if (tem(quemPede?.roles, Permissions.gerenciarPermissoesCursinho))
      return roles;
    return roles.filter((r) => !r.gerenciarPermissoesCursinho);
  }

  /**
   * Troca a função de um colaborador do cursinho (card 02 de
   * `convite-de-colaborador`) — as regras em `atribuicao-de-funcao.ts`.
   *
   * ⚠️ **Substitui o `PATCH user/updateRole` no contexto do cursinho.** Aquele
   * não conferia cursinho nem função: o gestor dava qualquer função a qualquer
   * usuário. Ele fica só para o admin da plataforma (`alterarPermissao`).
   */
  async atribuirFuncao(
    quemPedeId: string,
    alvoUserId: string,
    roleIds: string[],
  ): Promise<{ roles: { id: string; name: string }[] }> {
    const quemPede = await this.userService.findOneBy({ id: quemPedeId });
    // tickets/077 04: a administração do projeto age no cursinho do alvo, sem
    // precisar ser colaboradora dele. Se o alvo também tem vínculo com o
    // cursinho dela, vale esse: é o que a tela mostra.
    const quemPedeEhDaPlataforma = tem(
      quemPede?.roles,
      Permissions.alterarPermissao,
    );
    let cursinho = await this.repository.findOneByUserId(quemPedeId);
    if (
      quemPedeEhDaPlataforma &&
      !(
        cursinho &&
        (await this.collaboratorRepository.findOneByUserIdAndPrepCourse(
          alvoUserId,
          cursinho.id,
        ))
      )
    ) {
      const doAlvo =
        await this.collaboratorRepository.findAnyByUserId(alvoUserId);
      cursinho = doAlvo?.partnerPrepCourse ?? cursinho;
    }
    if (!cursinho) {
      throw new HttpException('Cursinho não encontrado', HttpStatus.NOT_FOUND);
    }
    conferirListaDePerfis(roleIds);
    const [colaborador, alvo, funcoes, representanteId] = await Promise.all([
      this.collaboratorRepository.findOneByUserIdAndPrepCourse(
        alvoUserId,
        cursinho.id,
      ),
      this.userService.findOneBy({ id: alvoUserId }),
      this.userService.perfisPedidos(roleIds),
      this.collaboratorRepository.representanteDoCursinho(cursinho.id),
    ]);
    if (funcoes.length !== roleIds.length) {
      throw new HttpException('Função não encontrada', HttpStatus.NOT_FOUND);
    }

    const quemPedeEhAdmin =
      quemPedeEhDaPlataforma ||
      tem(quemPede?.roles, Permissions.gerenciarPermissoesCursinho);
    const recusarSe = (alvoAgora: SituacaoDaAtribuicao['alvo']) => {
      const motivos = motivosParaNaoAtribuir({
        quemPedeId,
        quemPedeEhAdmin,
        quemPedeEhDaPlataforma,
        cursinhoId: cursinho.id,
        alvo: alvoAgora,
        funcoes,
      });
      if (motivos.length > 0) {
        throw new HttpException(
          motivos.map((m) => TEXTO_DO_MOTIVO[m]).join(' '),
          HttpStatus.FORBIDDEN,
        );
      }
    };
    recusarSe(
      colaborador && alvo
        ? {
            userId: alvoUserId,
            cursinhoId: colaborador.partnerPrepCourse?.id ?? null,
            ativo: colaborador.actived,
            ehAdmin: tem(alvo.roles, Permissions.gerenciarPermissoesCursinho),
            ehRepresentante: representanteId === alvoUserId,
          }
        : null,
    );

    // tickets/066 07a (D6): só as funções deste cursinho; as outras ficam
    // ⚠️ De novo, com a linha do alvo travada: entre a leitura acima e a
    // escrita ele pode ter virado admin ou sido inativado.
    const roles = await this.userService.definirPerfisDoCursinho(
      alvoUserId,
      cursinho.id,
      roleIds,
      async (m) => recusarSe(await alvoNaTransacao(m, alvoUserId, cursinho.id)),
    );

    const nomes = funcoes.map((f) => `"${f.name}"`).join(', ');
    const logPartner = new LogPartner();
    logPartner.partnerId = cursinho.id;
    logPartner.description = `Funções de ${nomeDoColaborador(colaborador!)} alteradas para ${nomes || 'sem função'}`;
    await this.logPartnerRepository.create(logPartner);
    return { roles };
  }

  async updateRole(dto: UpdateRoleDtoInput, userId: string) {
    const [quemPede, role] = await Promise.all([
      this.userService.findOneBy({ id: userId }),
      this.roleService.findOneByIdWithPartner(dto.id),
    ]);
    // tickets/077 04: a administração do projeto edita a função de qualquer
    // cursinho, sem precisar ser colaboradora dele
    const quemPedeEhDaPlataforma = tem(
      quemPede?.roles,
      Permissions.alterarPermissao,
    );
    const partnerPrepCourse =
      (quemPedeEhDaPlataforma && role?.partnerPrepCourse) ||
      (await this.repository.findOneByUserId(userId));
    if (!partnerPrepCourse) {
      throw new HttpException('Cursinho não encontrado', HttpStatus.NOT_FOUND);
    }
    if (!role) {
      throw new HttpException('Role não encontrada', HttpStatus.NOT_FOUND);
    }
    if (role.partnerPrepCourse?.id !== partnerPrepCourse.id) {
      throw new HttpException(
        'Role não pertence ao cursinho parceiro',
        HttpStatus.BAD_REQUEST,
      );
    }
    // tickets/077 04: senão ele mudaria o próprio acesso sem trocar de função.
    // 400 como as outras recusas daqui (o client antigo não mostra o 403).
    if (
      !quemPedeEhDaPlataforma &&
      (await this.repository.representanteUsaFuncao(
        partnerPrepCourse.id,
        role.id,
      ))
    ) {
      throw new HttpException(
        'Esta função é do representante do cursinho; peça a alteração à administração do projeto.',
        HttpStatus.BAD_REQUEST,
      );
    }
    // tickets/023, card 00. ⚠️ Papel que já tem permissão de projeto além do
    // base (criado antes desta proteção) é recusado até a plataforma limpar:
    // nem mantém por omissão, nem apaga em silêncio.
    const acima = camposDeProjetoAcimaDaBase(dto, role.roleBase);
    if (acima.length) {
      throw new HttpException(
        textoDePermissaoDeProjeto(acima),
        HttpStatus.BAD_REQUEST,
      );
    }
    const updatedRole = await this.roleService.update(
      comCamposDeProjetoDaBase(dto, role.roleBase),
    );

    const logPartner = new LogPartner();
    logPartner.partnerId = partnerPrepCourse.id;
    logPartner.description = `Cargo "${role.name}" atualizado`;
    await this.logPartnerRepository.create(logPartner);

    return updatedRole;
  }

  async getLogos() {
    return await this.cache.wrap<
      { id: string; name: string; logoUrl: string; siteUrl: string }[]
    >(
      'partner:logos',
      async () => {
        const courses = await this.repository.findAllLogos();
        const bucket = this.envService.get('BUCKET_PARTNERSHIP_DOC');
        const results = await Promise.all(
          courses
            .filter((c) => c.logo)
            .map(async (c) => {
              const { buffer, contentType } = await this.blobService.getFile(
                c.logo,
                bucket,
              );
              return {
                id: c.id,
                name: c.geo?.name ?? '',
                logoUrl: `data:${contentType};base64,${buffer}`,
                siteUrl: c.geo?.site ?? '',
              };
            }),
        );
        return results;
      },
      60 * 60 * 24 * 7 * 7 * 1000, // 7 semanas
    );
  }

  async getSummary() {
    return await this.cache.wrap<number>('partnerPrepCourse:total', async () =>
      this.repository.getTotalEntity(),
    );
  }

  async getTermOfUse(ParnerId: string) {
    const partnerPrepCourse = await this.repository.findOneById(ParnerId);
    if (!partnerPrepCourse) {
      throw new HttpException('Cursinho não encontrado', HttpStatus.NOT_FOUND);
    }
    return createTermOfUse(
      this.blobService,
      this.envService,
      this.cache,
      partnerPrepCourse.geo.name,
      partnerPrepCourse.geo.email,
    );
  }

  /** Quem já é colaborador deste cursinho vira representante (tickets/075 02). */
  async promoteRepresentative(
    id: string,
    userId: string,
    roleIds: string[],
    previousRoleIds?: string[],
  ): Promise<PrepCourseRepresentativeDtoOutput> {
    await this.representatives.promote(id, userId, roleIds, previousRoleIds);
    const atual = await this.repository.findOneById(id);
    return (await this.representantesDe([atual]))(atual);
  }

  /** O caminho antigo, sem perfil nem aviso. Sai no 075/04. */
  async updateRepresentative(
    id: string,
    userId: string,
    forceRepresentative: boolean = false,
  ): Promise<PrepCourseRepresentativeDtoOutput> {
    const user = await this.userService.findOneBy({ id: userId });
    if (!user) {
      throw new HttpException('Usuário não encontrado', HttpStatus.NOT_FOUND);
    }

    const existingCollaborador =
      await this.collaboratorRepository.findAnyByUserId(user.id);
    recusarRepresentanteInativo(existingCollaborador);
    // tickets/077 02: ativa em outro e inativa neste — o `force` moveria a
    // ativa para cá, e o cursinho ficaria com dois vínculos da mesma pessoa
    const nesteCursinho =
      await this.collaboratorRepository.findOneByUserIdAndPrepCourse(
        user.id,
        id,
      );
    if (nesteCursinho && !nesteCursinho.actived) {
      throw new HttpException(
        'Esta pessoa está inativa neste cursinho e ativa em outro. Ela precisa ser inativada no outro e reativada aqui antes de se tornar representante.',
        HttpStatus.CONFLICT,
      );
    }

    // Verificar se o colaborador já está associado a outro cursinho
    if (
      existingCollaborador &&
      existingCollaborador.partnerPrepCourse?.id !== id &&
      !forceRepresentative
    ) {
      throw new HttpException(
        'Representante já cadastrado como colaborador em outro cursinho',
        HttpStatus.CONFLICT,
      );
    }

    const partnerPrepCourse = await this.repository.findOneBy({ id });
    if (!partnerPrepCourse) {
      throw new HttpException('Cursinho não encontrado', HttpStatus.NOT_FOUND);
    }

    try {
      await this.dataSource.transaction(async (manager) => {
        if (existingCollaborador?.partnerPrepCourse?.id !== id) {
          await tirarFuncoesDoCursinhoAntigo(
            manager,
            user.id,
            existingCollaborador,
          );
        }
        const colRepository = manager.getRepository(Collaborator);
        const partnerRepository = manager.getRepository(PartnerPrepCourse);

        // Primeiro, atualizar o representante do cursinho
        await partnerRepository.update(
          { id },
          { representative: { id: user.id } },
        );
        // o aceite de um convite em aberto desfaria esta troca (075/02)
        await cancelOpenInvites(manager, id);

        // Depois, lidar com o colaborador
        if (existingCollaborador) {
          // Se já existe e não está associado a este cursinho, atualizar a associação
          if (existingCollaborador.partnerPrepCourse?.id !== id) {
            await colRepository.update(existingCollaborador.id, {
              partnerPrepCourse: { id },
              description: 'Representante Cursinho',
            });
          }
        } else {
          // Criar novo colaborador
          const collaborator = new Collaborator();
          collaborator.user = user;
          Object.assign(collaborator, dadosPessoaisDoUsuario(user));
          collaborator.partnerPrepCourse = { id } as PartnerPrepCourse;
          collaborator.description = 'Representante Cursinho';
          await colRepository.save(collaborator);
        }
      });

      this.logger.log(
        JSON.stringify({
          event: 'updateRepresentative',
          status: 'success',
          partnerId: id,
          newRepresentativeId: userId,
          timestamp: new Date().toISOString(),
        }),
      );

      const logPartner = new LogPartner();
      logPartner.partnerId = id;
      const nome = (
        await this.collaboratorRepository.nomesNoCursinho([user.id], id)
      ).get(user.id);
      logPartner.description = `Representante alterado para ${nome} (${user.email})`;
      await this.logPartnerRepository.create(logPartner);

      const atual = { id, representative: user } as PartnerPrepCourse;
      return (await this.representantesDe([atual]))(atual);
    } catch (error) {
      this.logger.error(
        JSON.stringify({
          event: 'updateRepresentative',
          status: 'error',
          partnerId: id,
          userId,
          error: error.message,
          stack: error.stack,
          timestamp: new Date().toISOString(),
        }),
      );

      // Re-throw o erro original se for um HttpException
      if (error instanceof HttpException) {
        throw error;
      }

      throw new HttpException(
        'Erro ao atualizar representante',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }
}

/**
 * tickets/077 01: o inativo não tem cursinho — como representante, receberia
 * 404 em tudo, e num cursinho novo ninguém poderia reativá-lo. Nem com
 * `force`. O 075 troca este caminho pelo convite.
 */
function recusarRepresentanteInativo(vinculo: Collaborator | null): void {
  if (vinculo && !vinculo.actived) {
    throw new HttpException(
      'Esta pessoa está inativa como colaboradora de um cursinho. Reative-a antes de torná-la representante.',
      HttpStatus.CONFLICT,
    );
  }
}

/**
 * ⚠️ Na transação: por outra conexão, a FK esperaria a linha de quem pede,
 * travada aqui quando é o próprio representante.
 */
async function registrarCriacaoNoMapa(
  manager: EntityManager,
  cursinho: PartnerPrepCourse,
  user: User,
): Promise<void> {
  const logGeo = new LogGeo();
  logGeo.geoId = cursinho.geoId;
  logGeo.status = StatusLogGeo.Partner;
  logGeo.description = 'Criaçao de cursinho parceiro';
  logGeo.geo = cursinho.geo;
  logGeo.user = user;
  await manager.getRepository(LogGeo).save(logGeo);
}

/**
 * tickets/077 02: o `force` move o vínculo para outro cursinho, e as funções do
 * antigo não vão junto — seguiriam valendo no novo, sem aparecer na lista dele.
 *
 * ⚠️ Primeiro passo da transação: trava o usuário antes do cursinho, na mesma
 * ordem de quem inativa (senão, deadlock).
 */
async function tirarFuncoesDoCursinhoAntigo(
  m: EntityManager,
  userId: string,
  vinculo: Collaborator | null,
): Promise<void> {
  const antigo = vinculo?.partnerPrepCourse?.id;
  if (!antigo) return;
  await gravarPerfisNoEscopo(m, userId, { cursinhoId: antigo }, []);
}

/**
 * tickets/066 07a: o alvo como está agora, lido dentro da transação que já
 * travou a linha dele em `users`. Só o vínculo com o cursinho de quem pede
 * (tickets/077 01).
 */
async function alvoNaTransacao(
  m: EntityManager,
  userId: string,
  cursinhoId: string,
): Promise<SituacaoDaAtribuicao['alvo']> {
  const [colaborador] = await m.query(
    `SELECT actived, partner_prep_course_id AS cursinhoId FROM collaborators
     WHERE user_id = ? AND partner_prep_course_id = ? AND deleted_at IS NULL
     ORDER BY actived DESC LIMIT 1`,
    [userId, cursinhoId],
  );
  if (!colaborador) return null;
  const [admin] = await m.query(
    `SELECT 1 AS sim FROM users_roles ur JOIN roles r ON r.id = ur.role_id
     WHERE ur.user_id = ? AND r.gerenciar_permissoes_cursinho = 1 LIMIT 1`,
    [userId],
  );
  const [representante] = await m.query(
    'SELECT 1 AS sim FROM partner_prep_course WHERE id = ? AND representative = ?',
    [cursinhoId, userId],
  );
  return {
    userId,
    cursinhoId: colaborador.cursinhoId ?? null,
    ativo: !!Number(colaborador.actived),
    ehAdmin: !!admin,
    ehRepresentante: !!representante,
  };
}
