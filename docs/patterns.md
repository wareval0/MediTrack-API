# Patrones aplicados en MediTrack

Esta guía recorre las **decisiones de diseño** del proyecto y explica el porqué de cada una, ligándolas a archivos concretos. Está pensada como referencia arquitectura.

> Si busca el qué (estructura de carpetas, lista de endpoints), vea [README.md](../README.md), [architecture.md](architecture.md) y [api.md](api.md). Este documento responde al **por qué**.

---

## 1. Capas y separación de responsabilidades

**Patrón:** *Module → Controller → Service → Repository*, con DTOs como contrato externo y entities como modelo persistido.

Cada módulo de negocio vive bajo [src/modules/](../src/modules/) y agrupa:

```
modulo/
├── entities/            ← representación persistida (TypeORM)
├── dto/                 ← contrato HTTP entrada/salida (class-validator)
├── modulo.service.ts    ← reglas de negocio y orquestación
├── modulo.controller.ts ← traducción HTTP ↔ servicio
└── modulo.module.ts     ← cableado de dependencias
```

**Por qué importa:**

- **Controllers delgados.** El controller traduce HTTP y delega; ninguna lógica de negocio vive ahí. Esto facilita migrar a otro transporte (GraphQL, gRPC) sin reescribir reglas.
- **Services puros.** Las reglas (no solapamiento, transiciones FSM, scoping) están en el service. Son testeables sin levantar el servidor HTTP.
- **DTOs ≠ entities.** Los DTOs son lo que el cliente envía/recibe, validado con `class-validator`. Las entities son lo que la BD almacena. Mezclar ambos (devolver la entity directamente) filtra campos sensibles (`passwordHash`) y acopla schema de BD al contrato API.

**Ver:**
- [appointments.controller.ts](../src/modules/appointments/appointments.controller.ts) — delgado, sin lógica.
- [appointments.service.ts](../src/modules/appointments/appointments.service.ts) — reglas concentradas aquí.

---

## 2. Validación declarativa con `class-validator` + `ValidationPipe` global

**Patrón:** Toda validación de entrada se declara en el DTO con decoradores; el pipe global aplica esa validación antes de que el handler reciba el request.

En [main.ts](../src/main.ts):

```typescript
app.useGlobalPipes(
  new ValidationPipe({
    whitelist: true,                // elimina propiedades no declaradas
    forbidNonWhitelisted: true,     // 400 si llegan extras
    transform: true,                // convierte primitivos según tipo
    transformOptions: { enableImplicitConversion: true },
  }),
);
```

**Por qué importa:**

- **`whitelist + forbidNonWhitelisted`:** evita que un cliente envíe `{ "role": "admin" }` al endpoint de registro y se cuele en el `User` por _mass assignment_. Si el DTO no declara `role`, se rechaza con 400.
- **`transform: true`:** convierte query strings (`?page=2`) a tipos correctos (`number`) cuando el DTO declara `@Type(() => Number)`. Sin esto, `page` llega como `"2"` y comparaciones numéricas fallan.
- **DTO ≠ entity ≠ tipo de respuesta.** El proyecto usa tres tipos distintos cuando es necesario (ej. `CreateAppointmentDto`, `Appointment` entity, `AppointmentResponse` implícita) para evitar acoplar el formato externo al interno.

**Ver:**
- [create-appointment.dto.ts](../src/modules/appointments/dto/create-appointment.dto.ts) — decoradores como contrato.
- [find-appointments.dto.ts](../src/modules/appointments/dto/find-appointments.dto.ts) — `@Type(() => Number)` para query strings.

---

## 3. RBAC con guard global + decoradores

**Patrón:** El `JwtAuthGuard` está **aplicado globalmente**; los endpoints públicos se marcan explícitamente con `@Public()`. La autorización por rol se hace con `@Roles(...)` + `RolesGuard`.

**Por qué globalmente y no por controlador:**

- **Seguridad por defecto.** Olvidar `@UseGuards(JwtAuthGuard)` en un nuevo endpoint lo deja accesible al público. Aplicado globalmente, el descuido es al revés: olvidar `@Public()` solo rompe el login (visible inmediatamente en pruebas), no abre una puerta trasera.
- **Decoradores compuestos.** `@Public()` y `@Roles(...)` son metadata leída por reflectores (`Reflector` en NestJS). Eso permite combinarlos: un endpoint con `@Roles(ADMIN)` ya está autenticado por el guard global y solo restringe el rol.

**Por qué scoping en el service y no en el guard:**

- Un guard solo puede decir sí/no. No puede modificar la query. Para "el doctor ve solo sus citas", el filtro `doctorId = currentUser.id` tiene que aplicarse al `QueryBuilder` — eso vive en el service, no en el guard.

**Ver:**
- [jwt-auth.guard.ts](../src/common/guards/jwt-auth.guard.ts) — chequea `@Public()` con `Reflector`.
- [roles.guard.ts](../src/common/guards/roles.guard.ts) — combina con el JWT guard.
- [appointments.service.ts](../src/modules/appointments/appointments.service.ts) — scoping en `findAll`.

---

## 4. JWT con refresh tokens stateful

**Patrón:** Access token corto (15 min) firmado y **no persistido**. Refresh token largo (7 días) firmado y **persistido** en la tabla `refresh_tokens` con campos `expiresAt` y `revokedAt`.

**Por qué stateful para refresh y stateless para access:**

| Aspecto | Access stateless | Refresh stateful |
|---|---|---|
| Validación | Solo firma JWT | Firma + lookup en BD |
| Revocación | Imposible antes de expirar | `revokedAt = NOW()` |
| Costo por request | Cero I/O | Una query a BD |
| Vida útil | 15 minutos | 7 días |

El access es **stateless** porque su corta vida limita el daño de un token robado; revocarlo no añade mucho frente al costo de chequear BD en cada request.

El refresh es **stateful** porque un logout debe **invalidar realmente** el token. Si fuera solo JWT firmado, el logout sería un "borrar del cliente" pero el token seguiría siendo válido si el atacante lo capturó.

**Detalles que importan:**

- **`jti` único por refresh token.** El payload incluye un UUID nuevo en cada login para que dos sesiones del mismo usuario tengan tokens distintos (y se puedan revocar independientemente).
- **Secrets separados.** `JWT_ACCESS_SECRET ≠ JWT_REFRESH_SECRET`. Si alguien filtra uno, el otro sigue protegido. Ambos validados ≥32 chars por Joi en arranque.
- **Cleanup de tokens expirados.** Existe `cleanupExpiredTokens()` para no acumular filas eternamente.

**Ver:**
- [refresh-token.entity.ts](../src/modules/auth/entities/refresh-token.entity.ts)
- [auth.service.ts](../src/modules/auth/auth.service.ts) — métodos `signTokens`, `refresh`, `logout`.
- [validation.schema.ts](../src/config/validation.schema.ts) — Joi exigiendo ≥32 chars.

---

## 5. Máquina de estados finita (FSM) con matriz declarativa

**Patrón:** El status de `Appointment` se modela como un enum + una matriz `ALLOWED_TRANSITIONS: Record<Status, Status[]>` que enumera qué transiciones son legales.

```typescript
export const ALLOWED_TRANSITIONS: Record<AppointmentStatus, AppointmentStatus[]> = {
  scheduled: [CONFIRMED, CANCELLED, NO_SHOW],
  confirmed: [COMPLETED, CANCELLED, NO_SHOW],
  cancelled: [],   // terminal
  completed: [],   // terminal
  no_show: [],     // terminal
};
```

**Por qué una matriz y no `if/else` en el service:**

- **Una sola fuente de verdad.** La matriz es la documentación de la FSM. Cambiar el comportamiento (ej. permitir `confirmed → scheduled`) es modificar una sola línea, no buscar todos los `if`.
- **Tests parametrizados.** Con `it.each(invalidTransitions)` se cubre exhaustivamente la matriz sin un test por caso. Si añade una transición nueva al enum y olvida actualizar la matriz, los tests parametrizados lo detectan.
- **Imposible saltar pasos accidentalmente.** Sin FSM, un bug que devuelva `status = 'completed'` desde `scheduled` (saltándose `confirmed`) pasaría desapercibido. Con la matriz, lanza `BadRequestException` y es visible.

**Ver:**
- [appointment-status.enum.ts](../src/modules/appointments/enums/appointment-status.enum.ts) — enum + matriz.
- [appointments.service.ts](../src/modules/appointments/appointments.service.ts) — método que consume la matriz.
- [appointments.e2e-spec.ts](../test/appointments.e2e-spec.ts) — `it.each` que prueba cada transición válida e inválida.

---

## 6. Detección de solapamiento temporal con `QueryBuilder`

**Patrón:** Para detectar si una nueva cita se solapa con citas existentes del mismo doctor, se hace **una sola query** que evalúa la intersección de intervalos `[scheduledAt, scheduledAt + duration)`.

```sql
a.scheduledAt < :end
AND a.scheduledAt + (a.durationMinutes * INTERVAL '1 minute') > :start
AND a.doctorId = :doctorId
AND a.status IN ('scheduled', 'confirmed')
```

**Por qué una sola query y no un `find` + filtro en memoria:**

- **Escalabilidad.** Cargar todas las citas del doctor a memoria y comparar en JS funciona con 10 citas, no con 10.000. La condición SQL usa el índice compuesto `(doctorId, scheduledAt)` y devuelve directamente las que solapan.
- **Atomicidad.** Hacer `find` + check + `save` en pasos separados deja una ventana de race condition: dos requests simultáneos pueden ambos pasar el check y ambos insertar. Una transacción serializa, pero la query unificada simplifica el caso típico.
- **Lógica de intersección bien conocida.** `[a, b)` y `[c, d)` solapan ⇔ `a < d ∧ c < b`. Es el patrón clásico para reservas, calendarios, planificación.

**Detalles:**

- Solo cuentan citas **activas** (`status ∈ {scheduled, confirmed}`). Una `cancelled` no bloquea el slot.
- Al actualizar (no crear), se excluye la cita actual del check con `id != :currentId`.
- Combinada con `Brackets` para validar tanto solapamiento del **doctor** como del **paciente** en una sola query con OR lógico.

**Ver:**
- [appointments.service.ts](../src/modules/appointments/appointments.service.ts) — método `assertNoOverlap` o equivalente.

---

## 7. Configuración tipada con validación al arranque (Joi)

**Patrón:** `ConfigModule.forRoot({ validationSchema })` con un schema Joi que **falla al arrancar** si una variable requerida falta o es inválida.

**Por qué:**

- **Fail fast.** Un secreto JWT vacío en producción es un bug grave. Detectarlo al instante del arranque (proceso muere con error claro) es mucho mejor que descubrirlo cuando un usuario falla al loguearse.
- **Documentación ejecutable.** El schema es la fuente única de qué espera la app. Cambiar de "default `15m`" a "default `30m`" se hace en un lugar.
- **Tipado mínimo.** `getOrThrow<T>('database.host')` ofrece tipos en la lectura. No se confía en `process.env.X` literal en código de negocio.

**Reglas duras del schema:**

- `JWT_ACCESS_SECRET` y `JWT_REFRESH_SECRET`: `Joi.string().min(32).required()`.
- `DB_*`: todas requeridas, sin defaults.
- `BCRYPT_SALT_ROUNDS`: `Joi.number().min(4).max(15).default(10)`.

**Ver:**
- [configuration.ts](../src/config/configuration.ts) — tipos.
- [validation.schema.ts](../src/config/validation.schema.ts) — reglas Joi.

---

## 8. Soft delete con `isActive`

**Patrón:** Eliminar = marcar `isActive = false`. Los listados filtran `isActive = true` por defecto.

**Por qué soft delete y no `DELETE` físico:**

- **Integridad referencial.** Borrar un doctor con citas en `RESTRICT` bloquea el delete. Borrar un paciente con citas en `CASCADE` se las lleva todas. Soft delete preserva el historial.
- **Auditoría.** "¿Por qué este paciente desapareció?" tiene respuesta: alguien lo desactivó (con `updatedAt`).
- **Reversible.** Reactivar un usuario que se desactivó por error es `UPDATE`, no recuperar de backup.

**Cuándo NO usar soft delete:**

- Datos genuinamente efímeros (sesiones expiradas, caches).
- Cumplimiento legal (GDPR "derecho al olvido" requiere borrado real).

En MediTrack: User y Patient usan soft delete; RefreshToken usa `revokedAt` (variante del mismo patrón); Appointment se cancela (status), no se borra.

**Ver:**
- [user.entity.ts](../src/modules/users/entities/user.entity.ts) — campo `isActive`.
- [patients.service.ts](../src/modules/patients/patients.service.ts) — método `softDelete`.

---

## 9. Migraciones explícitas vs `synchronize: true`

**Patrón:** En desarrollo se permite `DB_SYNCHRONIZE=true` para iterar rápido. En producción y CI: **`false` siempre**, todo cambio de schema vía migración.

**Por qué:**

- `synchronize` **borra columnas y tablas** que no estén en las entities. Renombrar un campo es perder los datos del campo viejo.
- Las migraciones tienen `down()`. `synchronize` no.
- En equipo, "yo lo corrí en mi máquina" no es un release. La migración es código revisable.

**Ver:**
- [docker-compose.dev.yml:20](../docker-compose.dev.yml) — `DB_SYNCHRONIZE: 'true'` solo en dev.
- [docker-compose.yml](../docker-compose.yml) — `DB_SYNCHRONIZE` no aparece (default false).
- [1714521600000-InitialSchema.ts](../src/database/migrations/1714521600000-InitialSchema.ts) — migración real con `up()` y `down()`.

---

## 10. Testing piramidal con helpers

**Patrón:**
- **Unit tests** (rápidos, sin BD): `*.spec.ts` colocalizados con el código, mock de repositorios con `getRepositoryToken`.
- **E2E tests** (lentos, con BD real): `test/*.e2e-spec.ts`, levantan la app completa contra Postgres, truncan tablas entre tests.

**Por qué helpers de e2e:**

[test/helpers/test-app.factory.ts](../test/helpers/test-app.factory.ts) y [auth.helper.ts](../test/helpers/auth.helper.ts) factorizan:

- `createTestApp()` — construye la app NestJS con `ValidationPipe` global. Sin esto, cada suite reinstancia 30 líneas de boilerplate.
- `truncateAll(app)` — `TRUNCATE … RESTART IDENTITY CASCADE` en orden correcto entre tests. Aislamiento sin recrear schema.
- `createUserWithRole(app, role)` — registra un usuario, lo loguea, devuelve `{ user, accessToken }`. Es la dependencia más usada en e2e.

**Coverage threshold de 80%** ([package.json#jest.coverageThreshold](../package.json)) hace explícito qué nivel de testing se exige; un PR que baje de 80% rompe CI.

**Ver:**
- [auth.e2e-spec.ts](../test/auth.e2e-spec.ts) — patrón de e2e.
- [roles.guard.spec.ts](../src/common/guards/roles.guard.spec.ts) — patrón de unit con `Reflector` mockeado.

---

## 11. CI/CD: lint → test → build → deploy

**Patrón:** El pipeline ([.github/workflows/ci-cd.yml](../.github/workflows/ci-cd.yml)) tiene tres jobs encadenados:

1. **test** — corre en cada push y PR. Lint (`--max-warnings 0`), tests unitarios con coverage, e2e con servicio Postgres efímero. **Bloquea merge si falla.**
2. **build-and-push** — solo en tags `v*`. Construye imagen Docker, la publica en GHCR con tags semver (`vX`, `vX.Y`, `vX.Y.Z`).
3. **deploy** — solo en tags `v*`, después del build. SSH al servidor, `docker compose pull && up -d`, healthcheck con rollback automático si falla.

**Por qué encadenado y no monolítico:**

- **Costo:** cada PR corre solo el job de tests. Construir Docker en cada PR sería desperdicio.
- **Rollback automático:** el deploy guarda `APP_VERSION` previo antes de actualizar. Si el healthcheck falla post-deploy, restaura la versión anterior y devuelve exit 1 (la pipeline queda roja).
- **Auditabilidad:** un tag `v1.4.2` queda asociado a una imagen `ghcr.io/.../meditrack:1.4.2` específica, no a "lo que estaba en main esa noche".

**El Jenkinsfile** ([Jenkinsfile](../Jenkinsfile)) tiene la misma estructura para comparación pedagógica entre Actions e infra propia.

---

## 12. Lo que MediTrack deliberadamente NO hace

Decisiones de omisión que también son patrones:

- **No usa Prisma.** Eligió TypeORM por su CLI de migraciones más madura y su modelo de relaciones más cercano a SQL puro. Ver [docs/adr/0001-use-typeorm.md](adr/0001-use-typeorm.md).
- **No tiene ABAC ni Casbin.** El RBAC con `@Roles + RolesGuard + scoping en service` cubre los casos reales sin la complejidad de un motor de políticas. Ver [docs/adr/0003-rbac-strategy.md](adr/0003-rbac-strategy.md).
- **No tiene un message broker ni jobs en background.** Recordatorios de cita, envío de emails, etc., serían una buena extensión pero quedan fuera del alcance pedagógico inicial.
- **No tiene rate limiting ni helmet.** Producción real necesita ambos; este proyecto los omite para mantener el foco en patrones de dominio.

Reconocer **qué no está** es tan importante como reconocer qué está: indica los siguientes pasos cuando este proyecto se gradúe de "ejercicio" a "sistema en producción".
