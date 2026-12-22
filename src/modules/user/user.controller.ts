import {
  Body,
  Controller,
  Get,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
  SetMetadata,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { THROTTLE_CONFIG } from 'src/shared/config/email.config';
import { Request, Response } from 'express';
import { AggregatePeriodDtoInput } from 'src/shared/dtos/aggregate-period.dto.input';
import { GetAllDtoOutput } from 'src/shared/dtos/get-all.dto.output';
import { JwtAuthGuard } from 'src/shared/guards/jwt-auth.guard';
import { PermissionsGuard } from 'src/shared/guards/permission.guard';
import { Permissions } from '../role/permissions/permissions';
import { CreateUserDtoInput } from './dto/create.dto.input';
import { ForgotPasswordDtoInput } from './dto/forgot-password.dto.input';
import { GetUserDtoInput } from './dto/get-user.dto.input';
import { HasEmailDtoInput } from './dto/has-email.dto.input';
import { LoginDtoInput } from './dto/login.dto.input';
import { RefreshTokenDtoInput } from './dto/refresh-token.dto.input';
import { ResetPasswordDtoInput } from './dto/reset-password.dto.input';
import { SearchUsersDtoInput } from './dto/search-users.dto.input';
import { SendBulkEmailDtoInput } from './dto/send-bulk-email.dto.input';
import { UpdateUserRoleInput } from './dto/update-user-role.dto.input';
import { UpdateUserDTOInput } from './dto/update.dto.input';
import { UserWithRoleName } from './dto/userWithRoleName';
import { User } from './user.entity';
import { UserService } from './user.service';
import { ResumoDoUsuarioService } from './resumo/resumo-do-usuario.service';
import { listaDoPedido } from './perfis';
import { ResumoDoUsuarioDtoOutput } from './resumo/resumo-do-usuario.output.dto';
import {
  PropositoDoToken,
  TokenDeEmailGuard,
} from 'src/shared/auth/token-de-email';

@ApiTags('User')
@Controller('user')
export class UserController {
  constructor(
    private readonly userService: UserService,
    private readonly resumoDoUsuarioService: ResumoDoUsuarioService,
  ) {}

  @Post()
  @Throttle({
    default: {
      ttl: THROTTLE_CONFIG.CREATE_USER.ttl,
      limit: THROTTLE_CONFIG.CREATE_USER.limit,
    },
  })
  async createUser(@Body() userDto: CreateUserDtoInput) {
    return await this.userService.create(userDto);
  }

  @Post('login')
  async signIn(@Body() login: LoginDtoInput, @Res() res: Response) {
    const tokens = await this.userService.signIn(login);

    // Seta o refresh token no cookie httpOnly (seguro contra XSS)
    res.cookie('refresh_token', tokens.refresh_token, {
      httpOnly: true, // Protege contra XSS
      secure: process.env.NODE_ENV === 'production', // HTTPS apenas em produção
      sameSite: 'strict', // Protege contra CSRF
      maxAge: 7 * 24 * 60 * 60 * 1000, // 7 dias em ms
    });

    // Retorna apenas o access_token no body (refresh_token agora está no cookie)
    return res.status(200).json({
      access_token: tokens.access_token,
      expires_in: tokens.expires_in,
    });
  }

  @Post('refresh')
  async refresh(
    @Req() req: Request,
    @Body() refreshTokenDto: RefreshTokenDtoInput,
    @Res() res: Response,
  ) {
    // Prioriza o cookie, mas aceita body como fallback (compatibilidade temporária)
    const refreshToken =
      req.cookies['refresh_token'] || refreshTokenDto?.refresh_token;

    if (!refreshToken) {
      return res.status(401).json({
        message: 'Refresh token não encontrado',
        statusCode: 401,
      });
    }

    const tokens = await this.userService.refresh(refreshToken);

    // Seta o novo refresh token no cookie
    res.cookie('refresh_token', tokens.refresh_token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'strict',
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });

    return res.status(200).json({
      access_token: tokens.access_token,
      expires_in: tokens.expires_in,
    });
  }

  @Post('logout')
  async logout(
    @Req() req: Request,
    @Body() refreshTokenDto: RefreshTokenDtoInput,
    @Res() res: Response,
  ) {
    // Prioriza o cookie, mas aceita body como fallback (compatibilidade temporária)
    const refreshToken =
      req.cookies['refresh_token'] || refreshTokenDto?.refresh_token;

    if (refreshToken) {
      await this.userService.logout(refreshToken);
    }

    // Limpa o cookie
    res.clearCookie('refresh_token');

    return res.status(200).json({ message: 'Logout realizado com sucesso' });
  }

  @Post('logout-all')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  async logoutAll(@Req() req: Request, @Res() res: Response) {
    await this.userService.logoutAll((req.user as User).id);
    return res.status(200).json({
      message: 'Logout de todos os dispositivos realizado com sucesso',
    });
  }

  @Post('hasemail')
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async hasEmail(@Body() dto: HasEmailDtoInput, @Res() res: Response) {
    return res.status(200).json(false);
  }

  /**
   * ⚠️ **`alterarPermissao`** — card 01 de `tela-de-usuarios`. Antes exigia só
   * login: qualquer usuário logado (um aluno) listava a base inteira, com email
   * e telefone. Só a tela de usuários (`dashRoles`) chama, e ela já exige a
   * permissão para abrir.
   */
  @Get()
  @ApiBearerAuth()
  @UseGuards(PermissionsGuard)
  @SetMetadata(PermissionsGuard.name, Permissions.alterarPermissao)
  async find(
    @Query() query: GetUserDtoInput,
  ): Promise<GetAllDtoOutput<UserWithRoleName>> {
    return await this.userService.findAllByWithRoleName(query);
  }

  @Put()
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  async update(
    @Body() updateUser: UpdateUserDTOInput,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    if (await this.userService.update(updateUser, (req.user as User).id)) {
      return res.status(HttpStatus.OK).send('Updated successfully');
    }
    return res.status(HttpStatus.NOT_MODIFIED).send('Not updated');
  }

  @Post('forgot')
  @Throttle({
    default: {
      ttl: THROTTLE_CONFIG.FORGOT_PASSWORD.ttl,
      limit: THROTTLE_CONFIG.FORGOT_PASSWORD.limit,
    },
  })
  async forgot(@Body() forgotPassword: ForgotPasswordDtoInput) {
    return await this.userService.forgotPassword(forgotPassword.email);
  }

  @Patch('reset')
  @ApiBearerAuth()
  // ⚠️ Só o token de redefinir senha — nem o de login, nem outro de email.
  @UseGuards(TokenDeEmailGuard(PropositoDoToken.redefinirSenha))
  async reset(
    @Body() resetPassword: ResetPasswordDtoInput,
    @Req() req: Request,
  ) {
    return await this.userService.reset(resetPassword, (req.user as User).id);
  }

  @Patch('confirmemail')
  @ApiBearerAuth()
  @UseGuards(TokenDeEmailGuard(PropositoDoToken.confirmarEmail))
  async confirmEmail(@Req() req: Request) {
    return await this.userService.confirmEmail((req.user as User).id);
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  async me(@Req() req: Request) {
    return await this.userService.me((req.user as User).id);
  }

  @Get('aggregate')
  async aggregate(@Query() query: AggregatePeriodDtoInput) {
    return await this.userService.aggregateUsersByPeriod(query);
  }

  @Get('aggregate-role')
  async aggregateUsersByRole(
    @Query('partnerId') partnerId?: string,
    @Query('baseOnly') baseOnly?: string,
  ) {
    return await this.userService.aggregateUsersByRole(
      partnerId || undefined,
      baseOnly === 'true',
    );
  }

  @Get('aggregate-last-access')
  async aggregateUsersByLastAcess(@Query() query: AggregatePeriodDtoInput) {
    return await this.userService.aggregateUsersByLastAcess(query);
  }

  @Get('search-users-by-name')
  @ApiBearerAuth()
  @UseGuards(PermissionsGuard)
  @SetMetadata(PermissionsGuard.name, [
    Permissions.alterarPermissao,
    Permissions.supportAgent,
  ])
  async searchUsersByName(@Query() query: SearchUsersDtoInput) {
    return await this.userService.searchUsersByName(query);
  }

  /**
   * Quem é a pessoa na plataforma — conta, colaborador e estudante (card 04 de
   * `tela-de-usuarios`).
   *
   * ⚠️ Dois segmentos: não colide com o `GET :id` abaixo — e o teste de rota
   * garante.
   */
  @Get(':id/resumo')
  @ApiBearerAuth()
  @UseGuards(PermissionsGuard)
  @SetMetadata(PermissionsGuard.name, Permissions.alterarPermissao)
  @ApiResponse({ status: 200, type: ResumoDoUsuarioDtoOutput })
  async resumo(@Param('id') id: string): Promise<ResumoDoUsuarioDtoOutput> {
    return await this.resumoDoUsuarioService.resumo(id);
  }

  /**
   * ⚠️ **`alterarPermissao`** — card 01 de `tela-de-usuarios`: com só login,
   * qualquer um lia o cadastro de qualquer um pelo id. Nenhuma tela chama hoje;
   * fica com a permissão para o resumo do usuário (card 04) não precisar de
   * outra leitura por id.
   */
  @Get(':id')
  @ApiBearerAuth()
  @UseGuards(PermissionsGuard)
  @SetMetadata(PermissionsGuard.name, Permissions.alterarPermissao)
  async findById(@Param('id') id: string) {
    return await this.userService.findUserById(id);
  }

  /**
   * ⚠️ **Só o admin da plataforma** (`alterarPermissao`) — card 02 de
   * `convite-de-colaborador`. Antes exigia `gerenciarPermissoesCursinho`, e o
   * gestor de um cursinho dava qualquer função a qualquer usuário. No cursinho,
   * a troca é `PATCH partner-prep-course/collaborator-role`, com as regras.
   */
  @Patch('updateRole')
  @ApiBearerAuth()
  @UseGuards(PermissionsGuard)
  @SetMetadata(PermissionsGuard.name, Permissions.alterarPermissao)
  async updateRole(@Body() dto: UpdateUserRoleInput) {
    return await this.userService.updateRole(dto.userId, listaDoPedido(dto));
  }

  @Post('send-bulk-email')
  @ApiBearerAuth()
  @UseGuards(PermissionsGuard)
  @SetMetadata(PermissionsGuard.name, Permissions.alterarPermissao)
  @Throttle({
    default: {
      ttl: THROTTLE_CONFIG.BULK_EMAIL.ttl,
      limit: THROTTLE_CONFIG.BULK_EMAIL.limit,
    },
  })
  async sendBulkEmail(@Body() dto: SendBulkEmailDtoInput) {
    return await this.userService.sendBulkEmail(
      dto.message,
      dto.subject,
      dto.sendToAll,
      dto.userIds,
    );
  }
}
