import { PushService } from '../push/push.service';
import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { Profile } from './enums/profile.enum';
import { JwtService } from '@nestjs/jwt';
import { AggregatePeriodDtoInput } from 'src/shared/dtos/aggregate-period.dto.input';
import { GetAllDtoOutput } from 'src/shared/dtos/get-all.dto.output';
import { BaseService } from 'src/shared/modules/base/base.service';
import { CacheService } from 'src/shared/modules/cache/cache.service';
import { EnvService } from 'src/shared/modules/env/env.service';
import { EmailService } from 'src/shared/services/email/email.service';
import { DiscordWebhook } from 'src/shared/services/webhooks/discord';
import { CollaboratorFrenteRepository } from '../prepCourse/collaborator/collaborator-frente.repository';
import { CollaboratorRepository } from '../prepCourse/collaborator/collaborator.repository';
import { AfinidadeDto } from '../prepCourse/collaborator/dtos/collaborator-frentes.dto.output';
import { StudentCourseRepository } from '../prepCourse/studentCourse/student-course.repository';
import { chavesDoToken, tem } from '../role/permissoes-efetivas';
import { Permissions } from '../role/permissions/permissions';
import { FrenteProxyService } from '../simulado/frente/frente.service';
import { MateriaProxyService } from '../simulado/materia/materia.service';
import { AggregateUserLastAcessDtoOutput } from './dto/aggregate-user-last-acess.dto.output';
import { AggregateUserPeriodDtoOutput } from './dto/aggregate-user-period.dto.output';
import { AggregateUsersByRoleDtoOutput } from './dto/aggregate-users-by-role.dto.output';
import { CreateUserDtoInput } from './dto/create.dto.input';
import { GetUserDtoInput } from './dto/get-user.dto.input';
import { LoginTokenDTO } from './dto/login-token.dto.input';
import { LoginDtoInput } from './dto/login.dto.input';
import { ResetPasswordDtoInput } from './dto/reset-password.dto.input';
import { SearchUsersDtoInput } from './dto/search-users.dto.input';
import { SearchUsersDtoOutput } from './dto/search-users.dto.output';
import { UpdateUserDTOInput } from './dto/update.dto.input';
import { UserDtoOutput } from './dto/user.dto.output';
import { UserWithRoleName } from './dto/userWithRoleName';
import { CreateFlow } from './enum/create-flow';
import { ProfileDetectorService } from './services/profile-detector.service';
import { RefreshTokenService } from './services/refresh-token.service';
import { User } from './user.entity';
import { conferirListaDePerfis, perfisParaSaida } from './perfis';
import { UserRepository } from './user.repository';
import { PropositoDoToken } from 'src/shared/auth/token-de-email';
import { EntityManager } from 'typeorm';

@Injectable()
export class UserService extends BaseService<User> {
  constructor(
    private readonly userRepository: UserRepository,
    private readonly jwtService: JwtService,
    private readonly emailService: EmailService,
    private readonly collaboratorRepository: CollaboratorRepository,
    private readonly collaboratorFrenteRepository: CollaboratorFrenteRepository,
    private readonly frenteProxyService: FrenteProxyService,
    private readonly materiaProxyService: MateriaProxyService,
    private readonly studentCourseRepository: StudentCourseRepository,
    private readonly discordWebhook: DiscordWebhook,
    private readonly envService: EnvService,
    private readonly cache: CacheService,
    private readonly refreshTokenService: RefreshTokenService,
    private readonly profileDetector: ProfileDetectorService,
    private readonly pushService: PushService,
  ) {
    super(userRepository);
  }
  private readonly logger = new Logger(UserService.name);

  async create(userDto: CreateUserDtoInput): Promise<void> {
    const user = await this.createUser(userDto);
    const token = await this.jwtService.signAsync(
      {
        user: { id: user.id, flow: CreateFlow.DEFAULT },
        typ: PropositoDoToken.confirmarEmail,
      },
      { expiresIn: '2h' },
    );
    await this.emailService.sendCreateUser(user, token);
  }

  /**
   * @param opcoes.manager ⚠️ cria DENTRO da transação de quem chama — o
   *   cadastro pelo convite (card 05 de `convite-de-colaborador`) cria a conta
   *   e o vínculo com o cursinho juntos: se o vínculo falha, a conta não fica.
   * @param opcoes.emailConfirmado ⚠️ só o convite e o Google: o clique no
   *   link mandado àquele email, ou o Google, já provam que ele é da pessoa.
   * @param opcoes.googleId conta criada pelo Google (card 02 de
   *   `login-com-google`) — nasce vinculada e sem senha.
   */
  async createUser(
    userDto: CreateUserDtoInput,
    opcoes: {
      manager?: EntityManager;
      emailConfirmado?: boolean;
      googleId?: string;
    } = {},
  ) {
    try {
      // Validação de senha
      if (userDto.password !== userDto.password_confirmation) {
        throw new HttpException('As senhas não coincidem', HttpStatus.CONFLICT);
      }

      // Validação de idade mínima
      const birthDate = new Date(userDto.birthday);
      const today = new Date();
      const age = today.getFullYear() - birthDate.getFullYear();
      const monthDiff = today.getMonth() - birthDate.getMonth();
      const dayDiff = today.getDate() - birthDate.getDate();

      const hasMinAge =
        age > 14 ||
        (age === 14 && (monthDiff > 0 || (monthDiff === 0 && dayDiff >= 0)));

      if (!hasMinAge) {
        throw new HttpException(
          'Você deve ter no mínimo 14 anos para se cadastrar',
          HttpStatus.BAD_REQUEST,
        );
      }

      // Criação do usuário
      const newUser = this.convertDtoToDomain(userDto);
      if (userDto.socialName) newUser.useSocialName = true;
      // `null` = confirmado; o default da coluna (agora) é "aguardando".
      if (opcoes.emailConfirmado) newUser.emailConfirmSended = null;
      if (opcoes.googleId) newUser.googleId = opcoes.googleId;

      // tickets/066 05a: conta nova nasce **sem perfil** (era o `aluno`).
      // A gravação dupla zera a coluna antiga na mesma transação.
      const salvar = async (m: EntityManager) => {
        const novo = await m
          .getRepository(User)
          .save(m.getRepository(User).create(newUser));
        await this.userRepository.definirPerfis(novo.id, [], m);
        // quem chama emite a sessão com os perfis (ex.: cadastro pelo Google)
        novo.roles = [];
        return novo;
      };
      const user = opcoes.manager
        ? await salvar(opcoes.manager)
        : await this.userRepository.transacao(salvar);

      this.logger.log('User created: ' + user.id + ' - ' + user.email);
      return user;
    } catch (error) {
      const env = this.envService.get('NODE_ENV');
      if (env !== 'test') {
        await this.discordWebhook.sendMessage(
          `Erro ao criar usuário: ${error}`,
        );
      }
      this.logger.error(`Erro ao criar usuário: ${error}`);
      /*
        ⚠️ **`ER_DUP_ENTRY`, e não `23505`** (o código do Postgres, que nunca
        chega: o banco é MySQL/MariaDB). O email repetido comum já é barrado
        pelo `@EmailUnique` do DTO; este é o que sobra — dois cadastros iguais
        ao mesmo tempo passam juntos pelo validador, e o índice único decide.
        Com o código errado, essa corrida virava 500. Mesma checagem do
        `google-auth.service` e do `convite-colaborador.service`.
      */
      if (error?.code === 'ER_DUP_ENTRY') {
        throw new HttpException('Email já cadastrado', HttpStatus.CONFLICT);
      }
      throw error;
    }
  }

  async confirmEmail(id: string) {
    const user = await this.userRepository.findOneBy({ id });
    if (!user) {
      throw new HttpException('User not found', HttpStatus.NOT_FOUND);
    }
    if (!user.emailConfirmSended) {
      throw new HttpException('Email already valided', HttpStatus.CONFLICT);
    }
    this.logger.log('User confirmed email: ' + user.email);
    user.emailConfirmSended = null;
    user.password = undefined;
    await this._repository.update(user);
    return this.getAccessToken(user);
  }

  async signIn(loginInput: LoginDtoInput): Promise<LoginTokenDTO> {
    const bcrypt = await import('bcrypt');
    const userFullInfo = await this.userRepository.findOneBy({
      email: loginInput.email,
    });
    if (!userFullInfo || userFullInfo.deletedAt != null) {
      throw new HttpException('User not found', HttpStatus.NOT_FOUND);
    }
    /*
      ⚠️ Conta criada pelo Google não tem senha — sem esta checagem o
      `bcrypt.compare` recebe `null` e lança.
    */
    if (!userFullInfo.password) {
      throw new HttpException(
        'Esta conta entra pelo Google — use o botão "Entrar com Google" ou redefina a senha.',
        HttpStatus.UNAUTHORIZED,
      );
    }
    if (!(await bcrypt.compare(loginInput.password, userFullInfo?.password))) {
      throw new HttpException('password invalid', HttpStatus.CONFLICT);
    }
    if (!userFullInfo.emailConfirmSended) {
      await this.userRepository.updateLastAcess(userFullInfo);
      return this.getAccessToken(userFullInfo);
    }

    if (this.haveLess2Hours(userFullInfo.emailConfirmSended))
      throw new HttpException(
        'waiting email validation',
        HttpStatus.UNAUTHORIZED,
      );
    else {
      const token = await this.jwtService.signAsync(
        {
          user: { id: userFullInfo.id, flow: CreateFlow.DEFAULT },
          typ: PropositoDoToken.confirmarEmail,
        },
        { expiresIn: '15m' },
      );
      await this.emailService.sendCreateUser(userFullInfo, token);
      userFullInfo.password = undefined;
      userFullInfo.emailConfirmSended = new Date();
      await this._repository.update(userFullInfo);
      throw new HttpException(
        'email confirmation sended',
        HttpStatus.UNAUTHORIZED,
      );
    }
  }

  async findUserById(id: string): Promise<User> {
    return await this.userRepository.findOneBy({ id });
  }

  /**
   * Nome de exibição (social, se usa) por id, numa consulta só.
   * Id sem usuário fica fora do mapa — quem chama decide o fallback.
   */
  async findNomesPorIds(ids: string[]): Promise<Map<string, string>> {
    const unicos = [...new Set(ids.filter(Boolean))];
    const usuarios = await this.userRepository.findNomesPorIds(unicos);
    return new Map(
      usuarios.map((u) => [
        u.id,
        u.useSocialName
          ? `${u.socialName} ${u.lastName}`
          : `${u.firstName} ${u.lastName}`,
      ]),
    );
  }

  async update(updateUser: UpdateUserDTOInput, id: string) {
    // tickets/068 07: com matrícula ativa, quem corrige o cadastro é o cursinho
    // (a matrícula é a fonte do que ele mostra). Senha e notificações têm rotas
    // próprias e seguem livres.
    if (await this.studentCourseRepository.findEnrolledByUserId(id)) {
      throw new HttpException(
        'Seus dados cadastrais ficam com o cursinho enquanto a matrícula estiver ativa.',
        HttpStatus.FORBIDDEN,
      );
    }
    const user = await this.userRepository.findOneBy({ id });

    const originalUser = JSON.parse(JSON.stringify(user));

    const nonNullUpdates = Object.fromEntries(
      Object.entries(updateUser).filter(([, value]) => value != null),
    );

    Object.assign(user, nonNullUpdates);

    const isChanged = JSON.stringify(originalUser) !== JSON.stringify(user);

    if (isChanged) {
      await this.atualizarComEspelho(user);
      return true;
    }
    return false;
  }

  /**
   * tickets/074 01: grava a conta e copia o que mudou para o colaborador,
   * na mesma transação. Usado por quem muda o nome da conta: `PUT /user` e a
   * inscrição em processo seletivo. O espelho sai no card 06.
   */
  async atualizarComEspelho(user: User): Promise<void> {
    await this.userRepository.transacao(async (manager) => {
      const antes = await manager
        .getRepository(User)
        .findOneByOrFail({ id: user.id });
      await this.userRepository.update(user, manager);
      await this.collaboratorRepository.espelharDadosDoUsuario(
        antes,
        user,
        manager,
      );
    });
  }

  async updateEntity(user: User) {
    await this.userRepository.update(user);
  }

  async deleteUser(id: string) {
    const user = await this.findUserById(id);
    await this.userRepository.deleteUser(user);
  }

  async forgotPassword(email: string) {
    const user = await this.userRepository.findOneBy({ email });
    const token = await this.jwtService.signAsync(
      { user: { id: user.id }, typ: PropositoDoToken.redefinirSenha },
      { expiresIn: '2h' },
    );
    await this.emailService.sendForgotPasswordMail(
      user.firstName,
      email,
      token,
    );
  }

  async reset(resetPassword: ResetPasswordDtoInput, userId: string) {
    const bcrypt = await import('bcrypt');
    const user = await this.findUserById(userId);
    if (resetPassword.password) {
      // Verifica se a senha está presente
      user.password = await bcrypt.hash(resetPassword.password, 10);
    }
    await this.userRepository.update(user);
  }

  async getvalidateGeo(): Promise<string[]> {
    return (await this.userRepository.getValidatorGeo()).map(
      (user) => user.email,
    );
  }

  async me(userId: string) {
    const collaborator = await this.collaboratorRepository.findOneByUserId(
      userId,
      { comTelefone: true },
    );
    const userDto = this.MapUsertoUserDTO(
      await this.userRepository.findOneBy({ id: userId }),
    );
    if (collaborator) {
      userDto.collaborator = true;
      userDto.collaboratorPhoto = collaborator.photo;
      userDto.collaboratorDescription = collaborator.description;
      userDto.dadosDoColaborador = {
        firstName: collaborator.firstName,
        lastName: collaborator.lastName,
        socialName: collaborator.socialName,
        useSocialName: collaborator.useSocialName,
        phone: collaborator.phone,
        ativo: collaborator.actived,
      };
      // Enriched frente data — assembled server-side (single pass optimization)
      const afinidades = await this.buildAfinidades(collaborator.id);
      userDto.collaboratorFrentes = afinidades.map((a) => a.frenteId);
      userDto.afinidades = afinidades;
    }
    userDto.profiles = await this.profileDetector.detect(userId);
    // tickets/068 07: "Meu perfil" não edita o cadastro com matrícula ativa
    // (Profile.Student = matriculado, a mesma regra do PUT /user).
    userDto.cadastroBloqueado = userDto.profiles.includes(Profile.Student);
    return userDto;
  }

  private async buildAfinidades(
    collaboratorId: string,
  ): Promise<AfinidadeDto[]> {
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
      record: (typeof records)[number];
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

  async checkUserPermission(id: string, roleName: string): Promise<boolean> {
    try {
      const user = await this.userRepository.findOneBy({ id });
      // tickets/066: a permissão vale se **algum** perfil a dá. O guard manda
      // o nome da propriedade (camelCase); fora do enum, não é permissão.
      const permissao = Permissions[roleName as keyof typeof Permissions];
      return !!permissao && tem(user.roles, permissao);
    } catch (error) {
      return false;
    }
  }

  async findAllByWithRoleName({
    page,
    limit,
    name,
    roleId,
    partnerId,
  }: GetUserDtoInput): Promise<GetAllDtoOutput<UserWithRoleName>> {
    const result = await this.userRepository.findAllBy({
      name,
      page,
      limit,
      roleId,
      partnerId,
    });

    const data = result.data.map((user) => ({
      user: {
        id: user.id,
        firstName: user.firstName,
        lastName: user.lastName,
        email: user.email,
        phone: user.phone,
        birthday: user.birthday,
        about: user.about,
        createdAt: user.createdAt,
        updatedAt: user.updatedAt,
        deletedAt: user.deletedAt,
        socialName: user.socialName,
        city: user.city,
        state: user.state,
        lgpd: user.lgpd,
        lastAccess: user.lastAccess,
      },
      // tickets/066: só a lista (roleId/roleName saíram no 09b)
      roles: perfisParaSaida(user.roles),
      // Só com o filtro de cursinho (card 06): o join só existe nele.
      ...(partnerId && user.collaborators?.length
        ? { colaborador: { ativo: user.collaborators[0].actived } }
        : {}),
    }));

    return Object.assign(new GetAllDtoOutput<UserWithRoleName>(), {
      data: data,
      page: result.page,
      limit: result.limit,
      totalItems: result.totalItems,
    });
  }

  /**
   * tickets/066 07a: o admin da plataforma troca os perfis **de plataforma**
   * do usuário (D6); os de cursinho ficam. Perfil de cursinho aqui ❌ 400 —
   * a função no cursinho é dada pela tela do cursinho.
   */
  async updateRole(
    id: string,
    roleIds: string[],
  ): Promise<{ roles: { id: string; name: string }[] }> {
    const user = await this.userRepository.findOneBy({ id });
    if (!user) {
      throw new HttpException('User not found', HttpStatus.NOT_FOUND);
    }
    conferirListaDePerfis(roleIds);
    const pedidos = await this.userRepository.perfisPedidos(roleIds);
    if (pedidos.length !== roleIds.length) {
      throw new HttpException('Role not found', HttpStatus.NOT_FOUND);
    }
    if (pedidos.some((p) => p.cursinhoId !== null)) {
      throw new HttpException(
        'Perfil de cursinho não é dado aqui: use a tela de colaboradores do cursinho.',
        HttpStatus.BAD_REQUEST,
      );
    }
    const roles = await this.userRepository.definirPerfisNoEscopo(
      id,
      'plataforma',
      roleIds,
    );
    return { roles };
  }

  /** Os perfis pedidos, com o cursinho de cada um (`null` = de plataforma). */
  perfisPedidos(ids: string[]) {
    return this.userRepository.perfisPedidos(ids);
  }

  /**
   * tickets/066 07a (D6): troca só os perfis **daquele cursinho**; os de
   * plataforma (e de outro cursinho) ficam. Quem chama já validou a lista.
   */
  async definirPerfisDoCursinho(
    userId: string,
    cursinhoId: string,
    roleIds: string[],
    conferir?: (m: EntityManager) => Promise<void>,
  ): Promise<{ id: string; name: string }[]> {
    return await this.userRepository.definirPerfisNoEscopo(
      userId,
      { cursinhoId },
      roleIds,
      conferir,
    );
  }

  async aggregateUsersByPeriod({
    groupBy,
  }: AggregatePeriodDtoInput): Promise<AggregateUserPeriodDtoOutput[]> {
    // return this.userRepository.aggregateUsersByPeriod(groupBy);
    return await this.cache.wrap<AggregateUserPeriodDtoOutput[]>(
      `aggregateUsersByPeriod:${groupBy}`,
      async () => await this.userRepository.aggregateUsersByPeriod(groupBy),
    );
  }

  async aggregateUsersByRole(partnerId?: string, baseOnly?: boolean) {
    const cacheKey = `aggregateUsersByRole:${partnerId ?? 'all'}:${baseOnly ?? false}`;
    return await this.cache.wrap<AggregateUsersByRoleDtoOutput[]>(
      cacheKey,
      async () =>
        await this.userRepository.aggregateUsersByRole(partnerId, baseOnly),
    );
  }

  async aggregateUsersByLastAcess({ groupBy }: AggregatePeriodDtoInput) {
    return await this.cache.wrap<AggregateUserLastAcessDtoOutput[]>(
      `aggregateUsersByLastAcess:${groupBy}`,
      async () => await this.userRepository.aggregateUsersByLastAcess(groupBy),
    );
  }

  private convertDtoToDomain(userDto: CreateUserDtoInput): User {
    const newUser = new User();
    return Object.assign(newUser, userDto) as User;
  }

  /**
   * A sessão de login de um usuário — para quem acabou de nascer já logado
   * (cadastro pelo convite, card 05 de `convite-de-colaborador`).
   */
  async emitirSessao(user: User): Promise<LoginTokenDTO> {
    return this.getAccessToken(user);
  }

  private async getAccessToken(domain: User): Promise<LoginTokenDTO> {
    const roles = chavesDoToken(domain.roles);
    const user = this.MapUsertoUserDTO(domain);

    // Verifica se o usuário possui studentCourse cadastrado
    const hasStudentCourse = await this.studentCourseRepository.existsByUserId(
      domain.id,
    );
    if (hasStudentCourse) {
      roles.push('visualizarMinhasInscricoes');
    }

    const profiles = await this.profileDetector.detect(domain.id);

    // Gera o access token (15 minutos)
    const accessToken = await this.jwtService.signAsync({
      user,
      roles,
      profiles,
    });

    // Gera o refresh token (7 dias)
    const refreshToken = await this.refreshTokenService.generateRefreshToken(
      domain.id,
    );

    return {
      access_token: accessToken,
      refresh_token: refreshToken,
      expires_in: this.refreshTokenService.getAccessTokenExpiration(),
    };
  }

  private MapUsertoUserDTO(user: User): UserDtoOutput {
    const output = new UserDtoOutput();
    Object.assign(
      output,
      Object.keys(output).reduce((obj, key) => {
        if (user.hasOwnProperty(key)) {
          obj[key] = user[key];
        }
        return obj;
      }, {} as UserDtoOutput),
    );
    return output;
  }

  private haveLess2Hours(date: Date): boolean {
    const diff = new Date().getTime() - date.getTime();
    if (diff / 3600000 < 2) return true;
    return false;
  }

  async searchUsersByName({
    name,
  }: SearchUsersDtoInput): Promise<SearchUsersDtoOutput[]> {
    const users = await this.userRepository.searchUsersByName(name);

    return users.map((user) => ({
      id: user.id,
      name: user.useSocialName
        ? `${user.socialName} ${user.lastName}`
        : `${user.firstName} ${user.lastName}`,
      email: user.email,
      phone: user.phone,
    }));
  }

  /**
   * Renova o access token usando um refresh token válido
   */
  async refresh(refreshToken: string): Promise<LoginTokenDTO> {
    // Valida o refresh token e obtém o userId
    const userId =
      await this.refreshTokenService.validateRefreshToken(refreshToken);

    // Busca o usuário completo
    const user = await this.userRepository.findOneBy({ id: userId });

    if (!user || user.deletedAt != null) {
      throw new HttpException('Usuário não encontrado', HttpStatus.NOT_FOUND);
    }

    // Atualiza lastAccess (usuário está ativo)
    await this.userRepository.updateLastAcess(user);

    // Rotaciona o refresh token (segurança: gera novo e revoga o antigo)
    const newRefreshToken = await this.refreshTokenService.rotateRefreshToken(
      refreshToken,
      userId,
    );

    // Gera novo access token
    const roles = chavesDoToken(user.roles);
    const userDto = this.MapUsertoUserDTO(user);

    // Verifica se o usuário possui studentCourse cadastrado
    const hasStudentCourse =
      await this.studentCourseRepository.existsByUserId(userId);
    if (hasStudentCourse && !roles.includes('visualizarMinhasInscricoes')) {
      roles.push('visualizarMinhasInscricoes');
    }

    const profiles = await this.profileDetector.detect(userId);

    const accessToken = await this.jwtService.signAsync({
      user: userDto,
      roles,
      profiles,
    });

    this.logger.log(`Access token renovado para usuário: ${user.id}`);

    return {
      access_token: accessToken,
      refresh_token: newRefreshToken,
      expires_in: this.refreshTokenService.getAccessTokenExpiration(),
    };
  }

  /**
   * Faz logout revogando o refresh token
   */
  async logout(refreshToken: string): Promise<void> {
    try {
      await this.refreshTokenService.revokeRefreshToken(refreshToken);
      this.logger.log('Logout realizado com sucesso');
    } catch (error) {
      // Mesmo que o token seja inválido, não lançamos erro no logout
      this.logger.warn(`Erro ao revogar refresh token: ${error.message}`);
    }
  }

  /**
   * Faz logout de todos os dispositivos do usuário
   */
  async logoutAll(userId: string): Promise<void> {
    await this.refreshTokenService.revokeAllUserTokens(userId);
    // "Sair de tudo" inclui os avisos: senão o celular que ficou logado
    // continuaria recebendo push da conta (série pwa-push, FE-05).
    await this.pushService.desativarAparelhosDoUsuario(userId);
    this.logger.log(`Todos os tokens do usuário ${userId} foram revogados`);
  }

  async sendBulkEmail(
    message: string,
    subject: string,
    sendToAll?: boolean,
    userIds?: string[],
  ) {
    let users: User[];

    if (sendToAll) {
      // Buscar todos os usuários ativos
      users = await this.userRepository.findAllActive();
      this.logger.log(`Sending bulk email to all users (${users.length})`);
    } else {
      if (!userIds || userIds.length === 0) {
        throw new HttpException(
          'É necessário fornecer uma lista de IDs de usuários ou ativar sendToAll',
          HttpStatus.BAD_REQUEST,
        );
      }

      users = await Promise.all(
        userIds.map(async (id) => {
          const user = await this.userRepository.findOneBy({ id });
          if (!user) {
            throw new HttpException(
              `Usuário com ID ${id} não encontrado`,
              HttpStatus.NOT_FOUND,
            );
          }
          return user;
        }),
      );
    }

    const emails = users.map((user) => user.email);

    await this.emailService.sendBulkNotification(emails, subject, message);

    this.logger.log(
      `Bulk email sent to ${emails.length} users. Subject: ${subject}`,
    );
  }
}
