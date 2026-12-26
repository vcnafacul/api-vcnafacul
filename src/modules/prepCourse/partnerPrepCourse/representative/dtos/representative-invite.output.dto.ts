import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

/** O convite de representante em aberto de um cursinho (tickets/075 02). */
export class RepresentativeInviteDtoOutput {
  @ApiProperty() id: string;
  @ApiProperty() email: string;
  /** `expirado`: passou da validade; dá para reenviar. */
  @ApiProperty({ enum: ['pendente', 'expirado'] })
  status: 'pendente' | 'expirado';
  @ApiProperty() expiresAt: Date;
  @ApiProperty() roles: { id: string; name: string }[];
  /** Só ao criar e reenviar: `false` = gravou, mas o email não saiu. */
  @ApiPropertyOptional() emailSent?: boolean;
}
