import { faker } from '@faker-js/faker';
import { Gender } from 'src/modules/user/enum/gender';

/**
 * O corpo que o client antigo manda: a conta só guarda e-mail, senha e o apelido
 * que sai do nome (tickets/073 05b); no convite, nome e telefone vão para o
 * colaborador.
 */
export function CreateUserDtoInputFaker() {
  const password = faker.internet.password();
  return {
    email: faker.internet.email(),
    password: password,
    password_confirmation: password,
    firstName: faker.person.firstName(),
    lastName: faker.person.lastName(),
    phone: '11955554444',
    birthday: faker.date.birthdate(),
    state: faker.location.state(),
    city: faker.location.city(),
    gender: Gender.Other,
    about: faker.lorem.sentence(),
    lgpd: true,
  };
}
