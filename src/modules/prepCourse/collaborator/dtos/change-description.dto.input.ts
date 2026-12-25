import { ApiProperty } from '@nestjs/swagger';
import { IsString, MaxLength } from 'class-validator';

/**
 * ⚠️ Tem de ser classe: com tipo inline o ValidationPipe não valida, e um
 * objeto aqui viraria outras colunas no UPDATE (o mysql2 o expande no SET).
 */
export class ChangeDescriptionDtoInput {
  @ApiProperty({ description: 'Vazia apaga a descrição', maxLength: 255 })
  @IsString({ message: 'Informe a descrição' })
  @MaxLength(255, { message: 'A descrição tem no máximo 255 caracteres' })
  description: string;
}
