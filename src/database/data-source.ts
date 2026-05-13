import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { User } from '../modules/users/entities/user.entity';
import { Patient } from '../modules/patients/entities/patient.entity';
import { Appointment } from '../modules/appointments/entities/appointment.entity';
import { RefreshToken } from '../modules/auth/entities/refresh-token.entity';

try {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  require('dotenv').config();
} catch {}

export const AppDataSource = new DataSource({
  type: 'postgres',
  host: process.env.DB_HOST ?? 'localhost',
  port: parseInt(process.env.DB_PORT ?? '5432', 10),
  username: process.env.DB_USER ?? 'meditrack',
  password: process.env.DB_PASSWORD ?? 'meditrack',
  database: process.env.DB_NAME ?? 'meditrack',
  synchronize: false,
  logging: process.env.DB_LOGGING === 'true',
  entities: [User, Patient, Appointment, RefreshToken],
  migrations: [__dirname + '/migrations/*{.ts,.js}'],
});
