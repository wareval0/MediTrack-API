import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { AppointmentsService } from './appointments.service';
import { Appointment } from './entities/appointment.entity';
import { Patient } from '../patients/entities/patient.entity';
import { UsersService } from '../users/users.service';
import { UserRole } from '../users/entities/user.entity';
import { AppointmentStatus } from './enums/appointment-status.enum';

describe('AppointmentsService', () => {
  let service: AppointmentsService;
  let apptRepo: any;
  let patientRepo: any;
  let users: any;

  const future = (hoursFromNow: number): string =>
    new Date(Date.now() + hoursFromNow * 3600_000).toISOString();

  beforeEach(async () => {
    const overlapQB = {
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      innerJoin: jest.fn().mockReturnThis(),
      getCount: jest.fn().mockResolvedValue(0),
      getMany: jest.fn().mockResolvedValue([]),
    };

    apptRepo = {
      findOne: jest.fn(),
      create: jest.fn((entity) => entity),
      save: jest.fn((entity) =>
        Array.isArray(entity) ? Promise.resolve(entity) : Promise.resolve({ id: 'a-1', ...entity }),
      ),
      createQueryBuilder: jest.fn(() => overlapQB),
    };
    patientRepo = { findOne: jest.fn() };
    users = { findById: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AppointmentsService,
        { provide: getRepositoryToken(Appointment), useValue: apptRepo },
        { provide: getRepositoryToken(Patient), useValue: patientRepo },
        { provide: UsersService, useValue: users },
      ],
    }).compile();

    service = module.get(AppointmentsService);
  });

  describe('create', () => {
    const dto = (scheduledAt: string, overrides: any = {}) => ({
      patientId: 'p-1',
      doctorId: 'd-1',
      scheduledAt,
      reason: 'Chequeo',
      ...overrides,
    });

    it('falla si scheduledAt es menos de 1 hora en el futuro', async () => {
      await expect(
        service.create(dto(future(0.5)), { id: 'r-1', role: UserRole.RECEPTIONIST }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('falla si doctor no tiene rol doctor', async () => {
      users.findById.mockResolvedValue({ id: 'd-1', role: UserRole.PATIENT });
      await expect(
        service.create(dto(future(2)), { id: 'r-1', role: UserRole.RECEPTIONIST }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('falla si patient no existe', async () => {
      users.findById.mockResolvedValue({ id: 'd-1', role: UserRole.DOCTOR });
      patientRepo.findOne.mockResolvedValue(null);
      await expect(
        service.create(dto(future(2)), { id: 'r-1', role: UserRole.RECEPTIONIST }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('falla si paciente intenta agendar para otro paciente', async () => {
      users.findById.mockResolvedValue({ id: 'd-1', role: UserRole.DOCTOR });
      patientRepo.findOne.mockResolvedValue({ id: 'p-1', userId: 'other-user' });
      await expect(
        service.create(dto(future(2)), { id: 'me-user', role: UserRole.PATIENT }),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('falla con cita solapada (regla clave)', async () => {
      users.findById.mockResolvedValue({ id: 'd-1', role: UserRole.DOCTOR });
      patientRepo.findOne.mockResolvedValue({ id: 'p-1', userId: 'me-user' });
      // Forzar getCount > 0 para simular solapamiento
      const qb = {
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getCount: jest.fn().mockResolvedValue(1),
      };
      apptRepo.createQueryBuilder.mockReturnValue(qb);
      await expect(
        service.create(dto(future(2)), { id: 'r-1', role: UserRole.RECEPTIONIST }),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('crea correctamente cuando todo es válido', async () => {
      users.findById.mockResolvedValue({ id: 'd-1', role: UserRole.DOCTOR });
      patientRepo.findOne.mockResolvedValue({ id: 'p-1', userId: 'me-user' });
      const out = await service.create(dto(future(2)), {
        id: 'r-1',
        role: UserRole.RECEPTIONIST,
      });
      expect(out.status).toBe(AppointmentStatus.SCHEDULED);
      expect(out.durationMinutes).toBe(30);
    });
  });

  describe('updateStatus', () => {
    it('falla con transición inválida', async () => {
      apptRepo.findOne.mockResolvedValue({
        id: 'a-1',
        status: AppointmentStatus.CANCELLED,
        doctorId: 'd-1',
        patientId: 'p-1',
      });
      await expect(
        service.updateStatus(
          'a-1',
          { status: AppointmentStatus.COMPLETED },
          { id: 'admin', role: UserRole.ADMIN },
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('permite scheduled → confirmed', async () => {
      apptRepo.findOne.mockResolvedValue({
        id: 'a-1',
        status: AppointmentStatus.SCHEDULED,
        doctorId: 'd-1',
        patientId: 'p-1',
      });
      const out = await service.updateStatus(
        'a-1',
        { status: AppointmentStatus.CONFIRMED },
        { id: 'admin', role: UserRole.ADMIN },
      );
      expect(out.status).toBe(AppointmentStatus.CONFIRMED);
    });

    it('falla cancelando si actor no es doctor/paciente/admin', async () => {
      apptRepo.findOne.mockResolvedValue({
        id: 'a-1',
        status: AppointmentStatus.SCHEDULED,
        doctorId: 'd-1',
        patientId: 'p-1',
      });
      patientRepo.findOne.mockResolvedValue({ id: 'p-1', userId: 'other' });
      await expect(
        service.updateStatus(
          'a-1',
          { status: AppointmentStatus.CANCELLED },
          { id: 'r-1', role: UserRole.RECEPTIONIST },
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });
  });

  describe('cancel', () => {
    it('admin puede cancelar', async () => {
      apptRepo.findOne.mockResolvedValue({
        id: 'a-1',
        status: AppointmentStatus.SCHEDULED,
        doctorId: 'd-1',
        patientId: 'p-1',
      });
      const out = await service.cancel('a-1', { id: 'admin', role: UserRole.ADMIN });
      expect(out.status).toBe(AppointmentStatus.CANCELLED);
    });

    it('paciente dueño puede cancelar', async () => {
      apptRepo.findOne.mockResolvedValue({
        id: 'a-1',
        status: AppointmentStatus.SCHEDULED,
        doctorId: 'd-1',
        patientId: 'p-1',
      });
      patientRepo.findOne.mockResolvedValue({ id: 'p-1', userId: 'me-user' });
      const out = await service.cancel('a-1', { id: 'me-user', role: UserRole.PATIENT });
      expect(out.status).toBe(AppointmentStatus.CANCELLED);
    });

    it('paciente no dueño NO puede cancelar', async () => {
      apptRepo.findOne.mockResolvedValue({
        id: 'a-1',
        status: AppointmentStatus.SCHEDULED,
        doctorId: 'd-1',
        patientId: 'p-1',
      });
      patientRepo.findOne.mockResolvedValue({ id: 'p-1', userId: 'other' });
      await expect(
        service.cancel('a-1', { id: 'me-user', role: UserRole.PATIENT }),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('doctor no asignado NO puede cancelar', async () => {
      apptRepo.findOne.mockResolvedValue({
        id: 'a-1',
        status: AppointmentStatus.SCHEDULED,
        doctorId: 'd-1',
        patientId: 'p-1',
      });
      // visibility: doctor visualiza solo si doctorId == actor.id
      await expect(
        service.cancel('a-1', { id: 'd-2', role: UserRole.DOCTOR }),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('doctor asignado puede cancelar', async () => {
      apptRepo.findOne.mockResolvedValue({
        id: 'a-1',
        status: AppointmentStatus.SCHEDULED,
        doctorId: 'd-1',
        patientId: 'p-1',
      });
      const out = await service.cancel('a-1', { id: 'd-1', role: UserRole.DOCTOR });
      expect(out.status).toBe(AppointmentStatus.CANCELLED);
    });

    it('falla si la cita ya está cancelada', async () => {
      apptRepo.findOne.mockResolvedValue({
        id: 'a-1',
        status: AppointmentStatus.CANCELLED,
        doctorId: 'd-1',
        patientId: 'p-1',
      });
      await expect(
        service.cancel('a-1', { id: 'admin', role: UserRole.ADMIN }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('findById', () => {
    it('lanza NotFound si no existe', async () => {
      apptRepo.findOne.mockResolvedValue(null);
      await expect(
        service.findById('a-1', { id: 'admin', role: UserRole.ADMIN }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('findAll', () => {
    it('aplica filtros y respeta scope por rol (smoke)', async () => {
      const qb = {
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        innerJoin: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue([]),
      };
      apptRepo.createQueryBuilder.mockReturnValue(qb);
      await service.findAll(
        { from: future(1), to: future(48), status: AppointmentStatus.SCHEDULED },
        { id: 'd-1', role: UserRole.DOCTOR },
      );
      expect(qb.andWhere).toHaveBeenCalled();
    });
  });
});
