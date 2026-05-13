import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { createTestApp, destroyApp, truncateAll } from './helpers/test-app.factory';
import { createUserWithRole } from './helpers/auth.helper';
import { UserRole } from '../src/modules/users/entities/user.entity';
import { Patient } from '../src/modules/patients/entities/patient.entity';
import { Appointment } from '../src/modules/appointments/entities/appointment.entity';
import { AppointmentStatus } from '../src/modules/appointments/enums/appointment-status.enum';

describe('Appointments (e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    await destroyApp(app);
  });

  beforeEach(async () => {
    await truncateAll(app);
  });

  function futureIso(hoursFromNow: number): string {
    return new Date(Date.now() + hoursFromNow * 3600_000).toISOString();
  }

  it('flow: receptionist agenda → solapada falla 409 → paciente confirma → doctor completa', async () => {
    const recep = await createUserWithRole(app, UserRole.RECEPTIONIST);
    const doctor = await createUserWithRole(app, UserRole.DOCTOR);
    const patient = await createUserWithRole(app, UserRole.PATIENT);

    const ds = app.get(DataSource);
    const patRepo = ds.getRepository(Patient);
    const pat = await patRepo.save(
      patRepo.create({
        userId: patient.user.id,
        documentNumber: 'APPT-PAT-1',
        dateOfBirth: '1990-01-01',
        allergies: [],
        assignedDoctorId: doctor.user.id,
        isActive: true,
      }),
    );

    const slotIso = futureIso(3);

    // crear cita
    const created = await request(app.getHttpServer())
      .post('/api/appointments')
      .set('Authorization', `Bearer ${recep.accessToken}`)
      .send({
        patientId: pat.id,
        doctorId: doctor.user.id,
        scheduledAt: slotIso,
        reason: 'Chequeo',
      })
      .expect(201);

    // intentar solapar
    await request(app.getHttpServer())
      .post('/api/appointments')
      .set('Authorization', `Bearer ${recep.accessToken}`)
      .send({
        patientId: pat.id,
        doctorId: doctor.user.id,
        scheduledAt: slotIso,
        reason: 'Otra',
      })
      .expect(409);

    // paciente confirma
    const confirmed = await request(app.getHttpServer())
      .patch(`/api/appointments/${created.body.id}/status`)
      .set('Authorization', `Bearer ${patient.accessToken}`)
      .send({ status: AppointmentStatus.CONFIRMED })
      .expect(200);
    expect(confirmed.body.status).toBe(AppointmentStatus.CONFIRMED);

    // doctor completa
    const completed = await request(app.getHttpServer())
      .patch(`/api/appointments/${created.body.id}/status`)
      .set('Authorization', `Bearer ${doctor.accessToken}`)
      .send({ status: AppointmentStatus.COMPLETED, notes: 'Sin novedad' })
      .expect(200);
    expect(completed.body.status).toBe(AppointmentStatus.COMPLETED);
    expect(completed.body.notes).toBe('Sin novedad');
  });

  it('rechaza cita con menos de 1 hora de anticipación', async () => {
    const recep = await createUserWithRole(app, UserRole.RECEPTIONIST);
    const doctor = await createUserWithRole(app, UserRole.DOCTOR);
    const patient = await createUserWithRole(app, UserRole.PATIENT);

    const ds = app.get(DataSource);
    const patRepo = ds.getRepository(Patient);
    const pat = await patRepo.save(
      patRepo.create({
        userId: patient.user.id,
        documentNumber: 'APPT-PAT-2',
        dateOfBirth: '1990-01-01',
        allergies: [],
        isActive: true,
      }),
    );

    await request(app.getHttpServer())
      .post('/api/appointments')
      .set('Authorization', `Bearer ${recep.accessToken}`)
      .send({
        patientId: pat.id,
        doctorId: doctor.user.id,
        scheduledAt: futureIso(0.5),
        reason: 'Urgente',
      })
      .expect(400);
  });

  it('paciente no dueño no puede cancelar', async () => {
    const recep = await createUserWithRole(app, UserRole.RECEPTIONIST);
    const doctor = await createUserWithRole(app, UserRole.DOCTOR);
    const owner = await createUserWithRole(app, UserRole.PATIENT);
    const intruder = await createUserWithRole(app, UserRole.PATIENT);

    const ds = app.get(DataSource);
    const patRepo = ds.getRepository(Patient);
    const pat = await patRepo.save(
      patRepo.create({
        userId: owner.user.id,
        documentNumber: 'APPT-PAT-3',
        dateOfBirth: '1990-01-01',
        allergies: [],
        isActive: true,
      }),
    );

    const created = await request(app.getHttpServer())
      .post('/api/appointments')
      .set('Authorization', `Bearer ${recep.accessToken}`)
      .send({
        patientId: pat.id,
        doctorId: doctor.user.id,
        scheduledAt: futureIso(5),
        reason: 'Chequeo',
      })
      .expect(201);

    await request(app.getHttpServer())
      .delete(`/api/appointments/${created.body.id}`)
      .set('Authorization', `Bearer ${intruder.accessToken}`)
      .expect(403);
  });

  describe('matriz de transiciones FSM', () => {
    const invalid: ReadonlyArray<[AppointmentStatus, AppointmentStatus]> = [
      [AppointmentStatus.SCHEDULED, AppointmentStatus.COMPLETED],
      [AppointmentStatus.CANCELLED, AppointmentStatus.CONFIRMED],
      [AppointmentStatus.CANCELLED, AppointmentStatus.COMPLETED],
      [AppointmentStatus.COMPLETED, AppointmentStatus.SCHEDULED],
      [AppointmentStatus.COMPLETED, AppointmentStatus.CANCELLED],
      [AppointmentStatus.NO_SHOW, AppointmentStatus.SCHEDULED],
    ];

    const valid: ReadonlyArray<[AppointmentStatus, AppointmentStatus]> = [
      [AppointmentStatus.SCHEDULED, AppointmentStatus.CONFIRMED],
      [AppointmentStatus.SCHEDULED, AppointmentStatus.CANCELLED],
      [AppointmentStatus.SCHEDULED, AppointmentStatus.NO_SHOW],
      [AppointmentStatus.CONFIRMED, AppointmentStatus.COMPLETED],
      [AppointmentStatus.CONFIRMED, AppointmentStatus.CANCELLED],
      [AppointmentStatus.CONFIRMED, AppointmentStatus.NO_SHOW],
    ];

    async function seedAppointment(status: AppointmentStatus): Promise<string> {
      const recep = await createUserWithRole(app, UserRole.RECEPTIONIST);
      void recep;
      const doctor = await createUserWithRole(app, UserRole.DOCTOR);
      const patientUser = await createUserWithRole(app, UserRole.PATIENT);

      const ds = app.get(DataSource);
      const patRepo = ds.getRepository(Patient);
      const pat = await patRepo.save(
        patRepo.create({
          userId: patientUser.user.id,
          documentNumber: `FSM-${Math.random().toString(36).slice(2, 10)}`,
          dateOfBirth: '1990-01-01',
          allergies: [],
          isActive: true,
        }),
      );

      const apptRepo = ds.getRepository(Appointment);
      const appt = await apptRepo.save(
        apptRepo.create({
          patientId: pat.id,
          doctorId: doctor.user.id,
          scheduledAt: new Date(Date.now() + 6 * 3600_000),
          durationMinutes: 30,
          status,
          reason: 'FSM test',
        }),
      );
      return appt.id;
    }

    it.each(invalid)('rechaza transición inválida %s → %s con 400', async (from, to) => {
      const apptId = await seedAppointment(from);
      const admin = await createUserWithRole(app, UserRole.ADMIN);

      await request(app.getHttpServer())
        .patch(`/api/appointments/${apptId}/status`)
        .set('Authorization', `Bearer ${admin.accessToken}`)
        .send({ status: to })
        .expect(400);
    });

    it.each(valid)('acepta transición válida %s → %s con 200', async (from, to) => {
      const apptId = await seedAppointment(from);
      const admin = await createUserWithRole(app, UserRole.ADMIN);

      const res = await request(app.getHttpServer())
        .patch(`/api/appointments/${apptId}/status`)
        .set('Authorization', `Bearer ${admin.accessToken}`)
        .send({ status: to })
        .expect(200);
      expect(res.body.status).toBe(to);
    });
  });
});
