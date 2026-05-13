import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Brackets, Not, Repository } from 'typeorm';
import { Appointment } from './entities/appointment.entity';
import { ALLOWED_TRANSITIONS, AppointmentStatus } from './enums/appointment-status.enum';
import { CreateAppointmentDto } from './dto/create-appointment.dto';
import { UpdateAppointmentStatusDto } from './dto/update-appointment-status.dto';
import { FindAppointmentsDto } from './dto/find-appointments.dto';
import { UsersService } from '../users/users.service';
import { Patient } from '../patients/entities/patient.entity';
import { UserRole } from '../users/entities/user.entity';

const MIN_LEAD_MS = 60 * 60 * 1000; // 1 hora
const ACTIVE_STATUSES = [AppointmentStatus.SCHEDULED, AppointmentStatus.CONFIRMED];

@Injectable()
export class AppointmentsService {
  constructor(
    @InjectRepository(Appointment)
    private readonly appointmentsRepo: Repository<Appointment>,
    @InjectRepository(Patient)
    private readonly patientsRepo: Repository<Patient>,
    private readonly usersService: UsersService,
  ) {}

  async create(
    dto: CreateAppointmentDto,
    actor: { id: string; role: UserRole },
  ): Promise<Appointment> {
    const scheduledAt = new Date(dto.scheduledAt);
    if (Number.isNaN(scheduledAt.getTime())) {
      throw new BadRequestException('scheduledAt inválido');
    }

    if (scheduledAt.getTime() - Date.now() < MIN_LEAD_MS) {
      throw new BadRequestException('La cita debe agendarse al menos 1 hora en el futuro');
    }

    const doctor = await this.usersService.findById(dto.doctorId);
    if (doctor.role !== UserRole.DOCTOR) {
      throw new BadRequestException('doctorId no corresponde a un doctor');
    }

    const patient = await this.patientsRepo.findOne({ where: { id: dto.patientId } });
    if (!patient) {
      throw new NotFoundException('Paciente inexistente');
    }

    if (actor.role === UserRole.PATIENT && patient.userId !== actor.id) {
      throw new ForbiddenException('Un paciente solo puede agendar para sí mismo');
    }

    const duration = dto.durationMinutes ?? 30;
    await this.assertNoOverlap(dto.patientId, dto.doctorId, scheduledAt, duration);

    const appt = this.appointmentsRepo.create({
      patientId: dto.patientId,
      doctorId: dto.doctorId,
      scheduledAt,
      durationMinutes: duration,
      status: AppointmentStatus.SCHEDULED,
      reason: dto.reason,
      notes: dto.notes ?? null,
    });
    return this.appointmentsRepo.save(appt);
  }

  async findAll(
    query: FindAppointmentsDto,
    actor: { id: string; role: UserRole },
  ): Promise<Appointment[]> {
    const qb = this.appointmentsRepo.createQueryBuilder('a');

    if (actor.role === UserRole.DOCTOR) {
      qb.andWhere('a.doctorId = :doctorId', { doctorId: actor.id });
    } else if (actor.role === UserRole.PATIENT) {
      qb.innerJoin(Patient, 'p', 'p.id = a.patientId').andWhere('p.userId = :userId', {
        userId: actor.id,
      });
    }

    if (query.doctorId) {
      qb.andWhere('a.doctorId = :qDoctor', { qDoctor: query.doctorId });
    }
    if (query.patientId) {
      qb.andWhere('a.patientId = :qPatient', { qPatient: query.patientId });
    }
    if (query.status) {
      qb.andWhere('a.status = :status', { status: query.status });
    }
    if (query.from) {
      qb.andWhere('a.scheduledAt >= :from', { from: new Date(query.from) });
    }
    if (query.to) {
      qb.andWhere('a.scheduledAt <= :to', { to: new Date(query.to) });
    }

    qb.orderBy('a.scheduledAt', 'ASC');
    return qb.getMany();
  }

  async findById(id: string, actor: { id: string; role: UserRole }): Promise<Appointment> {
    const appt = await this.appointmentsRepo.findOne({ where: { id } });
    if (!appt) {
      throw new NotFoundException(`Cita ${id} no encontrada`);
    }
    await this.assertVisibility(appt, actor);
    return appt;
  }

  async updateStatus(
    id: string,
    dto: UpdateAppointmentStatusDto,
    actor: { id: string; role: UserRole },
  ): Promise<Appointment> {
    const appt = await this.findById(id, actor);

    const allowed = ALLOWED_TRANSITIONS[appt.status];
    if (!allowed.includes(dto.status)) {
      throw new BadRequestException(`Transición inválida: ${appt.status} → ${dto.status}`);
    }

    if (dto.status === AppointmentStatus.CANCELLED) {
      await this.assertCanCancel(appt, actor);
    }

    appt.status = dto.status;
    if (dto.notes !== undefined) {
      appt.notes = dto.notes;
    }
    return this.appointmentsRepo.save(appt);
  }

  async cancel(id: string, actor: { id: string; role: UserRole }): Promise<Appointment> {
    const appt = await this.findById(id, actor);
    if (
      appt.status === AppointmentStatus.CANCELLED ||
      appt.status === AppointmentStatus.COMPLETED ||
      appt.status === AppointmentStatus.NO_SHOW
    ) {
      throw new BadRequestException(`No se puede cancelar una cita en estado ${appt.status}`);
    }
    await this.assertCanCancel(appt, actor);
    appt.status = AppointmentStatus.CANCELLED;
    return this.appointmentsRepo.save(appt);
  }

  private async assertNoOverlap(
    patientId: string,
    doctorId: string,
    scheduledAt: Date,
    durationMinutes: number,
    excludeId?: string,
  ): Promise<void> {
    const start = scheduledAt;
    const end = new Date(start.getTime() + durationMinutes * 60_000);

    const qb = this.appointmentsRepo
      .createQueryBuilder('a')
      .where('a.status IN (:...active)', { active: ACTIVE_STATUSES })
      .andWhere(
        new Brackets((b) => {
          b.where('a.patientId = :patientId', { patientId }).orWhere('a.doctorId = :doctorId', {
            doctorId,
          });
        }),
      )
      .andWhere(
        `(a.scheduledAt < :end) AND (a.scheduledAt + (a.durationMinutes * INTERVAL '1 minute') > :start)`,
        { start, end },
      );

    if (excludeId) {
      qb.andWhere({ id: Not(excludeId) });
    }

    const overlaps = await qb.getCount();
    if (overlaps > 0) {
      throw new ConflictException('Existe una cita solapada para el paciente o el doctor');
    }
  }

  private async assertVisibility(
    appt: Appointment,
    actor: { id: string; role: UserRole },
  ): Promise<void> {
    if (actor.role === UserRole.ADMIN || actor.role === UserRole.RECEPTIONIST) {
      return;
    }
    if (actor.role === UserRole.DOCTOR && appt.doctorId === actor.id) {
      return;
    }
    if (actor.role === UserRole.PATIENT) {
      const patient = await this.patientsRepo.findOne({ where: { id: appt.patientId } });
      if (patient && patient.userId === actor.id) {
        return;
      }
    }
    throw new ForbiddenException('No autorizado para ver esta cita');
  }

  private async assertCanCancel(
    appt: Appointment,
    actor: { id: string; role: UserRole },
  ): Promise<void> {
    if (actor.role === UserRole.ADMIN) {
      return;
    }
    if (actor.role === UserRole.DOCTOR && appt.doctorId === actor.id) {
      return;
    }
    if (actor.role === UserRole.PATIENT) {
      const patient = await this.patientsRepo.findOne({ where: { id: appt.patientId } });
      if (patient && patient.userId === actor.id) {
        return;
      }
    }
    throw new ForbiddenException(
      'Solo el doctor asignado, el paciente dueño o un admin pueden cancelar',
    );
  }
}
