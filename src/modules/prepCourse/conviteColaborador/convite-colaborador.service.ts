import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { CacheService } from 'src/shared/modules/cache/cache.service';
import { EmailService } from 'src/shared/services/email/email.service';
import { DataSource, EntityManager, LessThanOrEqual } from 'typeorm';
import { Role } from '../../role/role.entity';
import { RoleService } from '../../role/role.service';
import {
  conferirListaDePerfis,
  gravarPerfisNoEscopo,
  perfisParaSaida,
} from '../../user/perfis';
import { User } from '../../user/user.entity';
import { UserService } from '../../user/user.service';
import { chaveDosColaboradoresDoCursinho } from '../collaborator/cache-dos-colaboradores';
import { CollaboratorRepository } from '../collaborator/collaborator.repository';
import {
  CadastrarPeloConviteComGoogleDtoInput,
  CadastrarPeloConviteDtoInput,
} from './dtos/cadastrar-pelo-convite.input.dto';
import { CollaboratorPersonalDataDtoInput } from '../collaborator/dtos/collaborator-personal-data.dto.input';
import { LogPartner } from '../partnerPrepCourse/log-partner/log-partner.entity';
import { LogPartnerRepository } from '../partnerPrepCourse/log-partner/log-partner.repository';
import { PartnerPrepCourse } from '../partnerPrepCourse/partner-prep-course.entity';
import { PartnerPrepCourseRepository } from '../partnerPrepCourse/partner-prep-course.repository';
import {
  ConviteColaborador,
  InviteType,
  StatusDoConvite,
} from './convite-colaborador.entity';
import {
  dataCurta,
  funcoesEmTexto,
  gerarTokenDeConvite,
  hashDoToken,
  mensagemDaSituacao,
  normalizarEmail,
  situacaoDoConvite,
  VALIDADE_DO_CONVITE_MS,
  impedimentoDoVinculo,
  IMPEDIMENTO_AO_ACEITAR,
  IMPEDIMENTO_AO_CONVIDAR,
} from './convite-colaborador.regras';
import { ConviteDtoOutput } from './dtos/convite.output.dto';
import { ConvitePorTokenDtoOutput } from './dtos/convite-por-token.output.dto';
import { Collaborator } from '../collaborator/collaborator.entity';
import {
  dadosPessoaisDoUsuario,
  nomeDoColaborador,
} from '../collaborator/dados-pessoais';
import { LoginTokenDTO } from '../../user/dto/login-token.dto.input';
import { GoogleAuthService } from '../../user/google/google-auth.service';
import { tem } from 'src/modules/role/permissoes-efetivas';
import { Permissions } from 'src/modules/role/permissions/permissions';
import { comRetentativaEmDeadlock } from 'src/utils/retry-on-deadlock';
import {
  lockRepresentativeChange,
  setRepresentative,
} from '../partnerPrepCourse/representative/representative-change';

/**
 * Convites de colaborador gravados, já com a função (card 03 de
 * `convite-de-colaborador`).
 *
 * ⚠️ **Admin do cursinho ou quem gerencia colaboradores** chega aqui — o guard
 * está no controller. Toda operação é escopada ao cursinho de quem pede.
 *
 * ⚠️ **Sem escalada:** quem não é admin (`gerenciarPermissoesCursinho`) não
 * convida com função de admin, não troca um convite para ela e não mexe num
 * convite que já é de admin — a mesma regra do card 02, pelo convite.
 */
@Injectable()
export class ConviteColaboradorService {
  private readonly logger = new Logger(ConviteColaboradorService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly partnerRepository: PartnerPrepCourseRepository,
    private readonly userService: UserService,
    private readonly collaboratorRepository: CollaboratorRepository,
    private readonly roleService: RoleService,
    private readonly emailService: EmailService,
    private readonly logPartnerRepository: LogPartnerRepository,
    private readonly googleAuthService: GoogleAuthService,
    private readonly cache: CacheService,
  ) {}

  private get repo() {
    return this.dataSource.getRepository(ConviteColaborador);
  }

  async criar(
    quemPedeId: string,
    emailInformado: string,
    roleIds: string[],
  ): Promise<ConviteDtoOutput> {
    const cursinho = await this.cursinhoDe(quemPedeId);
    const email = normalizarEmail(emailInformado);
    const roles = await this.funcoesDoCursinho(roleIds, cursinho);
    await this.semEscalada(quemPedeId, roles);

    /*
      ⚠️ Outro cursinho só bloqueia se a pessoa está **ativa** nele
      (tickets/077 02). Neste cursinho qualquer vínculo bloqueia: a inativa é
      reativada, para não ter dois vínculos no mesmo lugar.
    */
    const usuario = await this.userService.findOneBy({ email });
    if (usuario) {
      const impedimento = impedimentoDoVinculo(
        await this.collaboratorRepository.vinculosDoUsuario(usuario.id),
        cursinho.id,
      );
      if (impedimento) {
        throw new HttpException(
          IMPEDIMENTO_AO_CONVIDAR[impedimento],
          HttpStatus.CONFLICT,
        );
      }
    }

    const { token, hash } = gerarTokenDeConvite();
    const agora = new Date();
    let convite: ConviteColaborador;
    try {
      /*
        ⚠️ **Deadlock no duplo clique.** Três POSTs iguais ao mesmo tempo:
        cada transação faz UPDATE (trava o intervalo da chave no índice único),
        SELECT e INSERT; o InnoDB detecta o ciclo e mata uma delas com
        `ER_LOCK_DEADLOCK`, que saía como 500 (CI 2026-10-20, run 39375210546).
        Repetir a transação resolve: na segunda vez o convite do vencedor já
        existe e a resposta é o 409 de sempre.
      */
      convite = await comRetentativaEmDeadlock(() =>
        this.dataSource.transaction(async (manager) => {
          const repo = manager.getRepository(ConviteColaborador);
          /*
          ⚠️ O pendente VENCIDO ocupa a `chave_ativa` — vira `expirado` aqui,
          na mesma transação, e libera a chave para o novo.
        */
          await repo.update(
            {
              email,
              partnerPrepCourseId: cursinho.id,
              status: StatusDoConvite.pendente,
              expiraEm: LessThanOrEqual(agora),
            },
            { status: StatusDoConvite.expirado },
          );
          const vigente = await repo.findOne({
            where: {
              email,
              partnerPrepCourseId: cursinho.id,
              status: StatusDoConvite.pendente,
            },
          });
          if (vigente) {
            throw new HttpException(
              `Já existe um convite pendente para este email, válido até ${dataCurta(vigente.expiraEm)}.`,
              HttpStatus.CONFLICT,
            );
          }
          return await repo.save(
            repo.create({
              email,
              partnerPrepCourseId: cursinho.id,
              roles,
              convidadoPorId: quemPedeId,
              tokenHash: hash,
              status: StatusDoConvite.pendente,
              expiraEm: new Date(agora.getTime() + VALIDADE_DO_CONVITE_MS),
            }),
          );
        }),
      );
    } catch (erro) {
      /*
        ⚠️ **A corrida que a checagem acima não fecha.** Duas requisições iguais
        passam juntas pelo `findOne` — o índice único da `chave_ativa` recusa
        a segunda, e aqui ela vira a mesma mensagem.
      */
      if ((erro as { code?: string })?.code === 'ER_DUP_ENTRY') {
        throw new HttpException(
          'Já existe um convite pendente para este email.',
          HttpStatus.CONFLICT,
        );
      }
      throw erro;
    }

    const quemPede = await this.nomeDe(quemPedeId, cursinho);
    await this.enviar(
      convite,
      token,
      usuario ?? null,
      cursinho,
      roles,
      quemPede,
    );
    await this.registrar(
      cursinho.id,
      `Convite enviado para ${email} como ${funcoesEmTexto(nomes(roles), true)}`,
    );
    return this.paraSaida(convite, roles, quemPede);
  }

  async listar(quemPedeId: string): Promise<ConviteDtoOutput[]> {
    const cursinho = await this.cursinhoDe(quemPedeId);
    const convites = await this.repo.find({
      // o de representante é da administração do projeto (tickets/075 02)
      where: {
        partnerPrepCourseId: cursinho.id,
        type: InviteType.collaborator,
      },
      relations: ['roles'],
      order: { createdAt: 'DESC' },
    });
    const quemConvidou = await this.collaboratorRepository.nomesNoCursinho(
      [...new Set(convites.map((c) => c.convidadoPorId).filter(Boolean))],
      cursinho.id,
    );
    return convites.map((c) =>
      this.paraSaida(
        c,
        funcoesDoConvite(c),
        quemConvidou.get(c.convidadoPorId) ?? null,
      ),
    );
  }

  /**
   * Manda o convite de novo.
   *
   * ⚠️ **Token novo — o link anterior deixa de valer.** Só o mais recente
   * funciona: um link antigo encaminhado para outra pessoa morre aqui. E a
   * validade recomeça: são 7 dias a partir do reenvio.
   */
  async reenviar(quemPedeId: string, id: string): Promise<ConviteDtoOutput> {
    const cursinho = await this.cursinhoDe(quemPedeId);
    const convite = await this.pendenteDoCursinho(id, cursinho);
    await this.semEscalada(quemPedeId, paraEscalada(convite));

    const { token, hash } = gerarTokenDeConvite();
    convite.tokenHash = hash;
    convite.expiraEm = new Date(Date.now() + VALIDADE_DO_CONVITE_MS);
    await this.repo.update(
      { id: convite.id },
      { tokenHash: convite.tokenHash, expiraEm: convite.expiraEm },
    );

    const [usuario, quemPede, quemConvidou] = await Promise.all([
      this.userService.findOneBy({ email: convite.email }),
      this.nomeDe(quemPedeId, cursinho),
      this.nomeDe(convite.convidadoPorId, cursinho),
    ]);
    await this.enviar(
      convite,
      token,
      usuario ?? null,
      cursinho,
      funcoesDoConvite(convite),
      quemPede,
    );
    await this.registrar(
      cursinho.id,
      `Convite reenviado para ${convite.email}`,
    );
    return this.paraSaida(convite, funcoesDoConvite(convite), quemConvidou);
  }

  /**
   * ⚠️ **Sem reenviar o email**: a página do link lê a função do banco na hora,
   * então o convite já enviado passa a mostrar a nova.
   */
  async trocarFuncao(
    quemPedeId: string,
    id: string,
    roleIds: string[],
  ): Promise<ConviteDtoOutput> {
    const cursinho = await this.cursinhoDe(quemPedeId);
    const convite = await this.pendenteDoCursinho(id, cursinho);
    const roles = await this.funcoesDoCursinho(roleIds, cursinho);
    await this.semEscalada(quemPedeId, paraEscalada(convite));
    await this.semEscalada(quemPedeId, roles);

    // tickets/066 07b: troca a lista só se ainda estiver pendente — um aceite,
    // cancelamento ou reenvio no meio não é desfeito (a trava segura a linha
    // até o fim da troca).
    await this.dataSource.transaction(async (m) => {
      const [pendente] = await m.query(
        'SELECT id FROM convites_colaborador WHERE id = ? AND status = ? FOR UPDATE',
        [convite.id, StatusDoConvite.pendente],
      );
      if (!pendente) {
        throw new HttpException(
          'Este convite não está mais pendente.',
          HttpStatus.BAD_REQUEST,
        );
      }
      await m.query(
        'DELETE FROM convites_colaborador_roles WHERE convite_id = ?',
        [convite.id],
      );
      await m.query(
        `INSERT INTO convites_colaborador_roles (convite_id, role_id) VALUES ${roles
          .map(() => '(?, ?)')
          .join(', ')}`,
        roles.flatMap((r) => [convite.id, r.id]),
      );
    });
    convite.roles = roles;
    await this.registrar(
      cursinho.id,
      `Funções do convite de ${convite.email} alteradas para ${funcoesEmTexto(nomes(roles), true)}`,
    );
    return this.paraSaida(
      convite,
      roles,
      await this.nomeDe(convite.convidadoPorId, cursinho),
    );
  }

  async cancelar(quemPedeId: string, id: string): Promise<void> {
    const cursinho = await this.cursinhoDe(quemPedeId);
    const convite = await this.pendenteDoCursinho(id, cursinho);
    await this.semEscalada(quemPedeId, paraEscalada(convite));

    await this.repo.update(
      { id: convite.id },
      { status: StatusDoConvite.cancelado },
    );
    await this.registrar(cursinho.id, `Convite de ${convite.email} cancelado`);
  }

  /**
   * O que a página do link mostra, antes de qualquer login (cards 04 e 05).
   *
   * ⚠️ **Público, mas só pelo token** — 32 bytes aleatórios, não dá para
   * adivinhar. Expõe só o necessário para a pessoa decidir: cursinho, função,
   * o email convidado (o cadastro do card 05 o trava) e se já existe conta.
   */
  async porToken(token: string): Promise<ConvitePorTokenDtoOutput> {
    const convite = await this.pelaChave(token);
    const usuario = await this.userService.findOneBy({ email: convite.email });
    return {
      type: convite.type,
      nomeCursinho: convite.partnerPrepCourse?.geo?.name ?? '',
      funcoes: nomes(funcoesDoConvite(convite)),
      email: convite.email,
      situacao: situacaoDoConvite(convite, new Date()),
      expiraEm: convite.expiraEm,
      temConta: !!usuario,
    };
  }

  /**
   * Aceita o convite: vira colaborador do cursinho JÁ COM A FUNÇÃO (card 04).
   *
   * ⚠️ **Quem aceita é a pessoa LOGADA, e o token não autentica nada.** Antes,
   * o link do convite era um JWT que servia de login (card 01).
   *
   * ⚠️ **O email do convite tem de ser o da conta** — senão quem recebe o link
   * encaminhado entra no cursinho com a conta dele.
   *
   * `dados` é o nome e o telefone do colaborador, que a pessoa preenche no
   * aceite — a conta não é copiada (tickets/074 02 e 05).
   */
  async aceitar(
    userId: string,
    token: string,
    dados: CollaboratorPersonalDataDtoInput,
  ): Promise<void> {
    const convite = await this.pelaChave(token);
    const situacao = situacaoDoConvite(convite, new Date());
    if (situacao !== 'pendente') {
      throw new HttpException(
        mensagemDaSituacao(situacao, convite.type),
        HttpStatus.BAD_REQUEST,
      );
    }

    const usuario = await this.userService.findOneBy({ id: userId });
    if (!usuario || normalizarEmail(usuario.email) !== convite.email) {
      throw new HttpException(
        `Este convite foi enviado para ${convite.email}. Entre com essa conta para aceitá-lo.`,
        HttpStatus.FORBIDDEN,
      );
    }

    /*
      ⚠️ **De novo, e não só no convite**: a pessoa pode ter virado
      colaboradora de outro cursinho entre o convite e o aceite.
    */
    await this.recusarSeImpedido(userId, convite.partnerPrepCourseId);

    try {
      await comRetentativaEmDeadlock(() =>
        this.dataSource.transaction((manager) =>
          this.vincular(manager, convite, userId, dados),
        ),
      );
    } catch (erro) {
      throw this.traduzirCorrida(erro);
    }
    await this.limparCacheDaPagina(convite.partnerPrepCourseId);

    await this.registrar(
      convite.partnerPrepCourseId,
      `${nomeDoColaborador(dadosPessoaisDoUsuario(dados))} (${usuario.email}) aceitou o convite como ${funcoesEmTexto(nomes(funcoesDoConvite(convite)), true)}${sufixoDoRepresentante(convite)}`,
    );
  }

  /**
   * Cadastro pelo convite (card 05): cria a conta E aceita o convite, na
   * MESMA transação — e sai logado.
   *
   * ⚠️ **Sem a etapa de confirmar email**: o clique no link mandado àquele
   * email já prova que ele é da pessoa. Por isso o email tem de ser o do
   * convite — senão um convite para `a@x.com` criaria conta confirmada para
   * `b@y.com`.
   *
   * ⚠️ **Se o vínculo falha, a conta não é criada.** Criar a conta e deixar o
   * convite pendurado confundiria a pessoa.
   */
  async cadastrar(
    token: string,
    dados: Omit<CadastrarPeloConviteDtoInput, 'token'>,
  ): Promise<LoginTokenDTO> {
    const convite = await this.conviteParaCadastro(token, dados.email);
    return this.criarContaEVincular(
      convite,
      (manager) =>
        this.userService.createUser(
          { ...dados, email: convite.email },
          { manager, emailConfirmado: true },
        ),
      dados,
      'criou a conta pelo convite',
    );
  }

  /**
   * Cadastro pelo convite **com o Google** (card 05 de `login-com-google`): o
   * mesmo do `cadastrar`, com o email e o `googleId` vindos do cadastro
   * pendente do Google (cookie `google_cadastro`), e sem senha.
   *
   * ⚠️ **O email do Google tem de ser o do convite** — a mesma regra do email
   * travado: o convite prova só aquele email.
   */
  async cadastrarPeloGoogle(
    tokenDoCadastro: string | undefined,
    dados: CadastrarPeloConviteComGoogleDtoInput,
  ): Promise<LoginTokenDTO> {
    const { perfil, convite: tokenDoConvite } =
      await this.googleAuthService.lerCadastro(tokenDoCadastro);
    if (!tokenDoConvite) {
      throw new HttpException(
        'Este cadastro não veio de um convite.',
        HttpStatus.BAD_REQUEST,
      );
    }
    const convite = await this.conviteParaCadastro(
      tokenDoConvite,
      perfil.email,
    );
    return this.criarContaEVincular(
      convite,
      (manager) =>
        this.userService.createUser(
          { ...dados, email: convite.email },
          { manager, emailConfirmado: true, googleId: perfil.googleId },
        ),
      dados,
      'criou a conta pelo Google, pelo convite,',
    );
  }

  /** O convite, se ainda vale para criar a conta de `email`. */
  private async conviteParaCadastro(
    token: string,
    email: string,
  ): Promise<ConviteColaborador> {
    const convite = await this.pelaChave(token);
    const situacao = situacaoDoConvite(convite, new Date());
    if (situacao !== 'pendente') {
      throw new HttpException(
        mensagemDaSituacao(situacao, convite.type),
        HttpStatus.BAD_REQUEST,
      );
    }
    if (normalizarEmail(email) !== convite.email) {
      throw new HttpException(
        `O cadastro por este convite tem de usar o email ${convite.email}.`,
        HttpStatus.BAD_REQUEST,
      );
    }
    if (await this.userService.findOneBy({ email: convite.email })) {
      throw new HttpException(
        'Já existe uma conta com este email — entre com ela para aceitar o convite.',
        HttpStatus.CONFLICT,
      );
    }
    return convite;
  }

  /**
   * ⚠️ **Se o vínculo falha, a conta não é criada** — mesma transação.
   * Criar a conta e deixar o convite pendurado confundiria a pessoa.
   *
   * O nome e o telefone vão só para o colaborador (tickets/073 05b).
   */
  private async criarContaEVincular(
    convite: ConviteColaborador,
    criarConta: (manager: EntityManager) => Promise<User>,
    dados: CadastrarPeloConviteComGoogleDtoInput,
    comoEntrou: string,
  ): Promise<LoginTokenDTO> {
    const doColaborador = { ...dados, useSocialName: !!dados.socialName };
    let userId: string;
    try {
      await comRetentativaEmDeadlock(() =>
        this.dataSource.transaction(async (manager) => {
          const usuario = await criarConta(manager);
          userId = usuario.id;
          await this.vincular(manager, convite, usuario.id, doColaborador);
        }),
      );
    } catch (erro) {
      throw this.traduzirCorrida(erro);
    }
    await this.limparCacheDaPagina(convite.partnerPrepCourseId);

    const usuario = await this.userService.findOneBy({ id: userId! });
    await this.registrar(
      convite.partnerPrepCourseId,
      `${nomeDoColaborador(dadosPessoaisDoUsuario(doColaborador))} (${usuario.email}) ${comoEntrou} e entrou como ${funcoesEmTexto(nomes(funcoesDoConvite(convite)), true)}${sufixoDoRepresentante(convite)}`,
    );
    return await this.userService.emitirSessao(usuario);
  }

  /**
   * Liga a pessoa ao cursinho com a função — o miolo do aceite e do cadastro.
   *
   * ⚠️ O convite é marcado `aceito` **condicionado a `pendente`**: dois
   * aceites em paralelo, o segundo não acha mais o pendente e não escreve.
   *
   * ⚠️ Trava o usuário **antes** e confere os vínculos de novo (tickets/077
   * 02): o índice único não barra um segundo vínculo no mesmo cursinho quando o
   * primeiro está inativo. É a mesma trava de ativar, inativar e excluir.
   */
  private async vincular(
    manager: EntityManager,
    convite: ConviteColaborador,
    userId: string,
    dados: Parameters<typeof dadosPessoaisDoUsuario>[0],
  ): Promise<void> {
    const ehRepresentante = convite.type === InviteType.representative;
    let representanteAtual: string | null = null;
    if (ehRepresentante) {
      representanteAtual = await lockRepresentativeChange(
        manager,
        convite.partnerPrepCourseId,
        [userId, convite.previousRepresentativeId],
      );
    } else {
      await manager.query('SELECT id FROM users WHERE id = ? FOR UPDATE', [
        userId,
      ]);
    }
    await this.recusarSeImpedido(userId, convite.partnerPrepCourseId, manager);
    const { affected } = await manager
      .getRepository(ConviteColaborador)
      .update(
        { id: convite.id, status: StatusDoConvite.pendente },
        { status: StatusDoConvite.aceito, aceitoPorId: userId },
      );
    if (!affected) {
      throw new HttpException(
        'Este convite já foi usado.',
        HttpStatus.CONFLICT,
      );
    }
    await manager.getRepository(Collaborator).save(
      manager.getRepository(Collaborator).create({
        user: { id: userId } as User,
        partnerPrepCourse: {
          id: convite.partnerPrepCourseId,
        } as PartnerPrepCourse,
        // a do representante quem grava é o `setRepresentative`
        description: '',
        ...dadosPessoaisDoUsuario(dados),
      }),
    );
    // tickets/066 07b (D6): as funções do convite entram; quem já tinha
    // perfil de plataforma fica com ele — menos, no de colaborador, o base que
    // administraria o cursinho (tickets/075 02). Perfil de QUALQUER cursinho sai: quem
    // aceita não é colaborador ativo de nenhum (conferido antes). As funções de
    // um vínculo inativo estão guardadas nele, e não aqui.
    await gravarPerfisNoEscopo(
      manager,
      userId,
      ehRepresentante ? 'cursinhos' : 'cursinho-novo',
      funcoesDoConvite(convite).map((r) => r.id),
    );
    if (ehRepresentante) {
      // tickets/075 02: o antigo só muda se ainda for o de quando se convidou
      const anterior = convite.previousRepresentativeId;
      await setRepresentative(
        manager,
        convite.partnerPrepCourseId,
        userId,
        anterior && anterior === representanteAtual
          ? {
              userId: anterior,
              roleIds: convite.previousRepresentativeRoles.map((r) => r.id),
            }
          : null,
      );
    }
  }

  /** A página pública mostra quem entrou e quem representa. */
  private async limparCacheDaPagina(cursinhoId: string): Promise<void> {
    try {
      await this.cache.del(chaveDosColaboradoresDoCursinho(cursinhoId));
    } catch (err) {
      this.logger.warn(`Cache da página não foi limpo: ${err}`);
    }
  }

  private async recusarSeImpedido(
    userId: string,
    cursinhoId: string,
    manager?: EntityManager,
  ): Promise<void> {
    const impedimento = impedimentoDoVinculo(
      await this.collaboratorRepository.vinculosDoUsuario(userId, manager),
      cursinhoId,
    );
    if (impedimento) {
      throw new HttpException(
        IMPEDIMENTO_AO_ACEITAR[impedimento],
        HttpStatus.CONFLICT,
      );
    }
  }

  /** ⚠️ O índice único do colaborador ativo fecha a corrida com outro vínculo. */
  private traduzirCorrida(erro: unknown): unknown {
    return (erro as { code?: string })?.code === 'ER_DUP_ENTRY'
      ? new HttpException(
          'Você já é colaborador ativo de um cursinho.',
          HttpStatus.CONFLICT,
        )
      : erro;
  }

  /** O convite pelo token do link — 404 se não existir. */
  private async pelaChave(token: string): Promise<ConviteColaborador> {
    const convite = await this.repo.findOne({
      where: { tokenHash: hashDoToken(token) },
      relations: [
        'roles',
        'previousRepresentativeRoles',
        'partnerPrepCourse',
        'partnerPrepCourse.geo',
      ],
    });
    if (!convite) {
      throw new HttpException(
        'Convite não encontrado. Ele pode ter sido reenviado — use o link do email mais recente.',
        HttpStatus.NOT_FOUND,
      );
    }
    return convite;
  }

  private async cursinhoDe(quemPedeId: string): Promise<PartnerPrepCourse> {
    const cursinho = await this.partnerRepository.findOneByUserId(quemPedeId);
    if (!cursinho) {
      throw new HttpException(
        'Cursinho parceiro não encontrado',
        HttpStatus.NOT_FOUND,
      );
    }
    return cursinho;
  }

  /**
   * ⚠️ **Quem só gerencia colaboradores não chega à função de admin.** Sem isto,
   * convidaria alguém — ou um segundo email seu — com
   * `gerenciarPermissoesCursinho`, e viraria admin pelo convite.
   */
  private async semEscalada(quemPedeId: string, roles: Role[] | undefined) {
    // tickets/066 07b: basta UMA função de admin no convite
    if (!roles?.some((r) => r.gerenciarPermissoesCursinho)) return;
    const quemPede = await this.userService.findOneBy({ id: quemPedeId });
    if (tem(quemPede?.roles, Permissions.gerenciarPermissoesCursinho)) return;
    throw new HttpException(
      'Só o administrador do cursinho pode convidar para uma função de administração.',
      HttpStatus.FORBIDDEN,
    );
  }

  /**
   * ⚠️ Só funções DESTE cursinho — nem de outro, nem da plataforma. tickets/066
   * 07b (D4): de 1 a 5, sem repetidas (convite sem função não existe).
   */
  private async funcoesDoCursinho(
    roleIds: string[],
    cursinho: PartnerPrepCourse,
  ): Promise<Role[]> {
    if (roleIds.length === 0) {
      throw new HttpException(
        'Escolha ao menos uma função.',
        HttpStatus.BAD_REQUEST,
      );
    }
    conferirListaDePerfis(roleIds);
    const roles = await Promise.all(
      roleIds.map((id) => this.roleService.findOneByIdWithPartner(id)),
    );
    if (roles.some((r) => !r || r.partnerPrepCourse?.id !== cursinho.id)) {
      throw new HttpException(
        'Todas as funções têm de ser deste cursinho.',
        HttpStatus.BAD_REQUEST,
      );
    }
    return roles;
  }

  /**
   * O convite, do cursinho de quem pede, ainda válido.
   *
   * ⚠️ De outro cursinho responde 404, e não 403 — não confirma que o id
   * existe.
   */
  private async pendenteDoCursinho(
    id: string,
    cursinho: PartnerPrepCourse,
  ): Promise<ConviteColaborador> {
    const convite = await this.repo.findOne({
      where: {
        id,
        partnerPrepCourseId: cursinho.id,
        // ⚠️ senão o gestor trocaria a função ou cancelaria o convite do admin
        type: InviteType.collaborator,
      },
      relations: ['roles'],
    });
    if (!convite) {
      throw new HttpException('Convite não encontrado', HttpStatus.NOT_FOUND);
    }
    if (situacaoDoConvite(convite, new Date()) !== 'pendente') {
      throw new HttpException(
        'Este convite não está mais pendente.',
        HttpStatus.BAD_REQUEST,
      );
    }
    return convite;
  }

  /** Nome de quem convidou, como colaborador deste cursinho (tickets/074 06). */
  private async nomeDe(
    userId: string | null,
    cursinho: PartnerPrepCourse,
  ): Promise<string | null> {
    if (!userId) return null;
    const nomes = await this.collaboratorRepository.nomesNoCursinho(
      [userId],
      cursinho.id,
    );
    return nomes.get(userId) ?? null;
  }

  private async enviar(
    convite: ConviteColaborador,
    token: string,
    usuario: User | null,
    cursinho: PartnerPrepCourse,
    roles: Role[],
    quemPede: string | null,
  ) {
    await this.emailService.sendConviteColaborador({
      email: convite.email,
      nome: usuario?.nickname ?? null,
      nomeGestor: quemPede ?? 'A coordenação',
      nomeCursinho: cursinho.geo?.name ?? '',
      funcao: funcoesEmTexto(nomes(roles)),
      token,
      temConta: !!usuario,
      validoAte: dataCurta(convite.expiraEm),
    });
    this.logger.log(
      JSON.stringify({
        event: 'conviteColaborador',
        conviteId: convite.id,
        partnerId: cursinho.id,
        temConta: !!usuario,
      }),
    );
  }

  private async registrar(partnerId: string, description: string) {
    const log = new LogPartner();
    log.partnerId = partnerId;
    log.description = description;
    await this.logPartnerRepository.create(log);
  }

  private paraSaida(
    convite: ConviteColaborador,
    roles: Role[],
    convidadoPor: string | null,
  ): ConviteDtoOutput {
    const funcoes = perfisParaSaida(roles).map((r) => ({
      id: r.id,
      nome: r.name,
    }));
    return {
      id: convite.id,
      email: convite.email,
      funcoes,
      convidadoPor: convidadoPor ?? '',
      situacao: situacaoDoConvite(convite, new Date()),
      expiraEm: convite.expiraEm,
      createdAt: convite.createdAt,
    };
  }
}

/** tickets/066 07b: as funções do convite (a coluna única saiu no 09c). */
function funcoesDoConvite(c: ConviteColaborador): Role[] {
  return c.roles ?? [];
}

/** Para o histórico do cursinho (tickets/075 02). */
function sufixoDoRepresentante(c: ConviteColaborador): string {
  return c.type === InviteType.representative
    ? ' e passou a representar o cursinho'
    : '';
}

/** Para a escalada: as funções do convite. */
function paraEscalada(c: ConviteColaborador): Role[] {
  return funcoesDoConvite(c);
}

/** Os nomes na ordem das saídas (o principal primeiro). */
function nomes(roles: Role[] | undefined): string[] {
  return perfisParaSaida(roles).map((r) => r.name);
}
