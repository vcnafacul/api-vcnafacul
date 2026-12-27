import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString } from 'class-validator';

export class UploadCartaoDtoInput {
  @ApiProperty({ description: 'o estudante do cartão (id do usuário)' })
  @IsString()
  @IsNotEmpty()
  usuario: string;
}
