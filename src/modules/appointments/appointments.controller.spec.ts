import { AppointmentsController } from './appointments.controller';
import { AppointmentStatus } from './enums/appointment-status.enum';
import { UserRole } from '../users/entities/user.entity';

describe('AppointmentsController', () => {
  let controller: AppointmentsController;
  let service: any;
  const actor = { id: 'admin', email: 'a@x.com', role: UserRole.ADMIN };

  beforeEach(() => {
    service = {
      create: jest.fn().mockResolvedValue({ id: 'a-1' }),
      findAll: jest.fn().mockResolvedValue([]),
      findById: jest.fn().mockResolvedValue({ id: 'a-1' }),
      updateStatus: jest.fn().mockResolvedValue({ id: 'a-1' }),
      cancel: jest.fn().mockResolvedValue({ id: 'a-1' }),
    };
    controller = new AppointmentsController(service);
  });

  it('create delega', async () => {
    await controller.create({} as any, actor);
    expect(service.create).toHaveBeenCalled();
  });

  it('findAll delega', async () => {
    await controller.findAll({}, actor);
    expect(service.findAll).toHaveBeenCalled();
  });

  it('findOne delega', async () => {
    await controller.findOne('a-1', actor);
    expect(service.findById).toHaveBeenCalled();
  });

  it('updateStatus delega', async () => {
    await controller.updateStatus('a-1', { status: AppointmentStatus.CONFIRMED }, actor);
    expect(service.updateStatus).toHaveBeenCalled();
  });

  it('remove delega a cancel', async () => {
    await controller.remove('a-1', actor);
    expect(service.cancel).toHaveBeenCalled();
  });
});
