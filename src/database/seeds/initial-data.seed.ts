import 'reflect-metadata';
import * as bcrypt from 'bcrypt';
import { AppDataSource } from '../data-source';
import { User, UserRole } from '../../modules/users/entities/user.entity';
import { Patient } from '../../modules/patients/entities/patient.entity';
import { Appointment } from '../../modules/appointments/entities/appointment.entity';
import { AppointmentStatus } from '../../modules/appointments/enums/appointment-status.enum';

const SALT = 10;

async function hash(pw: string): Promise<string> {
  return bcrypt.hash(pw, SALT);
}

async function ensureUser(data: {
  email: string;
  password: string;
  firstName: string;
  lastName: string;
  role: UserRole;
}): Promise<User> {
  const repo = AppDataSource.getRepository(User);
  const existing = await repo.findOne({ where: { email: data.email } });
  if (existing) {
    return existing;
  }
  const u = repo.create({
    email: data.email,
    firstName: data.firstName,
    lastName: data.lastName,
    role: data.role,
    passwordHash: await hash(data.password),
    isActive: true,
  });
  return repo.save(u);
}

async function ensurePatient(data: {
  user: User;
  documentNumber: string;
  dateOfBirth: string;
  phoneNumber?: string;
  bloodType?: string;
  allergies?: string[];
  assignedDoctorId?: string | null;
}): Promise<Patient> {
  const repo = AppDataSource.getRepository(Patient);
  const existing = await repo.findOne({ where: { documentNumber: data.documentNumber } });
  if (existing) {
    return existing;
  }
  const p = repo.create({
    userId: data.user.id,
    documentNumber: data.documentNumber,
    dateOfBirth: data.dateOfBirth,
    phoneNumber: data.phoneNumber ?? null,
    address: null,
    bloodType: data.bloodType ?? null,
    allergies: data.allergies ?? [],
    assignedDoctorId: data.assignedDoctorId ?? null,
    isActive: true,
  });
  return repo.save(p);
}

async function run(): Promise<void> {
  await AppDataSource.initialize();
  // eslint-disable-next-line no-console
  console.log('Seeding initial data...');

  const admin = await ensureUser({
    email: 'admin@meditrack.local',
    password: 'Admin123!',
    firstName: 'Ada',
    lastName: 'Admin',
    role: UserRole.ADMIN,
  });

  const drHouse = await ensureUser({
    email: 'dr.house@meditrack.local',
    password: 'Doctor123!',
    firstName: 'Gregory',
    lastName: 'House',
    role: UserRole.DOCTOR,
  });

  const drGrey = await ensureUser({
    email: 'dr.grey@meditrack.local',
    password: 'Doctor123!',
    firstName: 'Meredith',
    lastName: 'Grey',
    role: UserRole.DOCTOR,
  });

  const drStrange = await ensureUser({
    email: 'dr.strange@meditrack.local',
    password: 'Doctor123!',
    firstName: 'Stephen',
    lastName: 'Strange',
    role: UserRole.DOCTOR,
  });

  await ensureUser({
    email: 'recep@meditrack.local',
    password: 'Recep123!',
    firstName: 'Rita',
    lastName: 'Recepción',
    role: UserRole.RECEPTIONIST,
  });

  await ensureUser({
    email: 'recep2@meditrack.local',
    password: 'Recep123!',
    firstName: 'Mario',
    lastName: 'Mostrador',
    role: UserRole.RECEPTIONIST,
  });

  const pUser1 = await ensureUser({
    email: 'paciente1@meditrack.local',
    password: 'Patient123!',
    firstName: 'Juan',
    lastName: 'Pérez',
    role: UserRole.PATIENT,
  });
  const pUser2 = await ensureUser({
    email: 'paciente2@meditrack.local',
    password: 'Patient123!',
    firstName: 'Lucía',
    lastName: 'Mora',
    role: UserRole.PATIENT,
  });
  const pUser3 = await ensureUser({
    email: 'paciente3@meditrack.local',
    password: 'Patient123!',
    firstName: 'Carlos',
    lastName: 'Rojas',
    role: UserRole.PATIENT,
  });
  const pUser4 = await ensureUser({
    email: 'paciente4@meditrack.local',
    password: 'Patient123!',
    firstName: 'Ana',
    lastName: 'Salazar',
    role: UserRole.PATIENT,
  });
  const pUser5 = await ensureUser({
    email: 'paciente5@meditrack.local',
    password: 'Patient123!',
    firstName: 'Diego',
    lastName: 'Torres',
    role: UserRole.PATIENT,
  });

  const patient1 = await ensurePatient({
    user: pUser1,
    documentNumber: 'P-0001',
    dateOfBirth: '1985-03-12',
    phoneNumber: '+593-99-1110001',
    bloodType: 'O+',
    allergies: ['penicilina'],
    assignedDoctorId: drHouse.id,
  });
  const patient2 = await ensurePatient({
    user: pUser2,
    documentNumber: 'P-0002',
    dateOfBirth: '1992-07-04',
    phoneNumber: '+593-99-1110002',
    bloodType: 'A-',
    allergies: [],
    assignedDoctorId: drGrey.id,
  });
  const patient3 = await ensurePatient({
    user: pUser3,
    documentNumber: 'P-0003',
    dateOfBirth: '1978-11-30',
    phoneNumber: '+593-99-1110003',
    bloodType: 'B+',
    allergies: ['ibuprofeno'],
    assignedDoctorId: drHouse.id,
  });
  const patient4 = await ensurePatient({
    user: pUser4,
    documentNumber: 'P-0004',
    dateOfBirth: '2001-05-22',
    phoneNumber: '+593-99-1110004',
    bloodType: 'AB+',
    allergies: ['polen', 'mariscos'],
    assignedDoctorId: drStrange.id,
  });
  const patient5 = await ensurePatient({
    user: pUser5,
    documentNumber: 'P-0005',
    dateOfBirth: '1965-09-08',
    phoneNumber: '+593-99-1110005',
    bloodType: 'O-',
    allergies: [],
    assignedDoctorId: null,
  });

  // Citas: limpiar primero las existentes para evitar duplicados de seed.
  const apptRepo = AppDataSource.getRepository(Appointment);
  await apptRepo.clear();

  const now = new Date();
  const day = (offsetDays: number, hour: number, min = 0): Date => {
    const d = new Date(now);
    d.setDate(d.getDate() + offsetDays);
    d.setHours(hour, min, 0, 0);
    return d;
  };

  await apptRepo.save([
    apptRepo.create({
      patientId: patient1.id,
      doctorId: drHouse.id,
      scheduledAt: day(2, 9),
      durationMinutes: 30,
      status: AppointmentStatus.SCHEDULED,
      reason: 'Chequeo general',
      notes: null,
    }),
    apptRepo.create({
      patientId: patient2.id,
      doctorId: drGrey.id,
      scheduledAt: day(3, 10),
      durationMinutes: 45,
      status: AppointmentStatus.CONFIRMED,
      reason: 'Control postoperatorio',
      notes: 'Revisar herida quirúrgica',
    }),
    apptRepo.create({
      patientId: patient3.id,
      doctorId: drHouse.id,
      scheduledAt: day(-3, 14),
      durationMinutes: 30,
      status: AppointmentStatus.COMPLETED,
      reason: 'Dolor de cabeza',
      notes: 'Diagnóstico: migraña',
    }),
    apptRepo.create({
      patientId: patient1.id,
      doctorId: drGrey.id,
      scheduledAt: day(-5, 11),
      durationMinutes: 30,
      status: AppointmentStatus.CANCELLED,
      reason: 'Consulta dermatológica',
      notes: null,
    }),
    apptRepo.create({
      patientId: patient2.id,
      doctorId: drHouse.id,
      scheduledAt: day(-7, 16),
      durationMinutes: 30,
      status: AppointmentStatus.NO_SHOW,
      reason: 'Revisión',
      notes: null,
    }),
    apptRepo.create({
      patientId: patient4.id,
      doctorId: drStrange.id,
      scheduledAt: day(1, 8, 30),
      durationMinutes: 60,
      status: AppointmentStatus.SCHEDULED,
      reason: 'Consulta neurológica inicial',
      notes: null,
    }),
    apptRepo.create({
      patientId: patient4.id,
      doctorId: drStrange.id,
      scheduledAt: day(5, 15),
      durationMinutes: 30,
      status: AppointmentStatus.SCHEDULED,
      reason: 'Seguimiento neurológico',
      notes: null,
    }),
    apptRepo.create({
      patientId: patient5.id,
      doctorId: drGrey.id,
      scheduledAt: day(2, 14, 30),
      durationMinutes: 45,
      status: AppointmentStatus.CONFIRMED,
      reason: 'Evaluación cardiovascular',
      notes: 'Paciente refiere palpitaciones nocturnas',
    }),
    apptRepo.create({
      patientId: patient3.id,
      doctorId: drGrey.id,
      scheduledAt: day(-1, 9),
      durationMinutes: 30,
      status: AppointmentStatus.COMPLETED,
      reason: 'Resultados de laboratorio',
      notes: 'Glicemia en rango. Continuar dieta.',
    }),
    apptRepo.create({
      patientId: patient1.id,
      doctorId: drHouse.id,
      scheduledAt: day(7, 11),
      durationMinutes: 30,
      status: AppointmentStatus.SCHEDULED,
      reason: 'Control mensual',
      notes: null,
    }),
  ]);

  // eslint-disable-next-line no-console
  console.log(`Seed completo. Admin id: ${admin.id}`);
  await AppDataSource.destroy();
}

run().catch((err) => {
  // eslint-disable-next-line no-console
  console.error('Seed falló', err);
  process.exit(1);
});
