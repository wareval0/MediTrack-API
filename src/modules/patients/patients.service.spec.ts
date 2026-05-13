import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { PatientsService } from './patients.service';
import { Patient } from './entities/patient.entity';
import { UsersService } from '../users/users.service';
import { UserRole } from '../users/entities/user.entity';

describe('PatientsService', () => {
  let service: PatientsService;
  let repo: any;
  let users: any;

  beforeEach(async () => {
    repo = {
      findOne: jest.fn(),
      create: jest.fn((entity) => entity),
      save: jest.fn((entity) => Promise.resolve({ id: 'p-1', ...entity })),
      createQueryBuilder: jest.fn(() => ({
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue([]),
      })),
    };
    users = {
      create: jest.fn(),
      findById: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PatientsService,
        { provide: getRepositoryToken(Patient), useValue: repo },
        { provide: UsersService, useValue: users },
      ],
    }).compile();

    service = module.get(PatientsService);
  });

  describe('create', () => {
    it('falla si documento ya existe', async () => {
      repo.findOne.mockResolvedValueOnce({ id: 'existing' });
      await expect(
        service.create({
          documentNumber: 'DUP',
          dateOfBirth: '2000-01-01',
          email: 'a@x.com',
          password: 'pw12345678',
          firstName: 'A',
          lastName: 'B',
        }),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('exige datos para crear user si no se pasa userId', async () => {
      repo.findOne.mockResolvedValueOnce(null);
      await expect(
        service.create({
          documentNumber: 'X',
          dateOfBirth: '2000-01-01',
        } as any),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('valida que assignedDoctorId sea un doctor', async () => {
      repo.findOne.mockResolvedValueOnce(null);
      users.findById.mockResolvedValue({ id: 'u-2', role: UserRole.PATIENT });
      await expect(
        service.create({
          documentNumber: 'X',
          dateOfBirth: '2000-01-01',
          userId: 'u-1',
          assignedDoctorId: 'u-2',
        } as any),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('crea con datos válidos', async () => {
      repo.findOne.mockResolvedValueOnce(null);
      users.create.mockResolvedValue({ id: 'u-1' });
      const out = await service.create({
        documentNumber: 'X',
        dateOfBirth: '2000-01-01',
        email: 'a@x.com',
        password: 'pw12345678',
        firstName: 'A',
        lastName: 'B',
      });
      expect(out.documentNumber).toBe('X');
    });
  });

  describe('findAll', () => {
    it('admin recibe filtro vacío', async () => {
      const qb = repo.createQueryBuilder();
      await service.findAll({ id: 'admin', role: UserRole.ADMIN });
      expect(qb.where).not.toHaveBeenCalled();
    });

    it('doctor recibe filtro por assignedDoctorId', async () => {
      // recreate qb with spy
      const qb = {
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue([]),
      };
      repo.createQueryBuilder.mockReturnValue(qb);
      await service.findAll({ id: 'doc-1', role: UserRole.DOCTOR });
      expect(qb.where).toHaveBeenCalledWith('p.assignedDoctorId = :id', { id: 'doc-1' });
    });

    it('patient recibe filtro por userId', async () => {
      const qb = {
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue([]),
      };
      repo.createQueryBuilder.mockReturnValue(qb);
      await service.findAll({ id: 'pat-1', role: UserRole.PATIENT });
      expect(qb.where).toHaveBeenCalledWith('p.userId = :id', { id: 'pat-1' });
    });
  });

  describe('findById', () => {
    it('lanza NotFound si no existe', async () => {
      repo.findOne.mockResolvedValue(null);
      await expect(
        service.findById('p-1', { id: 'admin', role: UserRole.ADMIN }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('paciente solo puede ver sí mismo', async () => {
      repo.findOne.mockResolvedValue({ id: 'p-1', userId: 'other-user' });
      await expect(
        service.findById('p-1', { id: 'me', role: UserRole.PATIENT }),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('doctor puede ver solo sus pacientes asignados', async () => {
      repo.findOne.mockResolvedValue({ id: 'p-1', assignedDoctorId: 'doc-1' });
      const out = await service.findById('p-1', { id: 'doc-1', role: UserRole.DOCTOR });
      expect(out.id).toBe('p-1');
    });
  });

  describe('update', () => {
    it('paciente no puede modificar campos clínicos', async () => {
      repo.findOne.mockResolvedValue({ id: 'p-1', userId: 'me' });
      await expect(
        service.update('p-1', { bloodType: 'O+' }, { id: 'me', role: UserRole.PATIENT }),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('admin puede modificar campos clínicos', async () => {
      repo.findOne.mockResolvedValue({ id: 'p-1', userId: 'me' });
      const out = await service.update(
        'p-1',
        { bloodType: 'O+' },
        { id: 'admin', role: UserRole.ADMIN },
      );
      expect(out.bloodType).toBe('O+');
    });
  });

  describe('softDelete', () => {
    it('marca isActive false', async () => {
      repo.findOne.mockResolvedValue({ id: 'p-1', isActive: true });
      const out = await service.softDelete('p-1');
      expect(out.isActive).toBe(false);
    });

    it('lanza NotFound si no existe', async () => {
      repo.findOne.mockResolvedValue(null);
      await expect(service.softDelete('x')).rejects.toBeInstanceOf(NotFoundException);
    });
  });
});
