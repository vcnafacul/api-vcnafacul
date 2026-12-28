import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  Equals,
  IsEmail,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import { NICKNAME_MAX, NICKNAME_MIN } from '../nickname';
import { EmailUnique } from '../validator/email-unique.validator';

/**
 * O cadastro mínimo (tickets/073 05b): a conta guarda só apelido, e-mail e
 * senha. Nome, telefone e endereço são da matrícula ou do colaborador — o que
 * vier a mais no corpo é descartado pelo `whitelist` do ValidationPipe.
 */
export class CreateUserDtoInput {
  @IsEmail()
  @EmailUnique({ message: 'Email already exist' })
  @ApiProperty()
  email: string;

  @MinLength(8)
  @ApiProperty()
  password: string;

  @MinLength(8)
  @ApiProperty()
  password_confirmation: string;

  /** Como a plataforma chama a pessoa; pode repetir. */
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(NICKNAME_MIN)
  @MaxLength(NICKNAME_MAX)
  @ApiProperty({ minLength: NICKNAME_MIN, maxLength: NICKNAME_MAX })
  nickname: string;

  /** Decisão de 2026-09-25: a conta só nasce com o aceite. */
  @Equals(true, {
    message: 'É preciso aceitar os termos de uso e a política de privacidade',
  })
  @ApiProperty()
  lgpd: boolean;

  /** A caixa "tenho 14 anos ou mais"; não é gravada. */
  @Equals(true, {
    message: 'Você deve ter no mínimo 14 anos para se cadastrar',
  })
  @ApiProperty()
  isAtLeast14: boolean;
}
