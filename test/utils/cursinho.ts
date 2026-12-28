import { INestApplication } from '@nestjs/common';
import { Collaborator } from 'src/modules/prepCourse/collaborator/collaborator.entity';
import { PrepCourseDtoOutput } from 'src/modules/prepCourse/partnerPrepCourse/dtos/get-all-prep-course.dto.outoput';
import { PartnerPrepCourse } from 'src/modules/prepCourse/partnerPrepCourse/partner-prep-course.entity';
import { PartnerPrepCourseService } from 'src/modules/prepCourse/partnerPrepCourse/partner-prep-course.service';
import { REPRESENTATIVE_DESCRIPTION } from 'src/modules/prepCourse/partnerPrepCourse/representative/representative-change';
import { User } from 'src/modules/user/user.entity';
import { DataSource } from 'typeorm';

/**
 * Cursinho já com representante, que é colaborador dele: o estado depois do
 * aceite do convite, gravado direto no banco (na api, só o aceite cria
 * colaborador — tickets/075 04). Os perfis da pessoa não mudam.
 */
export async function criarCursinhoComRepresentante(
  app: INestApplication,
  geoId: string,
  userId: string,
): Promise<PrepCourseDtoOutput> {
  const id = await app.get(DataSource).transaction(async (m) => {
    const user = await m.getRepository(User).findOneByOrFail({ id: userId });
    const cursinho = await m
      .getRepository(PartnerPrepCourse)
      .save(
        Object.assign(new PartnerPrepCourse(), { geoId, representative: user }),
      );
    await m.getRepository(Collaborator).save(
      Object.assign(new Collaborator(), {
        // a conta não tem nome nem telefone (tickets/073 05b)
        firstName: user.firstName ?? user.nickname,
        lastName: user.lastName ?? 'Silva',
        phone: user.phone ?? '11955554444',
        user,
        partnerPrepCourse: { id: cursinho.id },
        description: REPRESENTATIVE_DESCRIPTION,
      }),
    );
    return cursinho.id;
  });
  const cursinho = await app.get(PartnerPrepCourseService).getOneById(id);
  return cursinho as unknown as PrepCourseDtoOutput;
}
