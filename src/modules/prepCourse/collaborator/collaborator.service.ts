import { EntityManager } from 'typeorm';
import {
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import { RoleRepository } from 'src/modules/role/role.repository';
import {
  SEM_PERFIL_NOME,
  UserRepository,
} from 'src/modules/user/user.repository';
import { BaseService } from 'src/shared/modules/base/base.service';
import { GetAllOutput } from 'src/shared/modules/base/interfaces/get-all.output';
import { ExMembroDtoOutput } from './dtos/ex-membro.dto.output';
import { CacheService } from 'src/shared/modules/cache/cache.service';
import {
  chaveDoDashboardDoColaborador,
  chaveDosColaboradoresDoCursinho,
} from './cache-dos-colaboradores';
import {
  DadosPessoaisDoColaborador,
  dadosPessoaisDoUsuario,
  nomeDoColaborador,
} from './dados-pessoais';
import { CollaboratorPersonalDataDtoInput } from './dtos/collaborator-personal-data.dto.input';
import { EnvService } from 'src/shared/modules/env/env.service';
import { BlobService } from 'src/shared/services/blob/blob-service';
import { Collaborator } from '../collaborator/collaborator.entity';
import { PartnerPrepCourseService } from '../partnerPrepCourse/partner-prep-course.service';
import { FrenteProxyService } from 'src/modules/simulado/frente/frente.service';
import { MateriaProxyService } from 'src/modules/simulado/materia/materia.service';
import { CollaboratorFrente } from './collaborator-frente.entity';
import { CollaboratorFrenteRepository } from './collaborator-frente.repository';
import { CollaboratorRepository } from './collaborator.repository';
import {
  CollaboratorFrentesDtoOutput,
  AfinidadeDto,
} from './dtos/collaborator-frentes.dto.output';
import { CollaboratorVolunteerDtoOutput } from './dtos/collaborator-volunteer.dto.output';
import { GetAllCollaboratorDtoInput } from './dtos/get-all-collaborator.dto.input';
import { CollaboratorDTOOutput } from './dtos/get-all-collaborator.dto.output';
import { LogPartner } from '../partnerPrepCourse/log-partner/log-partner.entity';
import { LogPartnerRepository } from '../partnerPrepCourse/log-partner/log-partner.repository';
import {
  motivosParaNaoAtivar,
  TEXTO_DO_MOTIVO_DE_ATIVACAO,
  TEXTO_DO_MOTIVO_DE_EXCLUSAO,
} from '../partnerPrepCourse/atribuicao-de-funcao';
import { tem } from 'src/modules/role/permissoes-efetivas';
import { perfisParaSaida } from 'src/modules/user/perfis';
import { Permissions } from 'src/modules/role/permissions/permissions';
import { Role } from 'src/modules/role/role.entity';

/** Resposta de `PATCH collaborator/:id/excluir`. */
export type ResultadoDaExclusao = {
  id: string;
  /** O perfil que a pessoa recebeu. */
  role: { id: string; name: string };
};

/** Resposta de `PATCH collaborator/:id/active`. */
export type ResultadoDaAtivacao = {
  id: string;
  actived: boolean;
  /** tickets/066: todas as funções depois da ação; vazio = sem perfil. */
  roles: { id: string; name: string }[];
  /** Reativou devolvendo a função de antes da inativação. */
  funcaoRestaurada: boolean;
};

@Injectable()
export class CollaboratorService extends BaseService<Collaborator> {
  private readonly logger = new Logger(CollaboratorService.name);
  constructor(
    private readonly repository: CollaboratorRepository,
    private readonly partnerPrepCourseService: PartnerPrepCourseService,
    private envService: EnvService,
    private readonly roleRepository: RoleRepository,
    private readonly userRepository: UserRepository,
    @Inject('BlobService') private readonly blobService: BlobService,
    private readonly cache: CacheService,
    private readonly collaboratorFrenteRepository: CollaboratorFrenteRepository,
    private readonly frenteProxyService: FrenteProxyService,
    private readonly materiaProxyService: MateriaProxyService,
    private readonly logPartnerRepository: LogPartnerRepository,
  ) {
    super(repository);
  }

  async getCollaborator({
    page,
    limit,
    userId,
  }: GetAllCollaboratorDtoInput): Promise<GetAllOutput<CollaboratorDTOOutput>> {
    const partnerPrepCourse =
      await this.partnerPrepCourseService.getByUserId(userId);
    if (!partnerPrepCourse) {
      throw new HttpException('Cursinho não encontrado', HttpStatus.NOT_FOUND);
    }
    const data = await this.repository.findAllBy({
      where: { partnerPrepCourse },
      limit: limit,
      page: page,
    });
    if (!data) {
      throw new HttpException('Usuário não encontrado', HttpStatus.NOT_FOUND);
    }
    const representanteId = await this.repository.representanteDoCursinho(
      partnerPrepCourse.id,
    );
    const result: CollaboratorDTOOutput[] = data.data.map((c) => ({
      id: c.id,
      photo: c.photo,
      description: c.description,
      actived: c.actived,
      isRepresentative: c.user.id === representanteId,
      createdAt: c.createdAt,
      updatedAt: c.updatedAt,
      user: {
        id: c.user.id,
        // tickets/074 06: o formato é o de sempre, os dados são do colaborador
        name: nomeDoColaborador(c),
        email: c.user.email,
        phone: c.phone,
        // tickets/066: a lista (vazia: inativo/sem perfil)
        // 077/02: sem as funções que a pessoa tem em outro cursinho
        roles: perfisParaSaida(
          semOutrosCursinhos(c.user.roles, partnerPrepCourse.id),
        ),
        // 077/02: o acesso é da conta; o do inativo pode ser em outro cursinho
        lastAccess: c.actived ? c.user.lastAccess : null,
      },
    }));
    return {
      data: result,
      totalItems: data.totalItems,
      page: data.page,
      limit: data.limit,
    };
  }

  async getCollaboratorByPrepPartner(
    id: string,
  ): Promise<CollaboratorVolunteerDtoOutput[]> {
    const collaborator = await this.repository.findOneByPrepPartner(id);
    return collaborator.map((c) => ({
      name: nomeDoColaborador(c),
      description: c.description,
      image: c.photo,
      actived: c.actived,
    }));
  }

  /**
   * A própria pessoa muda nome e telefone de colaborador (tickets/074 06).
   * Não muda a conta nem a matrícula, e por isso não passa pelo bloqueio de
   * quem tem matrícula ativa (tickets/068 07).
   */
  async atualizarMeusDados(
    userId: string,
    dto: CollaboratorPersonalDataDtoInput,
  ): Promise<DadosPessoaisDoColaborador> {
    const dados = dadosPessoaisDoUsuario(dto);
    const r = await this.repository.atualizarDadosPessoais(userId, dados);
    if (!r) {
      throw new HttpException(
        'Só colaboradores ativos de um cursinho podem editar estes dados.',
        HttpStatus.FORBIDDEN,
      );
    }
    if (r.mudou) await this.limparCacheDaPagina(r.id);
    return dados;
  }

  async uploadImage(
    file: Express.Multer.File,
    userId: string,
  ): Promise<string> {
    const collaborator = await this.findCollaboratorByUserId(userId);
    return this.replacePhoto(collaborator, file);
  }

  async uploadImageByCollaboratorId(
    file: Express.Multer.File,
    collaboratorId: string,
  ): Promise<string> {
    const collaborator = await this.repository.findOneBy({
      id: collaboratorId,
    });
    if (!collaborator) {
      throw new HttpException('Collaborator not found', HttpStatus.NOT_FOUND);
    }
    return this.replacePhoto(collaborator, file);
  }

  private async replacePhoto(
    collaborator: Collaborator,
    file: Express.Multer.File,
  ): Promise<string> {
    if (collaborator.photo) {
      try {
        await this.blobService.deleteFile(
          collaborator.photo,
          this.envService.get('BUCKET_DOC'),
        );
        await this.cache.del(`collaborator:photo:${collaborator.photo}`);
      } catch (error) {
        this.logger.error(`Error to delete file ${collaborator.photo}`, error);
      }
    }
    const fileName = await this.blobService.uploadFile(
      file,
      this.envService.get('BUCKET_DOC'),
      undefined,
      'collaborators',
    );
    if (!fileName) {
      throw new HttpException('error to upload file', HttpStatus.BAD_REQUEST);
    }
    await this.repository.atualizarCampos(collaborator.id, { photo: fileName });
    await this.limparCacheDaPagina(collaborator.id);
    const buffer = await this.blobService.getFile(
      fileName,
      this.envService.get('BUCKET_DOC'),
    );
    await this.cache.set(
      `collaborator:photo:${fileName}`,
      buffer,
      1000 * 60 * 60 * 24 * 30,
    );
    return fileName;
  }

  async removeImage(userId: string): Promise<boolean> {
    const collaborator = await this.findCollaboratorByUserId(userId);
    return this.removerFoto(collaborator);
  }

  /** O admin do cursinho remove a foto de um colaborador (par do upload admin). */
  async removeImageByCollaboratorId(collaboratorId: string): Promise<boolean> {
    const collaborator = await this.repository.findOneBy({
      id: collaboratorId,
    });
    if (!collaborator) {
      throw new HttpException('Collaborator not found', HttpStatus.NOT_FOUND);
    }
    // Sem foto não há o que apagar no bucket: idempotente.
    if (!collaborator.photo) return true;
    return this.removerFoto(collaborator);
  }

  private async removerFoto(collaborator: Collaborator): Promise<boolean> {
    await this.blobService.deleteFile(
      collaborator.photo,
      this.envService.get('BUCKET_DOC'),
    );
    await this.cache.del(`collaborator:photo:${collaborator.photo}`);
    await this.repository.atualizarCampos(collaborator.id, { photo: null });
    await this.limparCacheDaPagina(collaborator.id);
    return true;
  }

  /**
   * Inativa ou reativa um colaborador do cursinho de quem pede
   * (tickets-documentacao, card 02).
   *
   * - tickets/077 04: quem tem `alterarPermissao` age no cursinho do **alvo**,
   *   sem precisar ser colaborador, e é o único que inativa o representante —
   *   que então deixa de ser representante (reativar não devolve o cargo).
   * - Inativar guarda as funções do cursinho e tira só elas (o perfil de
   *   plataforma fica — tickets/066 07c); reativar devolve as guardadas que
   *   ainda são do cursinho — `funcaoRestaurada` diz se deu.
   * - `actived` é a intenção explícita; sem ele, alterna (o client antigo).
   *   Pedir o estado que já está não muda nada.
   *
   * - tickets/077 02: quem está ativo em outro cursinho não é reativado aqui
   *   (409) — cada pessoa é colaboradora ativa de um só.
   *
   * ⚠️ Ordem das gravações: se a segunda falhar, repetir a ação conserta —
   * a função guardada só é apagada depois de devolvida.
   */
  async changeActive(
    id: string,
    quemPedeId: string,
    actived?: boolean,
  ): Promise<ResultadoDaAtivacao> {
    const [collaborator, quemPede] = await Promise.all([
      this.repository.findOneParaAtivacao(id),
      this.userRepository.findOneBy({ id: quemPedeId }),
    ]);
    const quemPedeEhDaPlataforma = tem(
      quemPede?.roles,
      Permissions.alterarPermissao,
    );
    const cursinho = quemPedeEhDaPlataforma
      ? collaborator?.partnerPrepCourse
      : await this.partnerPrepCourseService.getByUserId(quemPedeId);
    if (!collaborator || !cursinho) {
      throw new HttpException(
        'Colaborador não encontrado',
        HttpStatus.NOT_FOUND,
      );
    }
    const ativar = actived ?? !collaborator.actived;
    const user = collaborator.user;
    // tickets/066 07c: o alvo é admin se ALGUM perfil em jogo é — os atuais
    // ao inativar, os guardados ao reativar.
    const quemPedeEhAdmin =
      quemPedeEhDaPlataforma ||
      tem(quemPede?.roles, Permissions.gerenciarPermissoesCursinho);
    const recusarSe = async (c: Collaborator, m?: EntityManager) => {
      const motivos = motivosParaNaoAtivar({
        quemPedeId,
        quemPedeEhAdmin,
        quemPedeEhDaPlataforma,
        cursinhoId: cursinho.id,
        alvo: {
          userId: c.user.id,
          cursinhoId: c.partnerPrepCourse?.id ?? null,
          // 066/07c: admin se ALGUMA em jogo é — atuais ao inativar, guardadas
          // (lista e coluna) ao reativar
          ehAdmin: ativar
            ? paraEscalada(c).some((r) => r.gerenciarPermissoesCursinho)
            : tem(c.user.roles, Permissions.gerenciarPermissoesCursinho),
          // só ao inativar: reativar um representante não o prejudica
          ehRepresentante:
            !ativar &&
            (await this.repository.representanteDoCursinho(cursinho.id, m)) ===
              c.user.id,
        },
      });
      if (motivos.length > 0) {
        throw new HttpException(
          motivos.map((m) => TEXTO_DO_MOTIVO_DE_ATIVACAO[m]).join(' '),
          HttpStatus.FORBIDDEN,
        );
      }
    };
    await recusarSe(collaborator);

    if (ativar === collaborator.actived) {
      return this.resultadoDaAtivacao(collaborator, false);
    }

    // tickets/066 07c: tudo numa transação, com a linha do usuário travada e
    // o colaborador relido ali — outra ativação, atribuição ou falha no meio
    // não deixa inativo com permissão nem perde função guardada.
    const alvo = {
      collaboratorId: collaborator.id,
      userId: user.id,
      cursinhoId: cursinho.id,
    };
    let funcaoRestaurada = false;
    let devolvidas: Role[] = [];
    let jaEstava: Collaborator | null = null;
    let eraRepresentante = false;
    const gravar = async (m: EntityManager) => {
      const agora = await this.repository.findOneParaAtivacao(
        collaborator.id,
        m,
      );
      if (!agora) {
        throw new HttpException(
          'O colaborador mudou enquanto você pedia — atualize a tela e tente de novo.',
          HttpStatus.CONFLICT,
        );
      }
      // Clique duplo: outro pedido igual gravou primeiro — já está como pedido.
      if (agora.actived === ativar) {
        jaEstava = agora;
        return;
      }
      await recusarSe(agora, m);
      if (
        ativar &&
        (await this.repository.vinculosDoUsuario(user.id, m)).some(
          (v) => v.ativo && v.id !== collaborator.id,
        )
      ) {
        throw await this.ativaEmOutroCursinho(user.id, collaborator.id, m);
      }
      if (!ativar) {
        // D6: guarda e tira as funções deste cursinho; a de plataforma fica,
        // menos a base que gerencia o cursinho (075/05)
        user.roles = (await this.repository.inativar(
          m,
          alvo,
          doCursinho(agora.user.roles, cursinho.id).map((r) => r.id),
        )) as Role[];
        eraRepresentante = await this.repository.deixarDeSerRepresentante(
          m,
          alvo,
        );
      } else {
        // Só função do próprio cursinho volta: uma da plataforma não é dele dar.
        // Guardada que foi apagada no meio tempo já saiu da lista (CASCADE).
        devolvidas = doCursinho(funcoesGuardadas(agora), cursinho.id);
        const roles = await this.repository.reativar(
          m,
          alvo,
          devolvidas.map((r) => r.id),
        );
        if (roles) user.roles = roles as Role[];
        funcaoRestaurada = devolvidas.length > 0;
      }
    };
    try {
      await this.repository.naTravaDoUsuario(user.id, gravar);
    } catch (erro) {
      // quem grava vínculo sem a trava (trocar o representante): o índice único
      // recusa, e a mensagem é a mesma
      throw (erro as { code?: string })?.code === 'ER_DUP_ENTRY'
        ? await this.ativaEmOutroCursinho(user.id, collaborator.id)
        : erro;
    }
    if (jaEstava) return this.resultadoDaAtivacao(jaEstava, false);
    collaborator.actived = ativar;

    const nome = nomeDoColaborador(collaborator);
    const log = new LogPartner();
    log.partnerId = cursinho.id;
    log.description = !ativar
      ? `Colaborador ${nome} inativado${eraRepresentante ? '; deixou de ser o representante do cursinho' : ''}`
      : funcaoRestaurada
        ? `Colaborador ${nome} reativado com as funções ${perfisParaSaida(
            devolvidas,
          )
            .map((r) => `"${r.name}"`)
            .join(', ')}`
        : `Colaborador ${nome} reativado sem função anterior para devolver`;
    await this.logPartnerRepository.create(log);

    await this.limparCacheDaPagina(collaborator.id);
    return this.resultadoDaAtivacao(collaborator, funcaoRestaurada);
  }

  /**
   * Exclui um colaborador do cursinho de quem pede (tickets/040, card 04): ele
   * vira **ex-membro** — some da lista e deixa de ser colaborador para tudo —,
   * fica com os perfis de plataforma mais `roleId` (um perfil recomendado), se
   * houver — sai todo perfil de cursinho (tickets/066 07c) —, e sai das turmas.
   *
   * Mesmas regras de escopo e escalada de inativar (`motivosParaNaoAtivar`),
   * mais: o representante do cursinho não sai, e o perfil tem de estar em
   * `GET /role/recommended` — senão o coordenador daria qualquer perfil do
   * projeto, inclusive o de admin.
   */
  async excluir(
    id: string,
    quemPedeId: string,
    roleId?: string,
  ): Promise<ResultadoDaExclusao> {
    const cursinho =
      await this.partnerPrepCourseService.getByUserId(quemPedeId);
    const [collaborator, quemPede] = await Promise.all([
      this.repository.findOneParaAtivacao(id),
      this.userRepository.findOneBy({ id: quemPedeId }),
    ]);
    if (!collaborator || collaborator.partnerPrepCourse?.id !== cursinho.id) {
      // 404 e não 403: não revela colaborador de outro cursinho.
      throw new HttpException(
        'Colaborador não encontrado',
        HttpStatus.NOT_FOUND,
      );
    }
    const user = collaborator.user;
    // Inativo já perdeu as funções: valem as de antes da inativação.
    // tickets/066 07c: todas as do cursinho, não só a principal.
    const funcoesAnteriores = collaborator.actived
      ? doCursinho(user.roles, cursinho.id)
      : funcoesGuardadas(collaborator);

    const motivos = motivosParaNaoAtivar({
      quemPedeId,
      quemPedeEhAdmin: tem(
        quemPede?.roles,
        Permissions.gerenciarPermissoesCursinho,
      ),
      // o representante não é excluído por ninguém: antes, deixa o cargo
      quemPedeEhDaPlataforma: false,
      cursinhoId: cursinho.id,
      alvo: {
        userId: user.id,
        cursinhoId: cursinho.id,
        // tickets/066: ativo é admin se ALGUM perfil é; inativo, se alguma
        // guardada é (lista e coluna — renomear não esconde a de admin)
        ehAdmin: collaborator.actived
          ? tem(user.roles, Permissions.gerenciarPermissoesCursinho)
          : paraEscalada(collaborator).some(
              (r) => r.gerenciarPermissoesCursinho,
            ),
        ehRepresentante:
          (await this.repository.representanteDoCursinho(cursinho.id)) ===
          user.id,
      },
    }).map((m) => TEXTO_DO_MOTIVO_DE_EXCLUSAO[m]);
    if (motivos.length > 0) {
      throw new HttpException(motivos.join(' '), HttpStatus.FORBIDDEN);
    }

    // tickets/066 05a: sem perfil recomendado, sai sem perfil (era o `aluno`).
    const escolhido = roleId ? await this.perfilRecomendado(roleId) : null;

    const concedido = await this.repository.excluir({
      collaboratorId: collaborator.id,
      userId: user.id,
      cursinhoId: cursinho.id,
      roleId: escolhido?.id ?? null,
      funcoesAnterioresIds: funcoesAnteriores.map((r) => r.id),
      excluidoPorId: quemPedeId,
    });
    // 077/02: ativa em outro cursinho, a pessoa sai daqui sem o perfil
    const role = concedido ? escolhido : null;

    const log = new LogPartner();
    log.partnerId = cursinho.id;
    log.description = `Colaborador ${nomeDoColaborador(collaborator)} excluído (${role ? `perfil depois da saída: "${role.name}"` : 'sem perfil depois da saída'})`;
    await this.logPartnerRepository.create(log);

    // ⚠️ Direto pelo cursinho: depois de excluído, `cursinhoDoColaborador` já
    // não o acha (ver `limparCacheDaPagina`).
    try {
      await this.cache.del(chaveDosColaboradoresDoCursinho(cursinho.id));
    } catch (err) {
      this.logger.warn(`Cache da página não foi limpo: ${err}`);
    }
    // ⚠️ `role` nunca vem `null`: o client monta a mensagem com `role.name`.
    return { id: collaborator.id, role: paraSaida(role) };
  }

  /** Ex-membros do cursinho de quem pede (tickets/040, card 05). */
  async getExMembros(
    quemPedeId: string,
    page: number,
    limit: number,
  ): Promise<GetAllOutput<ExMembroDtoOutput>> {
    const cursinho =
      await this.partnerPrepCourseService.getByUserId(quemPedeId);
    const [data, totalItems] = await this.repository.findExMembros(
      cursinho.id,
      page,
      limit,
    );
    const quemExcluiu = await this.repository.nomesNoCursinho(
      [...new Set(data.map((c) => c.excludedBy?.id).filter(Boolean))],
      cursinho.id,
    );
    return {
      data: data.map((c) => ({
        id: c.id,
        nome: nomeDoColaborador(c),
        foto: c.photo ?? null,
        entrada: c.createdAt,
        saida: c.deletedAt,
        // tickets/066 07c: todas (a principal sozinha saiu no 09b)
        funcoesQueTinha: perfisParaSaida(funcoesGuardadas(c)).map(
          (r) => r.name,
        ),
        funcaoDada: c.roleGiven?.name ?? null,
        excluidoPor: quemExcluiu.get(c.excludedBy?.id) ?? null,
      })),
      totalItems,
      page,
      limit,
    };
  }

  private async perfilRecomendado(roleId: string) {
    const recomendados = await this.roleRepository.findRecommended();
    if (!recomendados.some((r) => r.id === roleId)) {
      throw new HttpException(
        'Este perfil não está entre os recomendados pelo projeto.',
        HttpStatus.BAD_REQUEST,
      );
    }
    return await this.roleRepository.findOneBy({ id: roleId });
  }

  /**
   * A recusa de reativar diz **qual** é o outro cursinho (tickets/077 03). ⚠️ Só
   * aqui, em que quem pede já tem a pessoa na própria lista: no convite bastaria
   * digitar um e-mail para descobrir onde alguém atua (tickets/076).
   */
  private async ativaEmOutroCursinho(
    userId: string,
    collaboratorId: string,
    m?: EntityManager,
  ): Promise<HttpException> {
    const nome = await this.repository.nomeDoOutroCursinhoAtivo(
      userId,
      collaboratorId,
      m,
    );
    return new HttpException(
      {
        code: 'ACTIVE_IN_ANOTHER_PREP_COURSE',
        prepCourseName: nome,
        message: nome
          ? `Esta pessoa já é colaboradora ativa em outro cursinho: ${nome}.`
          : 'Esta pessoa já é colaboradora ativa de outro cursinho.',
      },
      HttpStatus.CONFLICT,
    );
  }

  private resultadoDaAtivacao(
    c: Collaborator,
    funcaoRestaurada: boolean,
  ): ResultadoDaAtivacao {
    return {
      id: c.id,
      actived: c.actived,
      roles: perfisParaSaida(
        semOutrosCursinhos(c.user.roles, c.partnerPrepCourse?.id),
      ),
      funcaoRestaurada,
    };
  }

  /**
   * O colaborador é do cursinho de quem pede? Senão 404, para não revelar que
   * existe (tickets-documentacao, cards 02 e 42).
   */
  private async garantirDoCursinho(
    collaboratorId: string,
    quemPedeId: string,
  ): Promise<void> {
    const cursinho =
      await this.partnerPrepCourseService.getByUserId(quemPedeId);
    if (
      (await this.repository.cursinhoDoColaborador(collaboratorId)) !==
      cursinho.id
    ) {
      throw new HttpException(
        'Colaborador não encontrado',
        HttpStatus.NOT_FOUND,
      );
    }
  }

  async changeDescription(id: string, quemPedeId: string, description: string) {
    await this.garantirDoCursinho(id, quemPedeId);
    await this.repository.atualizarCampos(id, { description });
    await this.limparCacheDaPagina(id);
    // ⚠️ Nunca a entidade: o `user` vem junto, com o hash da senha.
    return { id, description };
  }

  /**
   * A página pública do cursinho (tickets/025) guarda a lista de
   * colaboradores em cache: ativar/desativar, foto e descrição têm de aparecer
   * na hora. Best-effort — o cache expira sozinho de qualquer forma.
   */
  private async limparCacheDaPagina(collaboratorId: string): Promise<void> {
    try {
      const cursinhoId =
        await this.repository.cursinhoDoColaborador(collaboratorId);
      if (cursinhoId) {
        await this.cache.del(chaveDosColaboradoresDoCursinho(cursinhoId));
      }
    } catch (err) {
      this.logger.warn(`Cache da página não foi limpo: ${err}`);
    }
  }

  async getPhoto(imageKey: string) {
    const cachedFile = await this.cache.wrap<{
      buffer: string;
      contentType: string;
    }>(
      `collaborator:photo:${imageKey}`,
      async () => {
        return await this.blobService.getFile(
          imageKey,
          this.envService.get('BUCKET_DOC'),
        );
      },
      1000 * 60 * 60 * 24 * 30,
    );
    return cachedFile;
  }

  /** O colaborador logado: só o vínculo ativo (tickets/077 01). */
  async findCollaboratorByUserId(userId: string): Promise<Collaborator> {
    const collaborator = await this.repository.findActiveByUserId(userId);
    if (!collaborator) {
      throw new HttpException('Collaborator not found', HttpStatus.NOT_FOUND);
    }
    return collaborator;
  }

  async updateFrentes(
    collaboratorId: string,
    frenteIds: string[],
  ): Promise<void> {
    await this.collaboratorFrenteRepository.deleteByCollaboratorId(
      collaboratorId,
    );
    const entities = frenteIds.map((frenteId) =>
      Object.assign(new CollaboratorFrente(), { collaboratorId, frenteId }),
    );
    await this.collaboratorFrenteRepository.createMany(entities);

    // Invalidate collaborator dashboard cache
    const cursinhoId =
      await this.repository.cursinhoDoColaborador(collaboratorId);
    if (cursinhoId) {
      await this.cache.del(
        chaveDoDashboardDoColaborador(collaboratorId, cursinhoId),
      );
    }
  }

  async getEnrichedFrentes(
    collaboratorId: string,
    quemPedeId: string,
  ): Promise<CollaboratorFrentesDtoOutput> {
    await this.garantirDoCursinho(collaboratorId, quemPedeId);
    const records =
      await this.collaboratorFrenteRepository.findByCollaboratorId(
        collaboratorId,
      );
    const frenteIdsUnicos = [...new Set(records.map((r) => r.frenteId))];

    const frenteResults = await Promise.all(
      frenteIdsUnicos.map((id) =>
        this.frenteProxyService.getById(id).catch(() => null),
      ),
    );
    const validFrentes = frenteResults.filter(Boolean) as any[];

    const frentesPorId = new Map<string, (typeof validFrentes)[number]>();
    for (const f of validFrentes) {
      const id = String(f._id);
      if (!frentesPorId.has(id)) frentesPorId.set(id, f);
    }

    const uniqueMateriaIds = [
      ...new Set([...frentesPorId.values()].map((f) => String(f.materia))),
    ];
    const materiaResults = await Promise.all(
      uniqueMateriaIds.map((id) =>
        this.materiaProxyService.getById(id).catch(() => null),
      ),
    );
    const validMaterias = materiaResults.filter(Boolean) as any[];
    const materiaPorId = new Map<string, (typeof validMaterias)[number]>();
    for (const m of validMaterias) {
      const id = String(m._id);
      if (!materiaPorId.has(id)) materiaPorId.set(id, m);
    }

    return {
      collaboratorId,
      frentes: [...frentesPorId.values()].map((f) => ({
        id: String(f._id),
        nome: f.nome,
        materia: String(f.materia),
      })),
      materias: [...materiaPorId.values()].map((m) => ({
        id: String(m._id),
        nome: m.nome,
      })),
    };
  }

  async getFrentesBatch(userId: string): Promise<Record<string, string[]>> {
    const partnerPrepCourse =
      await this.partnerPrepCourseService.getByUserId(userId);
    if (!partnerPrepCourse) {
      throw new HttpException('Cursinho não encontrado', HttpStatus.NOT_FOUND);
    }
    const collaborators = await this.repository.findOneByPrepPartner(
      partnerPrepCourse.id,
    );
    const collaboratorIds = collaborators.map((c) => c.id);
    const records =
      await this.collaboratorFrenteRepository.findByCollaboratorIds(
        collaboratorIds,
      );
    const map: Record<string, string[]> = {};
    for (const record of records) {
      if (!map[record.collaboratorId]) {
        map[record.collaboratorId] = [];
      }
      map[record.collaboratorId].push(record.frenteId);
    }
    return map;
  }

  async getAfinidades(collaboratorId: string): Promise<AfinidadeDto[]> {
    const records =
      await this.collaboratorFrenteRepository.findByCollaboratorId(
        collaboratorId,
      );
    const frenteIds = records.map((r) => r.frenteId);

    const frenteResults = await Promise.all(
      frenteIds.map(async (id) => {
        try {
          const frente = await this.frenteProxyService.getById(id);
          const record = records.find((r) => r.frenteId === id);
          return { frente, record };
        } catch {
          return null;
        }
      }),
    );
    const valid = frenteResults.filter(Boolean) as {
      frente: any;
      record: CollaboratorFrente;
    }[];

    const uniqueMateriaIds = [
      ...new Set(valid.map((v) => String(v.frente.materia))),
    ];
    const materiaResults = await Promise.all(
      uniqueMateriaIds.map((id) =>
        this.materiaProxyService.getById(id).catch(() => null),
      ),
    );
    const validMaterias = materiaResults.filter(Boolean) as any[];
    const materiaMap = new Map(validMaterias.map((m) => [String(m._id), m]));

    return valid.map(({ frente, record }) => {
      const materiaId = String(frente.materia);
      const materia = materiaMap.get(materiaId);
      return {
        frenteId: String(frente._id),
        frenteNome: frente.nome,
        materiaId,
        materiaNome: materia?.nome ?? '',
        adicionadoEm: record.createdAt,
      };
    });
  }
}

/**
 * O perfil na forma das saídas antigas (`{ id, name }`). ⚠️ Sem perfil vira
 * `{ id: null, name: 'Sem perfil' }`, nunca `null`: o client lê
 * `user.role.id`/`role.name` sem `?.` (tickets/066 05a; sai com o card 06).
 */
function paraSaida(role?: Pick<Role, 'id' | 'name'> | null): {
  id: string | null;
  name: string;
} {
  return role
    ? { id: role.id, name: role.name }
    : { id: null, name: SEM_PERFIL_NOME };
}

/** tickets/066 07c: as funções guardadas ao inativar/excluir. */
function funcoesGuardadas(c: Collaborator): Role[] {
  return c.rolesBeforeInactive ?? [];
}

/** Para a escalada: as funções guardadas (a coluna única saiu no 09c). */
function paraEscalada(c: Collaborator): Role[] {
  return funcoesGuardadas(c);
}

/**
 * As funções que o cursinho pode ver: as dele e as de plataforma. As de outro
 * cursinho não são da conta dele (tickets/077 02).
 */
function semOutrosCursinhos(
  roles: Role[] | undefined,
  cursinhoId: string | undefined,
): Role[] {
  return (roles ?? []).filter(
    (r) => !r.partnerPrepCourse || r.partnerPrepCourse.id === cursinhoId,
  );
}

/** As funções de `roles` que são do cursinho `cursinhoId`. */
function doCursinho(roles: Role[] | undefined, cursinhoId: string): Role[] {
  return (roles ?? []).filter((r) => r.partnerPrepCourse?.id === cursinhoId);
}
