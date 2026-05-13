# Arquitectura — MediTrack API

## Visión general

MediTrack es una API REST construida sobre NestJS 10, con una arquitectura
en capas clásica: **Controller → Service → Repository (TypeORM)**. Cada
módulo es autocontenido (controlador, servicio, entidad, DTOs, tests), lo
que facilita aislar responsabilidades y testear con mocks sin tocar la BD.

```
HTTP Request
   │
   ▼
[Pipes]   ValidationPipe global (whitelist + transform)
   │
   ▼
[Guards]  JwtAuthGuard  (resuelve user) → RolesGuard (RBAC)
   │
   ▼
Controller   ────▶  Service  ────▶  Repository ────▶  PostgreSQL
   ▲                  │
   │                  └────── otros Services (UsersService, etc.)
   │
[Filter] HttpExceptionFilter (formatea errores)
[Interceptor] LoggingInterceptor (mide tiempo)
```

## Flujo de autenticación

Stateful: los refresh tokens se guardan en BD para poder revocarlos al
hacer logout o rotar credenciales. El access token es JWT firmado con
`JWT_ACCESS_SECRET` y vive 15 minutos.

```
sequenceDiagram
  Cliente   ->> AuthCtrl: POST /auth/login {email, password}
  AuthCtrl  ->> AuthService: login(dto)
  AuthService ->> UsersService: findByEmail
  UsersService -->> AuthService: User
  AuthService ->> bcrypt: compare(password, hash)
  AuthService ->> JwtService: sign(access)  + sign(refresh)
  AuthService ->> RTRepo: save(refreshToken, expiresAt, revokedAt=null)
  AuthService -->> Cliente: { accessToken, refreshToken, user }

  Cliente   ->> AuthCtrl: POST /auth/refresh {refreshToken}
  AuthCtrl  ->> JwtRefreshStrategy: validar firma + extraer payload
  AuthCtrl  ->> AuthService: refresh(token, payload)
  AuthService ->> RTRepo: findOne(token)
  AuthService ->> AuthService: chequear expiresAt + revokedAt
  AuthService -->> Cliente: { accessToken, refreshToken }

  Cliente   ->> AuthCtrl: POST /auth/logout {refreshToken}
  AuthCtrl  ->> AuthService: logout(userId, token)
  AuthService ->> RTRepo: save({...stored, revokedAt: now})
  AuthService -->> Cliente: 204
```

## Modelo de datos (ER)

```
┌────────────────┐ 1     1 ┌──────────────┐
│     User       │─────────│   Patient    │
│  id (uuid PK)  │         │  id (uuid PK)│
│  email UQ      │         │  userId FK UQ│
│  passwordHash  │         │  documentN UQ│
│  firstName     │         │  dateOfBirth │
│  lastName      │         │  phoneNumber │
│  role          │         │  address     │
│  isActive      │         │  bloodType   │
│  createdAt     │         │  allergies[] │
│  updatedAt     │         │  assignedDr  │─────┐
└──────┬─────────┘         │  isActive    │     │
       │ 1                 │  createdAt   │     │
       │                   │  updatedAt   │     │
       │ N                 └──────────────┘     │
┌──────▼──────────┐                              │
│ RefreshToken    │                              │
│  id PK          │                              │
│  userId FK      │                              │
│  token UQ       │                              │
│  expiresAt      │  ┌─────────────────────┐    │
│  revokedAt      │  │   Appointment       │    │
└─────────────────┘  │  id (uuid PK)       │    │
                     │  patientId FK ──────┘    │
                     │  doctorId FK ────────────┘
                     │  scheduledAt        │
                     │  durationMinutes    │
                     │  status enum        │
                     │  reason             │
                     │  notes              │
                     │  createdAt/updatedAt│
                     └─────────────────────┘
```

## Reglas de negocio (Appointments)

Implementadas en `AppointmentsService`:

1. **No solapamiento por paciente** y **por doctor** (status activos:
   `scheduled` o `confirmed`). Query SQL:
   `existing.scheduledAt < new.end AND existing.scheduledAt + duration > new.start`.
2. **Mínimo 1 hora en el futuro** (`MIN_LEAD_MS`).
3. **Doctor existe y tiene rol `doctor`**.
4. **Patient existe**.
5. **Transiciones de estado** definidas como matriz en `enums/appointment-status.enum.ts`.
6. **Solo doctor asignado, paciente dueño o admin pueden cancelar**.

## Visibilidad por rol

| Recurso       | admin | receptionist | doctor                        | patient                  |
| ------------- | :---: | :----------: | ----------------------------- | ------------------------ |
| Users         |  true    |      —       | —                             | sí mismo                 |
| Patients      |  true    |      true      | solo `assignedDoctorId = me`  | solo `userId = me`       |
| Appointments  |  true    |      true      | solo `doctorId = me`          | solo del paciente propio |

## Decisiones registradas

* [ADR-0001 — TypeORM vs Prisma](adr/0001-use-typeorm.md)
* [ADR-0002 — Refresh tokens stateful](adr/0002-jwt-with-refresh-tokens.md)
* [ADR-0003 — RBAC simple, no ABAC](adr/0003-rbac-strategy.md)
