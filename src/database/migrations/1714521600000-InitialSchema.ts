import { MigrationInterface, QueryRunner } from 'typeorm';

export class InitialSchema1714521600000 implements MigrationInterface {
  name = 'InitialSchema1714521600000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS "uuid-ossp"`);

    await queryRunner.query(`
      CREATE TYPE "users_role_enum" AS ENUM ('admin','doctor','receptionist','patient')
    `);

    await queryRunner.query(`
      CREATE TABLE "users" (
        "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        "email" varchar(255) NOT NULL UNIQUE,
        "passwordHash" varchar(255) NOT NULL,
        "firstName" varchar(100) NOT NULL,
        "lastName" varchar(100) NOT NULL,
        "role" "users_role_enum" NOT NULL DEFAULT 'patient',
        "isActive" boolean NOT NULL DEFAULT true,
        "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(`CREATE INDEX "IDX_users_email" ON "users" ("email")`);

    await queryRunner.query(`
      CREATE TABLE "refresh_tokens" (
        "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        "userId" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
        "token" varchar(512) NOT NULL UNIQUE,
        "expiresAt" timestamptz NOT NULL,
        "revokedAt" timestamptz NULL,
        "createdAt" TIMESTAMP NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(`CREATE INDEX "IDX_rt_userId" ON "refresh_tokens" ("userId")`);

    await queryRunner.query(`
      CREATE TABLE "patients" (
        "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        "userId" uuid NOT NULL UNIQUE REFERENCES "users"("id") ON DELETE CASCADE,
        "documentNumber" varchar(32) NOT NULL UNIQUE,
        "dateOfBirth" date NOT NULL,
        "phoneNumber" varchar(32),
        "address" varchar(255),
        "bloodType" varchar(8),
        "allergies" text[] NOT NULL DEFAULT '{}',
        "assignedDoctorId" uuid REFERENCES "users"("id") ON DELETE SET NULL,
        "isActive" boolean NOT NULL DEFAULT true,
        "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_patients_assignedDoctorId" ON "patients" ("assignedDoctorId")`,
    );

    await queryRunner.query(`
      CREATE TYPE "appointments_status_enum" AS ENUM
      ('scheduled','confirmed','cancelled','completed','no_show')
    `);

    await queryRunner.query(`
      CREATE TABLE "appointments" (
        "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        "patientId" uuid NOT NULL REFERENCES "patients"("id") ON DELETE CASCADE,
        "doctorId" uuid NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT,
        "scheduledAt" timestamptz NOT NULL,
        "durationMinutes" integer NOT NULL DEFAULT 30,
        "status" "appointments_status_enum" NOT NULL DEFAULT 'scheduled',
        "reason" varchar(255) NOT NULL,
        "notes" text,
        "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_appt_doctor_scheduled" ON "appointments" ("doctorId","scheduledAt")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_appt_patient_scheduled" ON "appointments" ("patientId","scheduledAt")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "appointments"`);
    await queryRunner.query(`DROP TYPE IF EXISTS "appointments_status_enum"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "patients"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "refresh_tokens"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "users"`);
    await queryRunner.query(`DROP TYPE IF EXISTS "users_role_enum"`);
  }
}
