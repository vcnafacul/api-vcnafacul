import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString } from 'class-validator';

export class UploadTemplateDraftDtoInput {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notas?: string;
}
