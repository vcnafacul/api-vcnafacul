import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  SetMetadata,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { THROTTLE_CONFIG } from 'src/shared/config/email.config';
import { Request } from 'express';
import { Permissions } from 'src/modules/role/permissions/permissions';
import { User } from 'src/modules/user/user.entity';
import { GetAllDtoInput } from 'src/shared/dtos/get-all.dto.input';
import { JwtAuthGuard } from 'src/shared/guards/jwt-auth.guard';
import { PermissionsGuard } from 'src/shared/guards/permission.guard';
import { GetAllOutput } from 'src/shared/modules/base/interfaces/get-all.output';
import { HasInscriptionActiveDtoOutput } from '../partnerPrepCourse/dtos/has-inscription-active.output.dto';
import { CreateInscriptionCourseInput } from './dtos/create-inscription-course.dto.input';
import {
  UpdateOrderWaitingListDtoInput,
  UpdateWaitingListDtoInput,
} from './dtos/waiting-list.dto.input';
import { ExtendInscriptionCourseDtoInput } from './dtos/extend-inscription-course.dto.input';
import { InscriptionCourseDtoOutput } from './dtos/get-all-inscription.dto.output';
import { GetAllWithNameDtoOutput } from './dtos/get-all-with-name';
import { OpenInscriptionDtoOutput } from './dtos/open-inscription.dto.output';
import { GetHistoricoInscritoDtoOutput } from './dtos/get-historico-inscrito.dto.output';
import { GetSubscribersDtoOutput } from './dtos/get-subscribers.dto.output';
import { UpdateInscriptionCourseDTOInput } from './dtos/update-inscription-course.dto.input';
import { InscriptionCourse } from './inscription-course.entity';
import { InscriptionCourseService } from './inscription-course.service';
import { AggregatePeriodDtoInput } from 'src/shared/dtos/aggregate-period.dto.input';

@ApiTags('InscriptionCourse')
@Controller('inscription-course')
export class InscriptionCourseController {
  constructor(private readonly service: InscriptionCourseService) {}

  @Post()
  @ApiBearerAuth()
  @UseGuards(PermissionsGuard)
  @SetMetadata(PermissionsGuard.name, Permissions.gerenciarProcessoSeletivo)
  async create(
    @Body() dto: CreateInscriptionCourseInput,
    @Req() req: Request,
  ): Promise<InscriptionCourseDtoOutput> {
    return await this.service.create(dto, (req.user as User).id);
  }

  @Get()
  @ApiBearerAuth()
  @UseGuards(PermissionsGuard)
  @SetMetadata(PermissionsGuard.name, Permissions.gerenciarProcessoSeletivo)
  async getAll(
    @Query() dto: GetAllDtoInput,
    @Req() req: Request,
  ): Promise<GetAllOutput<InscriptionCourseDtoOutput>> {
    return await this.service.getAll(
      dto.page,
      dto.limit,
      (req.user as User).id,
    );
  }

  @Get('all-with-name')
  @ApiBearerAuth()
  @UseGuards(PermissionsGuard)
  @SetMetadata(PermissionsGuard.name, [
    Permissions.visualizarEstudantes,
    Permissions.gerenciarEstudantes,
  ])
  async getAllWithName(
    @Req() req: Request,
  ): Promise<GetAllWithNameDtoOutput[]> {
    return await this.service.getAllWithName((req.user as User).id);
  }

  @Get('subscribers/:id')
  @ApiBearerAuth()
  @UseGuards(PermissionsGuard)
  @SetMetadata(PermissionsGuard.name, Permissions.gerenciarProcessoSeletivo)
  async getSubcribers(
    @Param('id') id: string,
    @Req() req: Request,
  ): Promise<GetSubscribersDtoOutput[]> {
    await this.service.garantirDoCursinho(id, (req.user as User).id);
    return await this.service.getSubscribers(id);
  }

  @Get('subscribers/:id/student/:studentId')
  @ApiBearerAuth()
  @UseGuards(PermissionsGuard)
  @SetMetadata(PermissionsGuard.name, Permissions.gerenciarProcessoSeletivo)
  async getHistoricoInscrito(
    @Param('id') id: string,
    @Param('studentId') studentId: string,
    @Req() req: Request,
  ): Promise<GetHistoricoInscritoDtoOutput> {
    await this.service.garantirDoCursinho(id, (req.user as User).id);
    return await this.service.getHistoricoInscrito(id, studentId);
  }

  @Get('waiting-list/:id')
  @ApiBearerAuth()
  @UseGuards(PermissionsGuard)
  @SetMetadata(PermissionsGuard.name, Permissions.gerenciarProcessoSeletivo)
  async getWaitingList(
    @Param('id') id: string,
    @Req() req: Request,
  ): Promise<
    {
      id: string;
      position: number;
      name: string;
    }[]
  > {
    await this.service.garantirDoCursinho(id, (req.user as User).id);
    return await this.service.getWaitingList(id);
  }

  @Get('send-waiting-list/:id')
  @ApiBearerAuth()
  @UseGuards(PermissionsGuard)
  @SetMetadata(PermissionsGuard.name, Permissions.gerenciarProcessoSeletivo)
  @Throttle({
    default: {
      ttl: THROTTLE_CONFIG.WAITING_LIST.ttl,
      limit: THROTTLE_CONFIG.WAITING_LIST.limit,
    },
  })
  async sendWaitingList(
    @Param('id') id: string,
    @Req() req: Request,
  ): Promise<void> {
    await this.service.garantirDoCursinho(id, (req.user as User).id);
    await this.service.sendEmailWaitingList(id);
  }

  @Get('to-inscription/:id')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  async getToInscription(
    @Param('id') id: string,
  ): Promise<HasInscriptionActiveDtoOutput> {
    return await this.service.getToInscription(id);
  }

  @Get('summary')
  async getSummary() {
    return await this.service.getSummary();
  }

  @Get('aggregate')
  async aggregate(@Query() query: AggregatePeriodDtoInput) {
    return await this.service.aggregateInscriptionCourseByPeriod(query);
  }

  @UseGuards(JwtAuthGuard)
  @Get('open')
  async findOpen(@Req() req: Request): Promise<OpenInscriptionDtoOutput[]> {
    return this.service.findOpenForUser((req.user as User).id);
  }

  @Get(':id')
  @ApiBearerAuth()
  @UseGuards(PermissionsGuard)
  @SetMetadata(PermissionsGuard.name, Permissions.gerenciarProcessoSeletivo)
  async getById(
    @Param('id') id: string,
    @Req() req: Request,
  ): Promise<InscriptionCourse> {
    await this.service.garantirDoCursinho(id, (req.user as User).id);
    return await this.service.getById(id);
  }

  @Patch()
  @ApiBearerAuth()
  @UseGuards(PermissionsGuard)
  @SetMetadata(PermissionsGuard.name, Permissions.gerenciarProcessoSeletivo)
  async update(
    @Body() dto: UpdateInscriptionCourseDTOInput,
    @Req() req: Request,
  ) {
    await this.service.garantirDoCursinho(dto.id, (req.user as User).id);
    await this.service.updateFromDTO(dto);
  }

  @Delete(':id')
  @ApiBearerAuth()
  @UseGuards(PermissionsGuard)
  @SetMetadata(PermissionsGuard.name, Permissions.gerenciarProcessoSeletivo)
  async cancel(@Param('id') id: string, @Req() req: Request): Promise<void> {
    await this.service.garantirDoCursinho(id, (req.user as User).id);
    await this.service.cancelInscriptionCourse(id);
  }

  @Patch('update-waiting-list')
  @ApiBearerAuth()
  @UseGuards(PermissionsGuard)
  @SetMetadata(PermissionsGuard.name, Permissions.gerenciarProcessoSeletivo)
  async updateWaitingList(
    @Body() dto: UpdateWaitingListDtoInput,
    @Req() req: Request,
  ) {
    await this.service.garantirDoCursinho(dto.id, (req.user as User).id, [
      dto.studentId,
    ]);
    await this.service.updateWaitingList(
      dto.id,
      dto.studentId,
      dto.waitingList,
    );
  }

  @Patch('update-order-waiting-list')
  @ApiBearerAuth()
  @UseGuards(PermissionsGuard)
  @SetMetadata(PermissionsGuard.name, Permissions.gerenciarProcessoSeletivo)
  async updateOrderWaitingList(
    @Body() dto: UpdateOrderWaitingListDtoInput,
    @Req() req: Request,
  ) {
    await this.service.garantirDoCursinho(
      dto.id,
      (req.user as User).id,
      dto.studentsId,
    );
    await this.service.updateOrderWaitingList(dto.id, dto.studentsId);
  }

  @Patch(':id/extend')
  @ApiBearerAuth()
  @UseGuards(PermissionsGuard)
  @SetMetadata(PermissionsGuard.name, Permissions.gerenciarProcessoSeletivo)
  async extendInscription(
    @Param('id') id: string,
    @Body() dto: ExtendInscriptionCourseDtoInput,
    @Req() req: Request,
  ): Promise<void> {
    await this.service.garantirDoCursinho(id, (req.user as User).id);
    await this.service.extendInscription(id, dto);
  }
}
