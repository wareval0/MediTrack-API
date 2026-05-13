import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AppointmentsService } from './appointments.service';
import { CreateAppointmentDto } from './dto/create-appointment.dto';
import { UpdateAppointmentStatusDto } from './dto/update-appointment-status.dto';
import { FindAppointmentsDto } from './dto/find-appointments.dto';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser, AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { UserRole } from '../users/entities/user.entity';

@ApiTags('appointments')
@ApiBearerAuth()
@Controller('appointments')
export class AppointmentsController {
  constructor(private readonly appointmentsService: AppointmentsService) {}

  @Roles(UserRole.RECEPTIONIST, UserRole.PATIENT, UserRole.ADMIN)
  @Post()
  create(@Body() dto: CreateAppointmentDto, @CurrentUser() actor: AuthenticatedUser) {
    return this.appointmentsService.create(dto, actor);
  }

  @Get()
  findAll(@Query() query: FindAppointmentsDto, @CurrentUser() actor: AuthenticatedUser) {
    return this.appointmentsService.findAll(query, actor);
  }

  @Get(':id')
  findOne(@Param('id', new ParseUUIDPipe()) id: string, @CurrentUser() actor: AuthenticatedUser) {
    return this.appointmentsService.findById(id, actor);
  }

  @Patch(':id/status')
  updateStatus(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateAppointmentStatusDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.appointmentsService.updateStatus(id, dto, actor);
  }

  @Delete(':id')
  remove(@Param('id', new ParseUUIDPipe()) id: string, @CurrentUser() actor: AuthenticatedUser) {
    return this.appointmentsService.cancel(id, actor);
  }
}
