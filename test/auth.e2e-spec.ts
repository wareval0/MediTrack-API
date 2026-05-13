import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createTestApp, destroyApp, truncateAll } from './helpers/test-app.factory';

describe('Auth (e2e)', () => {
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

  it('flow completo register → login → /me → refresh → logout', async () => {
    // register
    const reg = await request(app.getHttpServer())
      .post('/api/auth/register')
      .send({
        email: 'flow@meditrack.test',
        password: 'StrongPass123!',
        firstName: 'Flow',
        lastName: 'User',
      })
      .expect(201);
    expect(reg.body.accessToken).toBeDefined();
    expect(reg.body.refreshToken).toBeDefined();

    // login
    const login = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ email: 'flow@meditrack.test', password: 'StrongPass123!' })
      .expect(200);

    const accessToken = login.body.accessToken as string;
    const refreshToken = login.body.refreshToken as string;

    // /me
    const me = await request(app.getHttpServer())
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    expect(me.body.email).toBe('flow@meditrack.test');

    // refresh
    const refresh = await request(app.getHttpServer())
      .post('/api/auth/refresh')
      .send({ refreshToken })
      .expect(200);
    expect(refresh.body.accessToken).toBeDefined();

    // logout
    await request(app.getHttpServer())
      .post('/api/auth/logout')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ refreshToken })
      .expect(204);

    // refresh tras logout debe fallar (token revocado)
    await request(app.getHttpServer()).post('/api/auth/refresh').send({ refreshToken }).expect(403);
  });

  it('rechaza login con password incorrecto', async () => {
    await request(app.getHttpServer())
      .post('/api/auth/register')
      .send({
        email: 'wrong@meditrack.test',
        password: 'StrongPass123!',
        firstName: 'F',
        lastName: 'L',
      })
      .expect(201);

    await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ email: 'wrong@meditrack.test', password: 'NotMyPass!' })
      .expect(401);
  });

  it('GET /api/auth/me sin token regresa 401', async () => {
    await request(app.getHttpServer()).get('/api/auth/me').expect(401);
  });
});
