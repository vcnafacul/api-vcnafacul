import {
  applyDecorators,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Req,
  SetMetadata,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { Permissions } from 'src/modules/role/permissions/permissions';
import { User } from 'src/modules/user/user.entity';
import { PermissionsGuard } from 'src/shared/guards/permission.guard';
import { InviteRepresentativeDtoInput } from './dtos/invite-representative.input.dto';
import { RepresentativeInviteDtoOutput } from './dtos/representative-invite.output.dto';
import { RepresentativeService } from './representative.service';

/** ⚠️ Em cada rota, não na classe: o guard só lê a permissão do handler. */
const ProjectAdmin = () =>
  applyDecorators(
    ApiBearerAuth(),
    UseGuards(PermissionsGuard),
    SetMetadata(PermissionsGuard.name, Permissions.alterarPermissao),
  );

/** O representante do cursinho, pela administração do projeto (tickets/075 02). */
@ApiTags('PartnerPrepCourse')
@Controller('partner-prep-course/:id')
export class RepresentativeController {
  constructor(private readonly service: RepresentativeService) {}

  @Get('representative-roles')
  @ProjectAdmin()
  @ApiResponse({
    status: 200,
    description: 'perfis base e funções do cursinho, para o representante',
  })
  async assignableRoles(@Param('id') id: string) {
    return await this.service.assignableRoles(id);
  }

  @Post('representative-invite')
  @ProjectAdmin()
  @ApiResponse({ status: 201, type: RepresentativeInviteDtoOutput })
  @ApiResponse({
    status: 409,
    description:
      '`code`: COLLABORATOR_OF_THIS_PREP_COURSE (userId, name, active, roles), ACTIVE_IN_ANOTHER_PREP_COURSE ou REPRESENTS_ANOTHER_PREP_COURSE (prepCourseName)',
  })
  async invite(
    @Param('id') id: string,
    @Body() dto: InviteRepresentativeDtoInput,
    @Req() req: Request,
  ) {
    return await this.service.invite(id, (req.user as User).id, dto);
  }

  @Post('representative-invite/resend')
  @ProjectAdmin()
  @ApiResponse({ status: 201, type: RepresentativeInviteDtoOutput })
  async resend(@Param('id') id: string) {
    return await this.service.resend(id);
  }

  @Delete('representative-invite')
  @ProjectAdmin()
  @ApiResponse({ status: 200, description: 'o link deixa de valer' })
  async cancel(@Param('id') id: string) {
    return await this.service.cancel(id);
  }
}
