# MediTrack API

[![CI/CD](https://img.shields.io/badge/CI%2FCD-pipeline-blue)](./.github/workflows/ci-cd.yml)
[![NestJS](https://img.shields.io/badge/NestJS-10.x-e0234e)](https://nestjs.com)
[![Coverage](https://img.shields.io/badge/coverage-%E2%89%A580%25-brightgreen)](./coverage)
[![License](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)

Backend en **NestJS + PostgreSQL + TypeORM** que modela la gestión de citas médicas de una clínica. Está concebido como **referencia técnica**: cubre desde el diseño de entidades hasta el despliegue continuo, pasando por reglas de negocio no triviales, autenticación con refresh tokens, control de acceso basado en roles, pruebas unitarias y end-to-end, y pipelines de CI/CD.

> **¿Para qué sirve este repo?**
> Para entender, con código real, **cómo se construye un backend NestJS profesional de punta a punta**. Cada capa del proyecto está pensada para ilustrar un patrón concreto. La guía [docs/patterns.md](docs/patterns.md) explica el porqué de cada decisión y dónde verla en el código.

## Qué cubre el proyecto

| Capa | Lo que se ilustra | Dónde mirar |
|---|---|---|
| **Modelado de datos** | Entidades con relaciones 1:1, 1:N y M:1; FKs con `CASCADE`/`RESTRICT`/`SET NULL`; índices compuestos; soft delete con `isActive`; migraciones explícitas con `up()`/`down()`. | [src/modules/*/entities/](src/modules/), [src/database/migrations/](src/database/migrations/) |
| **Servicios y reglas de negocio** | Detección de **solapamiento temporal** vía `QueryBuilder`; **matriz FSM** de transiciones de estado; **lead time** mínimo; scoping por rol en queries. | [src/modules/appointments/appointments.service.ts](src/modules/appointments/appointments.service.ts) |
| **Controllers y DTOs** | Controllers delgados; DTOs con `class-validator` y `@ApiProperty`; `ValidationPipe` global con `whitelist`/`forbidNonWhitelisted`; paginación y filtros tipados. | [src/modules/*/](src/modules/), [src/main.ts](src/main.ts) |
| **Autenticación y autorización** | JWT access (15m) **stateless** + refresh (7d) **stateful** persistido y revocable; `@Public()`, `@Roles(...)`, `@CurrentUser()`; `JwtAuthGuard` global. | [src/modules/auth/](src/modules/auth/), [src/common/guards/](src/common/guards/), [src/common/decorators/](src/common/decorators/) |
| **Configuración** | `ConfigModule` + validación Joi al arranque; secretos exigidos ≥32 chars; toda variable fuera del código. | [src/config/](src/config/) |
| **Logging y errores** | `nestjs-pino`; `LoggingInterceptor` que mide duración; `HttpExceptionFilter` con formato consistente. | [src/common/interceptors/](src/common/interceptors/), [src/common/filters/](src/common/filters/) |
| **Health checks** | `/api/health/live` y `/api/health/ready` para Docker y orquestadores. | [src/modules/health/](src/modules/health/) |
| **Testing** | Unit tests con mocks de repositorios (`getRepositoryToken`); e2e contra Postgres real con helpers de setup/truncate; matriz FSM probada con `it.each`. | [src/**/*.spec.ts](src/), [test/](test/) |
| **CI/CD y despliegue** | Pipeline GitHub Actions con lint + unit + e2e + Postgres efímero + build a GHCR + deploy SSH con healthcheck y rollback. Jenkinsfile equivalente. | [.github/workflows/ci-cd.yml](.github/workflows/ci-cd.yml), [Jenkinsfile](Jenkinsfile) |
| **Imagen Docker** | Multi-stage build (builder → prod-deps → runtime); usuario no-root; HEALTHCHECK; imagen final < 250MB. | [Dockerfile](Dockerfile) |

## Dominio de negocio

MediTrack modela una clínica con cuatro actores (`admin`, `doctor`, `receptionist`, `patient`) y cuatro entidades relacionadas:

```mermaid
erDiagram
    USER ||--o| PATIENT : "1:1 (userId)"
    USER ||--o{ PATIENT : "1:N nullable (assignedDoctorId)"
    USER ||--o{ APPOINTMENT : "1:N (doctorId)"
    USER ||--o{ REFRESH_TOKEN : "1:N (userId)"
    PATIENT ||--o{ APPOINTMENT : "1:N (patientId)"

    USER {
        uuid id PK
        string email UK
        string passwordHash
        string firstName
        string lastName
        enum role "admin|doctor|receptionist|patient"
        boolean isActive
    }
    PATIENT {
        uuid id PK
        uuid userId FK,UK
        string documentNumber UK
        date dateOfBirth
        string bloodType
        text_array allergies
        uuid assignedDoctorId FK "nullable"
        boolean isActive
    }
    APPOINTMENT {
        uuid id PK
        uuid patientId FK
        uuid doctorId FK
        timestamptz scheduledAt
        int durationMinutes "default 30"
        enum status "FSM: scheduled|confirmed|completed|cancelled|no_show"
        string reason
        text notes "nullable"
    }
    REFRESH_TOKEN {
        uuid id PK
        uuid userId FK
        string token UK "length 512"
        timestamptz expiresAt
        timestamptz revokedAt "nullable"
    }
```

### Reglas de negocio implementadas

Estas son las invariantes que el código hace cumplir: `appointments.service.ts`:

- **No solapamiento temporal:** un mismo doctor (o un mismo paciente) no puede tener dos citas activas cuyos intervalos `[scheduledAt, scheduledAt + durationMinutes)` se intersecten. Implementado con una sola query que evalúa la intersección — ver [docs/patterns.md §6](docs/patterns.md).
- **Lead time mínimo 1 hora:** las citas se agendan con al menos 1 hora de antelación.
- **Máquina de estados (FSM):** las transiciones de estado siguen una matriz declarativa `ALLOWED_TRANSITIONS`. `scheduled → {confirmed, cancelled, no_show}`, `confirmed → {completed, cancelled, no_show}`, las demás son terminales — ver [docs/patterns.md §5](docs/patterns.md).
- **Visibilidad por rol (scoping):** un `doctor` solo ve sus citas, un `patient` solo las propias, `admin`/`receptionist` ven todas. El filtro se aplica en el `QueryBuilder` del service, no en un guard.
- **Cancelación restringida:** solo el doctor asignado, el paciente dueño, o un `admin` pueden cancelar una cita.
- **Email único, password hasheada:** bcrypt con `saltRounds` configurable; `passwordHash` nunca se serializa (`@Exclude({ toPlainOnly: true })`).
- **Soft delete con `isActive`:** `User` y `Patient` no se borran físicamente; se desactivan para preservar integridad referencial e historial.

## Estructura del proyecto

```
src/
├── main.ts                    # Bootstrap: ValidationPipe global, Swagger, prefijo /api
├── app.module.ts              # Composición raíz
├── config/                    # ConfigModule + Joi
├── database/
│   ├── data-source.ts         # DataSource para CLI de TypeORM
│   ├── migrations/            # Una migración por cambio de schema
│   └── seeds/initial-data.seed.ts  # admin + 3 doctores + 2 recep + 5 pacientes + 10 citas
├── common/
│   ├── decorators/            # @Public, @Roles, @CurrentUser
│   ├── guards/                # JwtAuthGuard, RolesGuard
│   ├── filters/               # HttpExceptionFilter
│   └── interceptors/          # LoggingInterceptor
└── modules/
    ├── auth/                  # register, login, refresh, logout, /me
    ├── users/                 # CRUD admin, perfil propio
    ├── patients/              # CRUD con creación integrada de User
    ├── appointments/          # CRUD + reglas de negocio + FSM
    └── health/                # /live, /ready
test/
├── jest-e2e.json
├── helpers/                   # createTestApp, truncateAll, createUserWithRole
├── auth.e2e-spec.ts           # Flujo completo register→login→/me→refresh→logout
├── patients.e2e-spec.ts       # Scoping por rol, documento duplicado
└── appointments.e2e-spec.ts   # Solapamiento + lead time + matriz FSM con it.each
docs/
├── architecture.md            # Visión general en capas
├── api.md                     # Lista de endpoints
├── patterns.md                # Por qué de cada patrón aplicado
└── adr/                       # Architecture Decision Records
```

## Arquitectura (módulos)

```
                ┌────────────────────────────────────┐
                │           Cliente (HTTP)           │
                └──────────────────┬─────────────────┘
                                   │
                    ┌──────────────▼──────────────┐
                    │  Global ValidationPipe      │
                    │  JwtAuthGuard + RolesGuard  │
                    │  HttpExceptionFilter        │
                    │  LoggingInterceptor         │
                    └──────────────┬──────────────┘
                                   │
   ┌─────────────────┬─────────────┼──────────────┬─────────────┐
   ▼                 ▼             ▼              ▼             ▼
┌──────┐         ┌───────┐     ┌────────┐    ┌─────────┐   ┌────────┐
│ Auth │ ──────▶ │ Users │ ◀── │Patients│ ◀──│Appoint. │   │ Health │
└──┬───┘         └───┬───┘     └────┬───┘    └────┬────┘   └────────┘
   │                 │              │             │
   └─────────────────┴──────────────┴─────────────┘
                            │
                     ┌──────▼──────┐
                     │  TypeORM    │
                     │  PostgreSQL │
                     └─────────────┘
```

## Quickstart (5 comandos)

```bash
cp .env.example .env                              # 1) Variables
docker compose -f docker-compose.dev.yml up -d    # 2) DB + API en watch
docker compose exec api-dev npm run migration:run # 3) Migraciones
docker compose exec api-dev npm run seed          # 4) Datos de ejemplo
open http://localhost:3000/api/docs               # 5) Swagger UI
```

Credenciales del seed (todas con password formato `Rol123!`):

| Email | Rol | Password |
|---|---|---|
| `admin@meditrack.local` | admin | `Admin123!` |
| `dr.house@meditrack.local` | doctor | `Doctor123!` |
| `dr.grey@meditrack.local` | doctor | `Doctor123!` |
| `dr.strange@meditrack.local` | doctor | `Doctor123!` |
| `recep@meditrack.local` | receptionist | `Recep123!` |
| `paciente1@meditrack.local` | patient | `Patient123!` |

## Variables de entorno

| Variable                  | Requerida | Default        | Descripción                                      |
| ------------------------- | :-------: | -------------- | ------------------------------------------------ |
| `NODE_ENV`                |     —     | development    | Entorno (development\|test\|production)          |
| `PORT`                    |     —     | 3000           | Puerto HTTP                                      |
| `API_PREFIX`              |     —     | api            | Prefijo de rutas                                 |
| `SWAGGER_ENABLED`         |     —     | true           | Activa /api/docs                                 |
| `DB_HOST`                 |     ✓     | —              | Host Postgres                                    |
| `DB_PORT`                 |     ✓     | —              | Puerto Postgres                                  |
| `DB_USER`                 |     ✓     | —              | Usuario DB                                       |
| `DB_PASSWORD`             |     ✓     | —              | Password DB                                      |
| `DB_NAME`                 |     ✓     | —              | Nombre DB                                        |
| `DB_SYNCHRONIZE`          |     —     | false          | NUNCA true en producción                         |
| `DB_LOGGING`              |     —     | false          | Logs SQL                                         |
| `JWT_ACCESS_SECRET`       |     ✓     | —              | Secreto access token (≥32 chars)                 |
| `JWT_ACCESS_EXPIRES_IN`   |     —     | 15m            | TTL access token                                 |
| `JWT_REFRESH_SECRET`      |     ✓     | —              | Secreto refresh token (≥32 chars, distinto)      |
| `JWT_REFRESH_EXPIRES_IN`  |     —     | 7d             | TTL refresh token                                |
| `BCRYPT_SALT_ROUNDS`      |     —     | 10             | Cost factor bcrypt (4–15)                        |
| `LOG_LEVEL`               |     —     | info           | trace\|debug\|info\|warn\|error\|fatal           |

La app **falla al arranque** si falta cualquier variable marcada como requerida (validación con Joi en [src/config/validation.schema.ts](src/config/validation.schema.ts)).

## Tests

```bash
# Unit tests con coverage (umbral global 80%)
npm test -- --coverage

# E2E tests (requieren Postgres corriendo)
docker compose -f docker-compose.dev.yml up -d db
npm run test:e2e

# Todo en uno
npm run test:all
```

Los tests e2e cubren los flujos de extremo a extremo: registro/login/refresh/logout, creación de pacientes con scoping por rol, conflictos de solapamiento de citas, lead time, y **matriz parametrizada de transiciones FSM** (`it.each` con 6 transiciones válidas y 6 inválidas).

## Construir imagen Docker

```bash
npm run docker:build               # local: meditrack-api:local
docker images meditrack-api:local  # debe pesar < 250MB
```

El [Dockerfile](Dockerfile) usa tres etapas:

1. **builder** — instala toolchain (python3, make, g++ para bcrypt) y compila TypeScript.
2. **prod-deps** — `npm ci --omit=dev` y limpia archivos de desarrollo de `node_modules`.
3. **runtime** — copia solo `dist/` y dependencias de producción, corre como usuario `node` (no root), expone `/api/health/live` para `HEALTHCHECK`.

## Despliegue (CI/CD)

Pipeline automatizado:

- **Push a cualquier branch o PR** → ejecuta lint + unit tests con coverage + e2e contra un servicio Postgres efímero.
- **Tag `v*` (ej. `v1.0.0`)** → build & push a GHCR con tags semver (`v1`, `v1.0`, `v1.0.0`) y deploy SSH al servidor con health check post-deploy y **rollback automático** si el health check falla.

Pipelines disponibles:

- GitHub Actions: [`.github/workflows/ci-cd.yml`](.github/workflows/ci-cd.yml)
- Jenkins: [`Jenkinsfile`](Jenkinsfile) (ver credenciales requeridas en el header del archivo)

Ambos hacen lo mismo — están en paralelo para ilustrar el equivalente en ecosistemas distintos.

## Documentación

Una vez corriendo, **Swagger UI** está disponible en [http://localhost:3000/api/docs](http://localhost:3000/api/docs).

Documentación adicional en `docs/`:

- **[architecture.md](docs/architecture.md)** — Visión general en capas, flujo de autenticación, modelo de datos.
- **[api.md](docs/api.md)** — Lista de endpoints con códigos HTTP esperados.
- **[patterns.md](docs/patterns.md)** — **El porqué de cada patrón aplicado.** Lea esto si va a estudiar el código.
- **[adr/](docs/adr/)** — Architecture Decision Records: por qué TypeORM, por qué refresh tokens stateful, por qué RBAC simple.

## Convenciones

Conventional Commits sugeridos: `feat:`, `fix:`, `chore:`, `docs:`, `test:`, `refactor:`. Todo PR pasa por lint + tests + coverage gate antes de mergear.

## Licencia

MIT.
