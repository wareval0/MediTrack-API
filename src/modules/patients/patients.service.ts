import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Patient } from './entities/patient.entity';
import { CreatePatientDto } from './dto/create-patient.dto';
import { UpdatePatientDto } from './dto/update-patient.dto';
import { UsersService } from '../users/users.service';
import { UserRole } from '../users/entities/user.entity';

const CLINICAL_FIELDS = new Set(['bloodType', 'allergies', 'assignedDoctorId']);

@Injectable()
export class PatientsService {
  constructor(
    @InjectRepository(Patient)
    private readonly patientsRepo: Repository<Patient>,
    private readonly usersService: UsersService,
  ) {}

  async create(dto: CreatePatientDto): Promise<Patient> {
    const dup = await this.patientsRepo.findOne({ where: { documentNumber: dto.documentNumber } });
    if (dup) {
      throw new ConflictException('Documento ya registrado');
    }

    let userId = dto.userId;
    if (!userId) {
      if (!dto.email || !dto.password || !dto.firstName || !dto.lastName) {
        throw new BadRequestException(
          'Se requiere userId existente o email/password/firstName/lastName para crear el usuario',
        );
      }
      const user = await this.usersService.create({
        email: dto.email,
        password: dto.password,
        firstName: dto.firstName,
        lastName: dto.lastName,
        role: UserRole.PATIENT,
      });
      userId = user.id;
    } else {
      await this.usersService.findById(userId);
    }

    if (dto.assignedDoctorId) {
      const doctor = await this.usersService.findById(dto.assignedDoctorId);
      if (doctor.role !== UserRole.DOCTOR) {
        throw new BadRequestException('assignedDoctorId no corresponde a un doctor');
      }
    }

    const entity = this.patientsRepo.create({
      userId,
      documentNumber: dto.documentNumber,
      dateOfBirth: dto.dateOfBirth,
      phoneNumber: dto.phoneNumber ?? null,
      address: dto.address ?? null,
      bloodType: dto.bloodType ?? null,
      allergies: dto.allergies ?? [],
      assignedDoctorId: dto.assignedDoctorId ?? null,
      isActive: true,
    });
    return this.patientsRepo.save(entity);
  }

  async findAll(actor: { id: string; role: UserRole }): Promise<Patient[]> {
    const qb = this.patientsRepo.createQueryBuilder('p');
    if (actor.role === UserRole.DOCTOR) {
      qb.where('p.assignedDoctorId = :id', { id: actor.id });
    } else if (actor.role === UserRole.PATIENT) {
      qb.where('p.userId = :id', { id: actor.id });
    }
    qb.orderBy('p.createdAt', 'DESC');
    return qb.getMany();
  }

  async findById(id: string, actor: { id: string; role: UserRole }): Promise<Patient> {
    const patient = await this.patientsRepo.findOne({ where: { id } });
    if (!patient) {
      throw new NotFoundException(`Paciente ${id} no encontrado`);
    }
    this.assertVisibility(patient, actor);
    return patient;
  }

  async update(
    id: string,
    dto: UpdatePatientDto,
    actor: { id: string; role: UserRole },
  ): Promise<Patient> {
    const patient = await this.patientsRepo.findOne({ where: { id } });
    if (!patient) {
      throw new NotFoundException(`Paciente ${id} no encontrado`);
    }
    this.assertCanEdit(patient, actor, dto);

    if (dto.assignedDoctorId !== undefined && dto.assignedDoctorId !== null) {
      const doctor = await this.usersService.findById(dto.assignedDoctorId);
      if (doctor.role !== UserRole.DOCTOR) {
        throw new BadRequestException('assignedDoctorId no corresponde a un doctor');
      }
    }

    Object.assign(patient, dto);
    return this.patientsRepo.save(patient);
  }

  async softDelete(id: string): Promise<Patient> {
    const patient = await this.patientsRepo.findOne({ where: { id } });
    if (!patient) {
      throw new NotFoundException(`Paciente ${id} no encontrado`);
    }
    patient.isActive = false;
    return this.patientsRepo.save(patient);
  }

  private assertVisibility(patient: Patient, actor: { id: string; role: UserRole }): void {
    if (actor.role === UserRole.ADMIN || actor.role === UserRole.RECEPTIONIST) {
      return;
    }
    if (actor.role === UserRole.DOCTOR && patient.assignedDoctorId === actor.id) {
      return;
    }
    if (actor.role === UserRole.PATIENT && patient.userId === actor.id) {
      return;
    }
    throw new ForbiddenException('No autorizado para ver este paciente');
  }

  private assertCanEdit(
    patient: Patient,
    actor: { id: string; role: UserRole },
    dto: UpdatePatientDto,
  ): void {
    const isOwner = patient.userId === actor.id;
    const isStaff = actor.role === UserRole.ADMIN || actor.role === UserRole.RECEPTIONIST;

    if (!isStaff && !isOwner) {
      throw new ForbiddenException('No autorizado');
    }

    if (isOwner && !isStaff) {
      const touchedClinical = Object.keys(dto).some((k) => CLINICAL_FIELDS.has(k));
      if (touchedClinical) {
        throw new ForbiddenException('Pacientes no pueden modificar datos clínicos');
      }
    }
  }
}
