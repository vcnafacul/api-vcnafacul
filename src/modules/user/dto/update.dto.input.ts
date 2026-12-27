import { ApiProperty, OmitType, PartialType } from '@nestjs/swagger';
import { IsBoolean, IsOptional } from 'class-validator';
import { CreateUserDtoInput } from './create.dto.input';

export class UpdateUserDTOInput extends PartialType(
  OmitType(CreateUserDtoInput, ['email', 'password']),
) {
  @IsOptional()
  @IsBoolean()
  @ApiProperty({ required: false })
  useSocialName?: boolean;
}
