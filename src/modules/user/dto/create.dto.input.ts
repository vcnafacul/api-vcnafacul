import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsEmail,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import { Gender } from '../enum/gender';
import { NICKNAME_MAX, NICKNAME_MIN } from '../nickname';
import { EmailUnique } from '../validator/email-unique.validator';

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

  /** Sem ele, a api usa o nome social ou o primeiro nome (tickets/073 05a). */
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsOptional()
  @IsString()
  @MinLength(NICKNAME_MIN)
  @MaxLength(NICKNAME_MAX)
  @ApiProperty({
    required: false,
    minLength: NICKNAME_MIN,
    maxLength: NICKNAME_MAX,
  })
  nickname?: string;

  @IsNotEmpty()
  @IsString()
  @ApiProperty()
  firstName: string;

  @IsNotEmpty()
  @IsString()
  @ApiProperty()
  lastName: string;

  @ApiProperty()
  @IsOptional()
  @IsString()
  socialName?: string | undefined;

  @IsNotEmpty()
  @IsString()
  @ApiProperty()
  phone: string;

  @IsEnum(Gender)
  @ApiProperty()
  gender: Gender;

  @IsDateString()
  @ApiProperty()
  birthday: Date;

  @IsNotEmpty()
  @IsString()
  @ApiProperty()
  state: string;

  @IsNotEmpty()
  @IsString()
  @ApiProperty()
  city: string;

  @IsNotEmpty()
  @IsOptional()
  @IsString()
  @ApiProperty({ required: false })
  about?: string;

  @IsBoolean()
  @ApiProperty()
  lgpd: boolean;
}
