import { OmitType } from '@nestjs/swagger';
import { CreateUserDtoInput } from '../dto/create.dto.input';

/**
 * O 2º passo do cadastro pelo Google (card 02 de `login-com-google`): o
 * cadastro normal sem email e sem senha.
 *
 * ⚠️ **O email não está aqui** — vem do token do Google. Se viesse do body, a
 * pessoa ganharia uma conta confirmada para um email que o Google não provou.
 */
export class CadastroPeloGoogleDtoInput extends OmitType(CreateUserDtoInput, [
  'email',
  'password',
  'password_confirmation',
] as const) {}
