# API — MediTrack

Todas las rutas viven bajo el prefijo `/api`. Los endpoints son JSON,
y los protegidos requieren `Authorization: Bearer <accessToken>` salvo
los marcados como **Public**.

## Auth

| Método | Path                | Auth | Descripción                                           |
| ------ | ------------------- | ---- | ----------------------------------------------------- |
| POST   | `/auth/register`    | —    | Crea usuario con rol `patient`                        |
| POST   | `/auth/login`       | —    | Devuelve `{ accessToken, refreshToken, user }`        |
| POST   | `/auth/refresh`     | —    | Recibe `{ refreshToken }`, devuelve nuevos tokens     |
| POST   | `/auth/logout`      | true    | Recibe `{ refreshToken }`, lo marca como revocado     |
| GET    | `/auth/me`          | true    | Datos del usuario autenticado                         |

## Users

| Método | Path           | Roles permitidos                  | Descripción                          |
| ------ | -------------- | --------------------------------- | ------------------------------------ |
| GET    | `/users`       | admin                             | Lista paginada (filtros: `role`)     |
| GET    | `/users/:id`   | admin · self                      | Detalle de un user                   |
| PATCH  | `/users/:id`   | admin · self (sin cambiar rol)    | Actualiza user                       |
| DELETE | `/users/:id`   | admin                             | Soft delete (isActive=false)         |

## Patients

| Método | Path            | Roles permitidos              | Descripción                              |
| ------ | --------------- | ----------------------------- | ---------------------------------------- |
| POST   | `/patients`     | admin · receptionist          | Crea paciente (puede crear el User)      |
| GET    | `/patients`     | (todos, scope por rol)        | admin/recep ven todo; doctor sus asign.  |
| GET    | `/patients/:id` | (mismo scope)                 | Detalle                                  |
| PATCH  | `/patients/:id` | admin · receptionist · self*  | *paciente no puede tocar campos clínicos |
| DELETE | `/patients/:id` | admin                         | Soft delete                              |

## Appointments

| Método | Path                          | Roles permitidos              | Descripción                              |
| ------ | ----------------------------- | ----------------------------- | ---------------------------------------- |
| POST   | `/appointments`               | receptionist · patient · admin| Aplica reglas de solapamiento + 1h lead  |
| GET    | `/appointments`               | (todos, scope por rol)        | Filtros: `from`, `to`, `doctorId`, `patientId`, `status` |
| GET    | `/appointments/:id`           | (scope por rol)               | Detalle                                  |
| PATCH  | `/appointments/:id/status`    | (scope por rol)               | Valida transición (matriz en enum)       |
| DELETE | `/appointments/:id`           | doctor asignado · paciente dueño · admin | Cancela (no borra)            |

## Health

| Método | Path             | Auth | Descripción                                    |
| ------ | ---------------- | ---- | ---------------------------------------------- |
| GET    | `/health/live`   | —    | Liveness — solo confirma que la app responde   |
| GET    | `/health/ready`  | —    | Readiness — incluye ping a la BD               |
| GET    | `/health`        | —    | Compat — combina liveness + readiness          |

## Códigos de error

| Status | Significado                                                   |
| ------ | ------------------------------------------------------------- |
| 400    | Validación falló o regla de negocio rechazada                 |
| 401    | Token inválido o ausente                                      |
| 403    | Token válido pero rol/permiso insuficiente                    |
| 404    | Recurso no encontrado                                         |
| 409    | Conflicto (ej. email duplicado, cita solapada)                |

Todos los errores siguen este formato:

```json
{
  "statusCode": 409,
  "timestamp": "2026-05-08T10:00:00.000Z",
  "path": "/api/appointments",
  "method": "POST",
  "message": "Existe una cita solapada para el paciente o el doctor",
  "error": "Conflict"
}
```
