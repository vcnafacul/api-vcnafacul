import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean } from 'class-validator';

export class UpdateEssaySettingsDto {
  @ApiProperty()
  @IsBoolean()
  aiEnabled: boolean;
}
