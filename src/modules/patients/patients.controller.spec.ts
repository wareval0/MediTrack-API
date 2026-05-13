import { PatientsController } from './patients.controller';
import { UserRole } from '../users/entities/user.entity';

describe('PatientsController', () => {
  let controller: PatientsController;
  let service: any;

  beforeEach(() => {
    service = {
      create: jest.fn().mockResolvedValue({ id: 'p-1' }),
      findAll: jest.fn().mockResolvedValue([]),
      findById: jest.fn().mockResolvedValue({ id: 'p-1' }),
      update: jest.fn().mockResolvedValue({ id: 'p-1' }),
      softDelete: jest.fn().mockResolvedValue({ id: 'p-1' }),
    };
    controller = new PatientsController(service);
  });

  it('create delega al service', async () => {
    await controller.create({
      documentNumber: 'X',
      dateOfBirth: '2000-01-01',
    } as any);
    expect(service.create).toHaveBeenCalled();
  });

  it('findAll delega al service con actor', async () => {
    await controller.findAll({ id: 'admin', email: 'a', role: UserRole.ADMIN });
    expect(service.findAll).toHaveBeenCalled();
  });

  it('findOne delega', async () => {
    await controller.findOne('p-1', { id: 'admin', email: 'a', role: UserRole.ADMIN });
    expect(service.findById).toHaveBeenCalled();
  });

  it('update delega', async () => {
    await controller.update('p-1', {}, { id: 'admin', email: 'a', role: UserRole.ADMIN });
    expect(service.update).toHaveBeenCalled();
  });

  it('remove delega', async () => {
    await controller.remove('p-1');
    expect(service.softDelete).toHaveBeenCalled();
  });
});
