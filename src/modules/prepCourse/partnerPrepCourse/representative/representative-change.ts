import { HttpException, HttpStatus } from '@nestjs/common';
import { gravarPerfisNoEscopo } from 'src/modules/user/perfis';
import { EntityManager, In } from 'typeorm';
import {
  ConviteColaborador,
  InviteType,
  StatusDoConvite,
} from '../../conviteColaborador/convite-colaborador.entity';

/**
 * A troca do representante (tickets/075 02), usada pelo aceite do convite e
 * pela promoção de quem já é colaborador.
 */

/** O papel que a página pública mostra enquanto a pessoa não escreve o dela. */
export const REPRESENTATIVE_DESCRIPTION = 'Representante Cursinho';

/** Convite em aberto: o admin ainda pode reenviar ou cancelar. */
export const OPEN_INVITE = [StatusDoConvite.pendente, StatusDoConvite.expirado];

/** Códigos das recusas (409) que viram popup na tela do admin. */
export enum RepresentativeConflict {
  /** Já é colaboradora deste cursinho: dá para promover na hora. */
  collaboratorHere = 'COLLABORATOR_OF_THIS_PREP_COURSE',
  /** O mesmo código da reativação (tickets/077 03). */
  activeInAnother = 'ACTIVE_IN_ANOTHER_PREP_COURSE',
  representsAnother = 'REPRESENTS_ANOTHER_PREP_COURSE',
}

/**
 * Trava as pessoas e **depois** o cursinho, a mesma ordem de quem inativa
 * (senão, deadlock). Entre pessoas, pela ordem do id. Devolve quem representa o
 * cursinho agora.
 */
export async function lockRepresentativeChange(
  m: EntityManager,
  prepCourseId: string,
  userIds: (string | null)[],
): Promise<string | null> {
  const ids = [...new Set(userIds.filter(Boolean))].sort();
  for (const id of ids) {
    await m.query('SELECT id FROM users WHERE id = ? FOR UPDATE', [id]);
  }
  return await lockPrepCourse(m, prepCourseId);
}

async function lockPrepCourse(
  m: EntityManager,
  prepCourseId: string,
): Promise<string | null> {
  const [prepCourse] = await m.query(
    'SELECT representative FROM partner_prep_course WHERE id = ? FOR UPDATE',
    [prepCourseId],
  );
  return prepCourse?.representative ?? null;
}

/** O nome do outro cursinho que a pessoa já representa, ou `null`. */
export async function otherRepresentedPrepCourse(
  m: EntityManager,
  userId: string,
  prepCourseId: string | null,
): Promise<string | null> {
  const [other] = await m.query(
    `SELECT g.name AS name FROM partner_prep_course p
     JOIN geolocations g ON g.id = p.geo_id
     WHERE p.representative = ? AND p.id <> ? LIMIT 1`,
    [userId, prepCourseId ?? ''],
  );
  return other?.name ?? null;
}

/**
 * Grava o representante novo e troca os perfis do antigo, que segue
 * colaborador. ⚠️ Só com as linhas travadas por `lockRepresentativeChange`.
 */
export async function setRepresentative(
  m: EntityManager,
  prepCourseId: string,
  userId: string,
  previous: { userId: string; roleIds: string[] } | null,
): Promise<void> {
  // a coluna é única no banco: sem isto, a recusa sairia como erro do índice
  if (await otherRepresentedPrepCourse(m, userId, prepCourseId)) {
    throw new HttpException(
      'Esta conta já representa outro cursinho.',
      HttpStatus.CONFLICT,
    );
  }
  // antes de trocar: o texto padrão sai de quem deixa o cargo; o escrito à mão
  // fica
  await m.query(
    `UPDATE collaborators c
     JOIN partner_prep_course p ON p.id = c.partner_prep_course_id
     SET c.description = ''
     WHERE p.id = ? AND c.user_id = p.representative AND c.user_id <> ?
       AND c.description = ?`,
    [prepCourseId, userId, REPRESENTATIVE_DESCRIPTION],
  );
  await m.query(
    `UPDATE collaborators SET description = ?
     WHERE partner_prep_course_id = ? AND user_id = ? AND deleted_at IS NULL
       AND COALESCE(description, '') = ''`,
    [REPRESENTATIVE_DESCRIPTION, prepCourseId, userId],
  );
  await m.query(
    'UPDATE partner_prep_course SET representative = ? WHERE id = ?',
    [userId, prepCourseId],
  );
  if (previous) {
    await gravarPerfisNoEscopo(
      m,
      previous.userId,
      { cursinhoId: prepCourseId, comBase: true },
      previous.roleIds,
    );
  }
}

/** Cancela o convite de representante em aberto do cursinho, se houver. */
export async function cancelOpenInvites(
  m: EntityManager,
  prepCourseId: string,
): Promise<void> {
  await m.getRepository(ConviteColaborador).update(
    {
      partnerPrepCourseId: prepCourseId,
      type: InviteType.representative,
      status: In(OPEN_INVITE),
    },
    { status: StatusDoConvite.cancelado },
  );
}

/**
 * Cancela o convite de **colaborador** pendente para o mesmo email: só cabe um
 * pendente por email no cursinho, e o de representante já faz da pessoa
 * colaboradora.
 */
export async function cancelCollaboratorInvite(
  m: EntityManager,
  prepCourseId: string,
  email: string,
): Promise<void> {
  await m.getRepository(ConviteColaborador).update(
    {
      partnerPrepCourseId: prepCourseId,
      email,
      type: InviteType.collaborator,
      status: StatusDoConvite.pendente,
    },
    { status: StatusDoConvite.cancelado },
  );
}
