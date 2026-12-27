import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString } from 'class-validator';

export class SearchUsersDtoInput {
  @ApiProperty({
    description: 'Trecho do e-mail (tickets/073); o nome do parâmetro é antigo',
    example: 'joao@',
  })
  @IsNotEmpty()
  @IsString()
  name: string;
}
