import { PickType } from '@nestjs/swagger';
import { CreateUserDtoInput } from './create.dto.input';

/** O "Meu perfil": da conta, só o apelido se edita (tickets/073). */
export class UpdateUserDTOInput extends PickType(CreateUserDtoInput, [
  'nickname',
] as const) {}
