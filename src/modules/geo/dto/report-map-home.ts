import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean, IsOptional, IsString } from 'class-validator';

export class ReportMapHome {
  @ApiProperty()
  @IsOptional()
  @IsString()
  updatedBy?: string;

  @ApiProperty()
  @IsString()
  entityId: string;

  @ApiProperty()
  @IsString()
  message: string;

  @ApiProperty()
  @IsOptional()
  @IsBoolean()
  address: boolean;

  @ApiProperty()
  @IsOptional()
  @IsBoolean()
  contact: boolean;

  @ApiProperty()
  @IsOptional()
  @IsBoolean()
  other: boolean;
}
