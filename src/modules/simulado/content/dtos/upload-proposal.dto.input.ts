import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString } from 'class-validator';

export class UploadProposalDtoInput {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  comment?: string;

  /** Vídeo: o client manda `url` no mesmo FormData, sem `file`. */
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  url?: string;
}
