import { faker } from '@faker-js/faker';
import { Gender } from 'src/modules/user/enum/gender';

/**
 * O cadastro. A conta só guarda e-mail, senha e apelido (tickets/073); o nome e
 * o telefone são do colaborador, no convite. O apelido é igual ao nome para o
 * teste poder conferir um pelo outro.
 */
export function CreateUserDtoInputFaker() {
  const password = faker.internet.password();
  const firstName = faker.person.firstName();
  return {
    email: faker.internet.email(),
    password: password,
    password_confirmation: password,
    nickname: firstName,
    isAtLeast14: true,
    firstName,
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
