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
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Request, Response } from 'express';
import { CreateRoleDtoInput } from 'src/modules/role/dto/create-role.dto';
import { UpdateRoleDtoInput } from 'src/modules/role/dto/update.role.dto';
import { Role } from 'src/modules/role/role.entity';
import { Permissions } from 'src/modules/role/permissions/permissions';
import { User } from 'src/modules/user/user.entity';
import { GetAllDtoInput } from 'src/shared/dtos/get-all.dto.input';
import { PermissionsGuard } from 'src/shared/guards/permission.guard';
import { GetAllOutput } from 'src/shared/modules/base/interfaces/get-all.output';
import { PartnerPrepCourseDtoInput } from './dtos/create-partner-prep-course.input.dto';
import { PrepCourseDtoOutput } from './dtos/get-all-prep-course.dto.outoput';
import { GetOnePrepCourseByIdDtoOutput } from './dtos/get-one-prep-course-by-id.dto.output';
import { PartnerPrepCourseService } from './partner-prep-course.service';
import { ChangeRepresentativeDtoInput } from './representative/dtos/change-representative.input.dto';
import { AtribuirFuncaoDtoInput } from './dtos/atribuir-funcao.input.dto';
import { CursinhoPaginaService } from './pagina/cursinho-pagina.service';
import { SalvarPaginaDtoInput } from './pagina/dtos/salvar-pagina.dto';
import { AlertaEvasaoService } from './alertaEvasao/alerta-evasao.service';
import { SalvarAlertaEvasaoDtoInput } from './alertaEvasao/dtos/alerta-evasao.dto';

@ApiTags('PartnerPrepCourse')
@Controller('partner-prep-course')
export class PartnerPrepCourseController {
  constructor(
    private readonly service: PartnerPrepCourseService,
    private readonly paginaService: CursinhoPaginaService,
    private readonly alertaEvasaoService: AlertaEvasaoService,
  ) {}

  @Post()
  @ApiBearerAuth()
  @UseGuards(PermissionsGuard)
  @SetMetadata(PermissionsGuard.name, Permissions.alterarPermissao)
  @ApiResponse({
    status: 201,
    description: 'criar cursinho parceiro',
  })
  async createPartnerPrepCourse(
    @Body() dto: PartnerPrepCourseDtoInput,
    @Req() req: Request,
  ): Promise<PrepCourseDtoOutput | null | undefined> {
    return await this.service.create(dto, (req.user as User).id);
  }

  @Get()
  @ApiBearerAuth()
  @UseGuards(PermissionsGuard)
  @SetMetadata(PermissionsGuard.name, Permissions.alterarPermissao)
  @ApiResponse({
    status: 200,
    description:
      'obter todos os cursinhos parceiros paginados, na qual o data é representado por um array de GetAllPrepCourseDtoOutput',
    type: PrepCourseDtoOutput,
    isArray: true,
  })
  async getAll(
    @Query() dto: GetAllDtoInput,
  ): Promise<GetAllOutput<PrepCourseDtoOutput>> {
    return await this.service.getAll(dto.page, dto.limit);
  }

  @Get('role-base')
  @ApiBearerAuth()
  @UseGuards(PermissionsGuard)
  @SetMetadata(PermissionsGuard.name, Permissions.gerenciarPermissoesCursinho)
  @ApiResponse({
    status: 200,
    description: 'obter as permissões base',
  })
  async getBaseRoles(@Req() req: Request): Promise<Role[]> {
    return await this.service.getBaseRoles((req.user as User).id);
  }

  @Get('role')
  @ApiBearerAuth()
  @UseGuards(PermissionsGuard)
  @SetMetadata(PermissionsGuard.name, Permissions.gerenciarPermissoesCursinho)
  @ApiResponse({
    status: 200,
    description: 'obter as permissões do cursinho parceiro',
  })
  async getRoles(@Req() req: Request): Promise<Role[]> {
    return await this.service.getRoles((req.user as User).id);
  }

  @Post('role')
  @ApiBearerAuth()
  @UseGuards(PermissionsGuard)
  @SetMetadata(PermissionsGuard.name, Permissions.gerenciarPermissoesCursinho)
  @ApiResponse({
    status: 201,
    description: 'criar permissão cursinho parceiro',
  })
  async createRole(
    @Body() dto: CreateRoleDtoInput,
    @Req() req: Request,
  ): Promise<Role> {
    return await this.service.createRole(dto, (req.user as User).id);
  }

  @Patch('role')
  @ApiBearerAuth()
  @UseGuards(PermissionsGuard)
  @SetMetadata(PermissionsGuard.name, Permissions.gerenciarPermissoesCursinho)
  async update(@Body() dto: UpdateRoleDtoInput, @Req() req: Request) {
    return await this.service.updateRole(dto, (req.user as User).id);
  }

  /**
   * As funções que quem pede pode atribuir — ver `getRolesAtribuiveis`.
   *
   * ⚠️ Rota literal de dois segmentos: não colide com nada em `role/:x` hoje,
   * e o teste de rotas garante.
   */
  @Get('role/atribuiveis')
  @ApiBearerAuth()
  @UseGuards(PermissionsGuard)
  @SetMetadata(PermissionsGuard.name, [
    Permissions.gerenciarPermissoesCursinho,
    Permissions.gerenciarColaboradores,
  ])
  @ApiResponse({
    status: 200,
    description: 'funções que quem pede pode atribuir',
  })
  async getRolesAtribuiveis(@Req() req: Request): Promise<Role[]> {
    return await this.service.getRolesAtribuiveis((req.user as User).id);
  }

  /**
   * Troca a função de um colaborador do cursinho (card 02 de
   * `convite-de-colaborador`).
   *
   * ⚠️ O guard só diz que quem pede tem UMA das permissões — as regras de
   * escopo e de escalada estão no service.
   */
  @Patch('collaborator-role')
  @ApiBearerAuth()
  @UseGuards(PermissionsGuard)
  @SetMetadata(PermissionsGuard.name, [
    Permissions.gerenciarPermissoesCursinho,
    Permissions.gerenciarColaboradores,
    Permissions.alterarPermissao,
  ])
  @ApiResponse({ status: 200, description: 'troca a função de um colaborador' })
  @ApiResponse({
    status: 403,
    description: 'fora das regras — a mensagem diz qual',
  })
  async atribuirFuncao(
    @Body() dto: AtribuirFuncaoDtoInput,
    @Req() req: Request,
  ): Promise<{ roles: { id: string; name: string }[] }> {
    return await this.service.atribuirFuncao(
      (req.user as User).id,
      dto.userId,
      dto.roleIds,
    );
  }

  // ---- Página do cursinho (tickets/025, card 01) ----
  // ⚠️ Literal `pagina` antes do `GET :id` deste controller.

  @Get('pagina')
  @ApiBearerAuth()
  @ApiResponse({
    status: 200,
    description:
      'página pública do cursinho do usuário, para edição (cria desativada na 1ª vez)',
  })
  @UseGuards(PermissionsGuard)
  @SetMetadata(PermissionsGuard.name, [
    Permissions.gerenciarPermissoesCursinho,
    Permissions.gerenciarEstudantes,
  ])
  async getPagina(@Req() req: Request) {
    return await this.paginaService.paraEdicao((req.user as User).id);
  }

  @Put('pagina')
  @ApiBearerAuth()
  @ApiResponse({
    status: 200,
    description:
      'salva a página do cursinho do usuário (slug, Quem somos, ativação, links)',
  })
  @UseGuards(PermissionsGuard)
  @SetMetadata(PermissionsGuard.name, [
    Permissions.gerenciarPermissoesCursinho,
    Permissions.gerenciarEstudantes,
  ])
  async salvarPagina(@Req() req: Request, @Body() dto: SalvarPaginaDtoInput) {
    return await this.paginaService.salvar((req.user as User).id, dto);
  }

  // ---- Alerta de risco de evasão (tickets/054, card 01) ----
  // ⚠️ Literal `alerta-evasao` antes do `GET :id` deste controller.

  @Get('alerta-evasao')
  @ApiBearerAuth()
  @ApiResponse({
    status: 200,
    description:
      'alerta de risco de evasão do cursinho do usuário (% de faltas e mínimo de aulas)',
  })
  @UseGuards(PermissionsGuard)
  @SetMetadata(PermissionsGuard.name, Permissions.visualizarTurmas)
  async getAlertaEvasao(@Req() req: Request) {
    return await this.alertaEvasaoService.obter((req.user as User).id);
  }

  @Patch('alerta-evasao')
  @ApiBearerAuth()
  @ApiResponse({
    status: 200,
    description: 'salva o alerta de risco de evasão; percentual null desliga',
  })
  @UseGuards(PermissionsGuard)
  @SetMetadata(PermissionsGuard.name, Permissions.gerenciarTurmas)
  async salvarAlertaEvasao(
    @Req() req: Request,
    @Body() dto: SalvarAlertaEvasaoDtoInput,
  ) {
    return await this.alertaEvasaoService.salvar((req.user as User).id, dto);
  }

  @Get('logos')
  @ApiResponse({
    status: 200,
    description: 'obter logos de todos os cursinhos parceiros',
  })
  async getLogos() {
    return await this.service.getLogos();
  }

  @Get('summary')
  async getSummary() {
    return await this.service.getSummary();
  }

  @Get('term-of-use/:id')
  async getTermOfUse(@Param('id') id: string, @Res() res: Response) {
    const file = await this.service.getTermOfUse(id);

    res.setHeader('Content-Type', file.mimetype);
    res.setHeader(
      'Content-Disposition',
      'attachment; filename=' + file.originalname,
    );
    res.send(file.buffer);
  }

  @Post('logo/:id')
  @ApiBearerAuth()
  @UseGuards(PermissionsGuard)
  @SetMetadata(PermissionsGuard.name, Permissions.alterarPermissao)
  @UseInterceptors(FileInterceptor('logo'))
  async updateLogo(
    @UploadedFile() file: Express.Multer.File,
    @Param('id') id: string,
  ) {
    return await this.service.updateLogo(id, file);
  }

  @Get('logo/:id')
  async getLogo(@Param('id') id: string, @Res() res: Response) {
    const { buffer, contentType } = await this.service.getLogo(id);

    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', `inline; filename="${id}"`);

    return res.status(HttpStatus.OK).json({
      buffer: buffer,
      contentType,
    });
  }

  @Post('agreement/:id')
  @ApiBearerAuth()
  @UseGuards(PermissionsGuard)
  @SetMetadata(PermissionsGuard.name, Permissions.alterarPermissao)
  @UseInterceptors(FileInterceptor('agreement'))
  async updateAgreement(
    @UploadedFile() file: Express.Multer.File,
    @Param('id') id: string,
  ) {
    return await this.service.updateAgreement(id, file);
  }

  @Put('representative/:id')
  @ApiBearerAuth()
  @UseGuards(PermissionsGuard)
  @SetMetadata(PermissionsGuard.name, Permissions.alterarPermissao)
  async updateRepresentative(
    @Param('id') id: string,
    @Body() dto: ChangeRepresentativeDtoInput,
  ) {
    if (dto.roleIds) {
      return await this.service.promoteRepresentative(
        id,
        dto.representative,
        dto.roleIds,
        dto.previousRepresentativeRoleIds,
      );
    }
    return await this.service.updateRepresentative(
      id,
      dto.representative,
      dto.force,
    );
  }

  @Get('agreement/:id')
  @ApiBearerAuth()
  @UseGuards(PermissionsGuard)
  @SetMetadata(PermissionsGuard.name, Permissions.alterarPermissao)
  async getAgreement(@Param('id') id: string, @Res() res: Response) {
    const { buffer, contentType } = await this.service.getAgreement(id);
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', `inline; filename="${id}"`);
    return res.send(Buffer.from(buffer, 'base64'));
  }

  @Get(':id')
  @ApiBearerAuth()
  @UseGuards(PermissionsGuard)
  @SetMetadata(PermissionsGuard.name, Permissions.alterarPermissao)
  async getOneById(
    @Param('id') id: string,
  ): Promise<GetOnePrepCourseByIdDtoOutput> {
    return await this.service.getOneById(id);
  }
}
