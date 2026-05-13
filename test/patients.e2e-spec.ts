import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { createTestApp, destroyApp, truncateAll } from './helpers/test-app.factory';
import { createUserWithRole } from './helpers/auth.helper';
import { UserRole } from '../src/modules/users/entities/user.entity';
import { Patient } from '../src/modules/patients/entities/patient.entity';

describe('Patients (e2e)', () => {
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

  it('receptionist crea paciente; doctor lista solo asignados', async () => {
    const recep = await createUserWithRole(app, UserRole.RECEPTIONIST);
    const doctor = await createUserWithRole(app, UserRole.DOCTOR);

    const created = await request(app.getHttpServer())
      .post('/api/patients')
      .set('Authorization', `Bearer ${recep.accessToken}`)
      .send({
        documentNumber: 'P-E2E-001',
        dateOfBirth: '1990-01-01',
        email: 'paciente.e2e@meditrack.test',
        password: 'StrongPass123!',
        firstName: 'Pat',
        lastName: 'E2E',
      })
      .expect(201);

    const empty = await request(app.getHttpServer())
      .get('/api/patients')
      .set('Authorization', `Bearer ${doctor.accessToken}`)
      .expect(200);
    expect(empty.body).toHaveLength(0);

    // asignar doctor
    await request(app.getHttpServer())
      .patch(`/api/patients/${created.body.id}`)
      .set('Authorization', `Bearer ${recep.accessToken}`)
      .send({ assignedDoctorId: doctor.user.id })
      .expect(200);

    const populated = await request(app.getHttpServer())
      .get('/api/patients')
      .set('Authorization', `Bearer ${doctor.accessToken}`)
      .expect(200);
    expect(populated.body).toHaveLength(1);
    expect(populated.body[0].id).toBe(created.body.id);
  });

  it('rechaza documento duplicado con 409', async () => {
    const recep = await createUserWithRole(app, UserRole.RECEPTIONIST);

    await request(app.getHttpServer())
      .post('/api/patients')
      .set('Authorization', `Bearer ${recep.accessToken}`)
      .send({
        documentNumber: 'DUP-001',
        dateOfBirth: '1990-01-01',
        email: 'dup1@meditrack.test',
        password: 'StrongPass123!',
        firstName: 'A',
        lastName: 'B',
      })
      .expect(201);

    await request(app.getHttpServer())
      .post('/api/patients')
      .set('Authorization', `Bearer ${recep.accessToken}`)
      .send({
        documentNumber: 'DUP-001',
        dateOfBirth: '1991-02-02',
        email: 'dup2@meditrack.test',
        password: 'StrongPass123!',
        firstName: 'C',
        lastName: 'D',
      })
      .expect(409);
  });

  it('paciente solo puede ver sus propios datos', async () => {
    const recep = await createUserWithRole(app, UserRole.RECEPTIONIST);
    const patient = await createUserWithRole(app, UserRole.PATIENT);

    const ds = app.get(DataSource);
    const patRepo = ds.getRepository(Patient);
    const p = await patRepo.save(
      patRepo.create({
        userId: patient.user.id,
        documentNumber: 'PAT-OWN',
        dateOfBirth: '1990-01-01',
        allergies: [],
        isActive: true,
      }),
    );
    void recep; // Asegurar que existen otros usuarios

    const res = await request(app.getHttpServer())
      .get('/api/patients')
      .set('Authorization', `Bearer ${patient.accessToken}`)
      .expect(200);
    expect(res.body).toHaveLength(1);
    expect(res.body[0].id).toBe(p.id);
  });
});
