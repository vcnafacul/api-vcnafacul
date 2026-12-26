import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { Role } from 'src/modules/role/role.entity';
import { RoleService } from 'src/modules/role/role.service';
import {
  conferirListaDePerfis,
  gravarPerfisNoEscopo,
  perfisParaSaida,
} from 'src/modules/user/perfis';
import { User } from 'src/modules/user/user.entity';
import { UserService } from 'src/modules/user/user.service';
import { CacheService } from 'src/shared/modules/cache/cache.service';
import { EmailService } from 'src/shared/services/email/email.service';
import { comRetentativaEmDeadlock } from 'src/utils/retry-on-deadlock';
import { DataSource, EntityManager, In } from 'typeorm';
import { chaveDosColaboradoresDoCursinho } from '../../collaborator/cache-dos-colaboradores';
import { CollaboratorRepository } from '../../collaborator/collaborator.repository';
import {
  ConviteColaborador,
  InviteType,
  StatusDoConvite,
} from '../../conviteColaborador/convite-colaborador.entity';
import {
  dataCurta,
  funcoesEmTexto,
  gerarTokenDeConvite,
  impedimentoDoVinculo,
  normalizarEmail,
  situacaoDoConvite,
  VALIDADE_DO_CONVITE_MS,
} from '../../conviteColaborador/convite-colaborador.regras';
import { LogPartner } from '../log-partner/log-partner.entity';
import { LogPartnerRepository } from '../log-partner/log-partner.repository';
import { PartnerPrepCourse } from '../partner-prep-course.entity';
import { PartnerPrepCourseRepository } from '../partner-prep-course.repository';
import { ehPerfilBaseDaPlataforma } from '../permissoes-do-cursinho';
import { InviteRepresentativeDtoInput } from './dtos/invite-representative.input.dto';
import { RepresentativeInviteDtoOutput } from './dtos/representative-invite.output.dto';
import {
  lockPrepCourse,
  lockRepresentativeChange,
  otherRepresentedPrepCourse,
  RepresentativeConflict,
  setRepresentative,
} from './representative-change';

/** Um convite conferido, pronto para gravar. */
export interface PreparedInvite {
  email: string;
  user: User | null;
  roles: Role[];
  previousRepresentativeId: string | null;
  previousRepresentativeRoles: Role[];
}

/** Em aberto: o admin ainda pode reenviar ou cancelar. */
const OPEN = [StatusDoConvite.pendente, StatusDoConvite.expirado];

/**
 * O representante do cursinho, cuidado pela administração do projeto
 * (tickets/075 02): convite por email ou promoção de quem já é colaborador.
 *
 * ⚠️ O cursinho vem pelo id: quem chega aqui tem `alterarPermissao` (guard em
 * cada rota do controller) e não precisa ser colaborador.
 */
@Injectable()
export class RepresentativeService {
  private readonly logger = new Logger(RepresentativeService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly repository: PartnerPrepCourseRepository,
    private readonly userService: UserService,
    private readonly collaboratorRepository: CollaboratorRepository,
    private readonly roleService: RoleService,
    private readonly emailService: EmailService,
    private readonly logPartnerRepository: LogPartnerRepository,
    private readonly cache: CacheService,
  ) {}

  async invite(
    prepCourseId: string,
    adminId: string,
    dto: InviteRepresentativeDtoInput,
  ): Promise<RepresentativeInviteDtoOutput> {
    const prepCourse = await this.prepCourse(prepCourseId);
    const prepared = await this.prepareInvite(
      dto.email,
      dto.roleIds,
      prepCourse,
      dto.previousRepresentativeRoleIds,
    );
    const { invite, token } = await this.saveTranslatingRace(() =>
      this.dataSource.transaction(async (m) => {
        const current = await lockPrepCourse(m, prepCourseId);
        if (current !== prepared.previousRepresentativeId) throw changed();
        return await this.saveInvite(m, prepCourseId, adminId, prepared);
      }),
    );
    return await this.announce(invite, token, prepared.user, prepCourse);
  }

  /**
   * Confere email, pessoa e perfis **antes** de gravar qualquer coisa — ao criar
   * o cursinho, uma recusa não pode deixá-lo criado. `prepCourse` nulo: cursinho
   * que ainda não existe.
   */
  async prepareInvite(
    informedEmail: string,
    roleIds: string[],
    prepCourse: PartnerPrepCourse | null,
    previousRoleIds?: string[],
  ): Promise<PreparedInvite> {
    const email = normalizarEmail(informedEmail);
    const roles = await this.rolesFor(roleIds, prepCourse?.id ?? null);
    const previousRepresentativeId = prepCourse?.representative?.id ?? null;
    const user = (await this.userService.findOneBy({ email })) ?? null;
    if (user) {
      if (user.id === previousRepresentativeId) throw alreadyRepresents();
      await this.refuseIfLinked(user, prepCourse?.id ?? null);
    }
    return {
      email,
      user,
      roles,
      previousRepresentativeId,
      previousRepresentativeRoles: previousRepresentativeId
        ? await this.previousRoles(previousRoleIds, prepCourse.id)
        : [],
    };
  }

  /**
   * Grava o convite na transação `m`. Um convite de representante em aberto por
   * cursinho: o anterior é cancelado.
   *
   * ⚠️ Cancela também o convite de **colaborador** pendente para o mesmo email:
   * só cabe um pendente por email no cursinho, e o de representante já faz da
   * pessoa colaboradora.
   */
  async saveInvite(
    m: EntityManager,
    prepCourseId: string,
    adminId: string,
    prepared: PreparedInvite,
  ): Promise<{ invite: ConviteColaborador; token: string }> {
    const repo = m.getRepository(ConviteColaborador);
    await cancelOpenInvites(m, prepCourseId);
    await repo.update(
      {
        partnerPrepCourseId: prepCourseId,
        email: prepared.email,
        status: StatusDoConvite.pendente,
      },
      { status: StatusDoConvite.cancelado },
    );
    const { token, hash } = gerarTokenDeConvite();
    const invite = await repo.save(
      repo.create({
        type: InviteType.representative,
        email: prepared.email,
        partnerPrepCourseId: prepCourseId,
        roles: prepared.roles,
        previousRepresentativeId: prepared.previousRepresentativeId,
        previousRepresentativeRoles: prepared.previousRepresentativeRoles,
        convidadoPorId: adminId,
        tokenHash: hash,
        status: StatusDoConvite.pendente,
        expiraEm: new Date(Date.now() + VALIDADE_DO_CONVITE_MS),
      }),
    );
    return { invite, token };
  }

  /** Depois de gravar: manda o email e registra no histórico do cursinho. */
  async announce(
    invite: ConviteColaborador,
    token: string,
    user: User | null,
    prepCourse: PartnerPrepCourse,
    action = 'enviado',
  ): Promise<RepresentativeInviteDtoOutput> {
    const emailSent = await this.send(invite, token, user, prepCourse);
    const roles = perfisParaSaida(invite.roles).map((r) => r.name);
    await this.log(
      prepCourse.id,
      `Convite de representante ${action} para ${invite.email} como ${funcoesEmTexto(roles, true)}`,
    );
    return { ...toOutput(invite), emailSent };
  }

  /**
   * Token novo e mais 7 dias — o link anterior deixa de valer. Serve também
   * para o convite vencido.
   */
  async resend(prepCourseId: string): Promise<RepresentativeInviteDtoOutput> {
    const prepCourse = await this.prepCourse(prepCourseId);
    const invite = await this.openInvite(prepCourseId);
    const { token, hash } = gerarTokenDeConvite();
    const fields = {
      tokenHash: hash,
      status: StatusDoConvite.pendente,
      expiraEm: new Date(Date.now() + VALIDADE_DO_CONVITE_MS),
    };
    // ⚠️ condicionado a em aberto: um aceite no meio não é desfeito
    const { affected } = await this.saveTranslatingRace(() =>
      this.dataSource
        .getRepository(ConviteColaborador)
        .update({ id: invite.id, status: In(OPEN) }, fields),
    );
    if (!affected) throw noOpenInvite();
    const user = await this.userService.findOneBy({ email: invite.email });
    return await this.announce(
      Object.assign(invite, fields),
      token,
      user ?? null,
      prepCourse,
      'reenviado',
    );
  }

  async cancel(prepCourseId: string): Promise<void> {
    const invite = await this.openInvite(prepCourseId);
    const { affected } = await this.dataSource
      .getRepository(ConviteColaborador)
      .update(
        { id: invite.id, status: In(OPEN) },
        { status: StatusDoConvite.cancelado },
      );
    if (!affected) throw noOpenInvite();
    await this.log(
      prepCourseId,
      `Convite de representante para ${invite.email} cancelado`,
    );
  }

  /**
   * Quem já é colaborador deste cursinho vira representante **na hora**, sem
   * convite. Inativo aqui, é reativado.
   */
  async promote(
    prepCourseId: string,
    userId: string,
    roleIds: string[],
    previousRoleIds?: string[],
  ): Promise<void> {
    const prepCourse = await this.prepCourse(prepCourseId);
    const user = await this.userService.findOneBy({ id: userId });
    if (!user) {
      throw new HttpException('Usuário não encontrado', HttpStatus.NOT_FOUND);
    }
    const previousId = prepCourse.representative?.id ?? null;
    if (previousId === userId) throw alreadyRepresents();
    const roles = await this.rolesFor(roleIds, prepCourseId);
    const previousRoles = previousId
      ? await this.previousRoles(previousRoleIds, prepCourseId)
      : [];

    await this.saveTranslatingRace(() =>
      this.dataSource.transaction(async (m) => {
        const current = await lockRepresentativeChange(m, prepCourseId, [
          userId,
          previousId,
        ]);
        if (current !== previousId) throw changed();
        const links = await this.collaboratorRepository.vinculosDoUsuario(
          userId,
          m,
        );
        const here =
          links.find((l) => l.cursinhoId === prepCourseId && l.ativo) ??
          links.find((l) => l.cursinhoId === prepCourseId);
        if (!here?.ativo && links.some((l) => l.ativo)) {
          throw await this.activeInAnother(userId, here?.id ?? '', m);
        }
        if (!here) {
          throw new HttpException(
            'Esta pessoa não é colaboradora deste cursinho. Envie um convite de representante.',
            HttpStatus.BAD_REQUEST,
          );
        }
        if (!here.ativo) {
          await this.collaboratorRepository.reativar(
            m,
            { collaboratorId: here.id, userId, cursinhoId: prepCourseId },
            [],
          );
        }
        await gravarPerfisNoEscopo(
          m,
          userId,
          { cursinhoId: prepCourseId, comBase: true },
          roles.map((r) => r.id),
        );
        await setRepresentative(
          m,
          prepCourseId,
          userId,
          previousId
            ? { userId: previousId, roleIds: previousRoles.map((r) => r.id) }
            : null,
        );
        // o aceite de um convite em aberto desfaria esta troca
        await cancelOpenInvites(m, prepCourseId);
      }),
    );

    const names = await this.collaboratorRepository.nomesNoCursinho(
      [userId],
      prepCourseId,
    );
    await this.log(
      prepCourseId,
      `Representante alterado para ${names.get(userId)} (${user.email})`,
    );
    await this.clearPageCache(prepCourseId);
  }

  /** O convite em aberto de cada cursinho, numa consulta só. */
  async openInvites(
    prepCourseIds: string[],
  ): Promise<Map<string, RepresentativeInviteDtoOutput>> {
    if (!prepCourseIds.length) return new Map();
    const invites = await this.dataSource
      .getRepository(ConviteColaborador)
      .find({
        where: {
          partnerPrepCourseId: In(prepCourseIds),
          type: InviteType.representative,
          status: In(OPEN),
        },
        relations: ['roles'],
      });
    return new Map(invites.map((i) => [i.partnerPrepCourseId, toOutput(i)]));
  }

  /** O que o admin pode dar: perfis base e as funções do cursinho. */
  async assignableRoles(prepCourseId: string): Promise<
    {
      id: string;
      name: string;
      base: boolean;
      gerenciarPermissoesCursinho: boolean;
    }[]
  > {
    await this.prepCourse(prepCourseId);
    const [base, own] = await Promise.all([
      this.roleService.findAll(),
      this.roleService.findAllBy({
        page: 1,
        limit: 1000,
        where: { partnerPrepCourse: { id: prepCourseId } },
      }),
    ]);
    return [...base.filter((r) => r.base), ...own.data]
      .map((r) => ({
        id: r.id,
        name: r.name,
        base: r.base,
        gerenciarPermissoesCursinho: r.gerenciarPermissoesCursinho,
      }))
      .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  }

  private async prepCourse(id: string): Promise<PartnerPrepCourse> {
    const prepCourse = await this.repository.findOneById(id);
    if (!prepCourse) {
      throw new HttpException('Cursinho não encontrado', HttpStatus.NOT_FOUND);
    }
    return prepCourse;
  }

  private async openInvite(prepCourseId: string): Promise<ConviteColaborador> {
    const invite = await this.dataSource
      .getRepository(ConviteColaborador)
      .findOne({
        where: {
          partnerPrepCourseId: prepCourseId,
          type: InviteType.representative,
          status: In(OPEN),
        },
        relations: ['roles'],
      });
    if (!invite) throw noOpenInvite();
    return invite;
  }

  /** ⚠️ Só perfil base da plataforma ou função **deste** cursinho (1 a 5). */
  private async rolesFor(
    roleIds: string[] | undefined,
    prepCourseId: string | null,
  ): Promise<Role[]> {
    if (!roleIds?.length) {
      throw new HttpException(
        'Escolha ao menos um perfil para o representante.',
        HttpStatus.BAD_REQUEST,
      );
    }
    conferirListaDePerfis(roleIds);
    const roles = await Promise.all(
      roleIds.map((id) => this.roleService.findOneByIdWithPartner(id)),
    );
    const allowed = (r: Role | null) =>
      ehPerfilBaseDaPlataforma(r) ||
      (!!prepCourseId && r?.partnerPrepCourse?.id === prepCourseId);
    if (!roles.every(allowed)) {
      throw new HttpException(
        'Os perfis têm de ser perfis base da plataforma ou funções deste cursinho.',
        HttpStatus.BAD_REQUEST,
      );
    }
    return roles;
  }

  private async previousRoles(
    roleIds: string[] | undefined,
    prepCourseId: string,
  ): Promise<Role[]> {
    if (!roleIds?.length) {
      throw new HttpException(
        'Escolha o perfil que o representante atual vai receber.',
        HttpStatus.BAD_REQUEST,
      );
    }
    return await this.rolesFor(roleIds, prepCourseId);
  }

  /** As recusas do convite, com os dados que a tela do admin mostra. */
  private async refuseIfLinked(
    user: User,
    prepCourseId: string | null,
  ): Promise<void> {
    const obstacle = impedimentoDoVinculo(
      await this.collaboratorRepository.vinculosDoUsuario(user.id),
      prepCourseId ?? '',
    );
    if (obstacle === 'ativa-em-outro') {
      throw await this.activeInAnother(user.id, '');
    }
    const represented = await otherRepresentedPrepCourse(
      this.dataSource.manager,
      user.id,
      prepCourseId,
    );
    if (represented) {
      throw new HttpException(
        {
          code: RepresentativeConflict.representsAnother,
          prepCourseName: represented,
          message: `Esta pessoa já representa outro cursinho: ${represented}.`,
        },
        HttpStatus.CONFLICT,
      );
    }
    if (!obstacle) return;
    const names = await this.collaboratorRepository.nomesNoCursinho(
      [user.id],
      prepCourseId,
    );
    throw new HttpException(
      {
        code: RepresentativeConflict.collaboratorHere,
        userId: user.id,
        name: names.get(user.id) ?? null,
        active: obstacle === 'ativa-aqui',
        roles: perfisParaSaida(user.roles),
        message: 'Esta pessoa já é colaboradora deste cursinho.',
      },
      HttpStatus.CONFLICT,
    );
  }

  private async activeInAnother(
    userId: string,
    exceptCollaboratorId: string,
    m?: EntityManager,
  ): Promise<HttpException> {
    const name = await this.collaboratorRepository.nomeDoOutroCursinhoAtivo(
      userId,
      exceptCollaboratorId,
      m,
    );
    return new HttpException(
      {
        code: RepresentativeConflict.activeInAnother,
        prepCourseName: name,
        message: name
          ? `Esta pessoa já é colaboradora ativa em outro cursinho: ${name}.`
          : 'Esta pessoa já é colaboradora ativa de outro cursinho.',
      },
      HttpStatus.CONFLICT,
    );
  }

  /** ⚠️ Falha no envio não desfaz nada: o admin vê e reenvia. */
  private async send(
    invite: ConviteColaborador,
    token: string,
    user: User | null,
    prepCourse: PartnerPrepCourse,
  ): Promise<boolean> {
    try {
      await this.emailService.sendRepresentativeInvite({
        email: invite.email,
        nome: user?.firstName ?? null,
        nomeCursinho: prepCourse.geo?.name ?? '',
        token,
        temConta: !!user,
        validoAte: dataCurta(invite.expiraEm),
      });
      return true;
    } catch (error) {
      this.logger.error(
        `Convite de representante ${invite.id} gravado, mas o email falhou: ${error.message}`,
      );
      return false;
    }
  }

  private async log(partnerId: string, description: string): Promise<void> {
    await this.logPartnerRepository.create(
      Object.assign(new LogPartner(), { partnerId, description }),
    );
  }

  private async clearPageCache(prepCourseId: string): Promise<void> {
    try {
      await this.cache.del(chaveDosColaboradoresDoCursinho(prepCourseId));
    } catch (err) {
      this.logger.warn(`Cache da página não foi limpo: ${err}`);
    }
  }

  /** Deadlock repete; o índice único que recusou vira 409. */
  async saveTranslatingRace<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await comRetentativaEmDeadlock(fn);
    } catch (error) {
      throw (error as { code?: string })?.code === 'ER_DUP_ENTRY'
        ? changed()
        : error;
    }
  }
}

/** Cancela o convite de representante em aberto do cursinho, se houver. */
async function cancelOpenInvites(
  m: EntityManager,
  prepCourseId: string,
): Promise<void> {
  await m.getRepository(ConviteColaborador).update(
    {
      partnerPrepCourseId: prepCourseId,
      type: InviteType.representative,
      status: In(OPEN),
    },
    { status: StatusDoConvite.cancelado },
  );
}

function toOutput(invite: ConviteColaborador): RepresentativeInviteDtoOutput {
  return {
    id: invite.id,
    email: invite.email,
    status:
      situacaoDoConvite(invite, new Date()) === 'pendente'
        ? 'pendente'
        : 'expirado',
    expiresAt: invite.expiraEm,
    roles: perfisParaSaida(invite.roles),
  };
}

const changed = () =>
  new HttpException(
    'O cursinho mudou enquanto você pedia. Atualize a tela e tente de novo.',
    HttpStatus.CONFLICT,
  );
const alreadyRepresents = () =>
  new HttpException(
    'Esta pessoa já é a representante deste cursinho.',
    HttpStatus.CONFLICT,
  );
const noOpenInvite = () =>
  new HttpException(
    'Não há convite de representante em aberto neste cursinho.',
    HttpStatus.NOT_FOUND,
  );
