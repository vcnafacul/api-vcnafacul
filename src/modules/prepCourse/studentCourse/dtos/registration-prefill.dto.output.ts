import { StudentCourse } from '../student-course.entity';

/**
 * Os dados com que o formulário de inscrição abre (tickets/073 04): só o id e
 * o e-mail são da conta; o resto é da última inscrição da pessoa. Quem nunca
 * se inscreveu recebe só os dois, e a tela abre em branco.
 */
export class RegistrationPrefillDtoOutput {
  id: string;
  email: string;
  firstName?: string;
  lastName?: string;
  socialName?: string;
  birthday?: Date;
  whatsapp?: string;
  street?: string;
  number?: number;
  complement?: string;
  neighborhood?: string;
  postalCode?: string;
  city?: string;
  state?: string;

  static de(
    conta: { id: string; email: string },
    ultima: StudentCourse | null,
  ): RegistrationPrefillDtoOutput {
    return Object.assign(new RegistrationPrefillDtoOutput(), {
      id: conta.id,
      email: conta.email,
      ...(ultima && {
        firstName: ultima.firstName,
        lastName: ultima.lastName,
        // quem deixou de usar o nome social não o recebe de volta marcado
        socialName: ultima.useSocialName ? ultima.socialName : null,
        birthday: ultima.birthday,
        whatsapp: ultima.whatsapp,
        street: ultima.street,
        number: ultima.number,
        complement: ultima.complement,
        neighborhood: ultima.neighborhood,
        postalCode: ultima.postalCode,
        city: ultima.city,
        state: ultima.state,
      }),
    });
  }
}
