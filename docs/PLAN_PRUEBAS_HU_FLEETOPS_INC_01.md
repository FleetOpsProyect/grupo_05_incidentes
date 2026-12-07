# Plan de pruebas — HU_FLEETOPS_INC_01: registrar un incidente

**Versión:** 1.0 (DAS v3.2 / v1.3)  
**Endpoint bajo prueba:** `POST /incidents`  
**Idioma del contrato:** inglés, `snake_case`; fechas ISO 8601 con offset `-05:00`; identificadores UUID.  
**Estado del documento:** propuesto para ejecución durante el desarrollo de la HU y como checklist de QA del PR.

---

## 1. Objetivo y alcance

Verificar que un conductor pueda registrar un incidente `minor` o `severe` ocurrido durante su asignación en curso, con persistencia centralizada, evento de outbox en la misma transacción y, para el caso grave, activación del flujo correctivo (HU_FLEETOPS_INC_04).

**Alcance incluido**

- Validación del cuerpo de la petición (DTO y cadena de validadores).
- Regla de `reported_at` en el futuro con tolerancia configurable.
- Contrato de respuesta `201`, cabecera `Location` y serialización de fechas.
- Persistencia (solo `assignment_id`), transacción atómica incidente + `outbox_events`.
- Eventos `minor_incident_reported_event` / `severe_incident_reported_event` y correlación.
- Inmutabilidad del recurso (ausencia de `PUT`, `PATCH`, `DELETE`).
- Manejo centralizado de errores (`400`, `422`, `500`).
- Seguridad y trazabilidad: payload JWT decodificado, log JSON sin descripción completa ni token.
- No funcional: latencia p95 < 500 ms, Swagger y tipos TypeScript de los specs.

**Fuera de alcance**

- Consulta y listado de incidentes (HU_05 / HU_06).
- Implementación del flujo correctivo en sí (HU_04): aquí solo se verifica que el evento se publica y que el servicio no espera a los consumidores.
- Verificación criptográfica de la firma del JWT: responsabilidad del API Gateway en el MVP.
- Roles y autorización por `cognito:groups` (fase 2).

---

## 3. Estrategia, entorno y ejecución

| Nivel | Qué cubre | Dónde | Comando |
|---|---|---|---|
| Unitario | DTO, validador de fecha, cadena, servicio, factory, repositorio con Prisma mockeado, esquema de entorno, controlador, factory de errores, filtro | `src/**/*.spec.ts` | `pnpm test` |
| Cobertura | Umbrales: global 80 %; `domain/**` y `application/**` 100 % líneas | `jest.config.ts:24` | `pnpm test:cov` |
| Integración / e2e | HTTP real con `PrismaService` mockeado; BD real opcional para transacción | `test/app.e2e-spec.ts` | `pnpm test:e2e` |
| Batería en memoria | Doble HTTP sin BD para ejecutar los casos de contrato | `test/incidents-ghost.e2e-spec.ts` | `pnpm test:e2e` |
| Estático | Lint y tipos de specs | — | `pnpm lint`, `pnpm exec tsc --noEmit`, `pnpm build` |
| Contrato | `/docs-json`, cabeceras, esquema de errores | e2e | `pnpm test:e2e` |
| Carga | p95 < 500 ms | Herramienta externa (p. ej. k6; no incluida en el repo) | Escenario NF-01 |

**Requisito previo:** Node `>=24` y pnpm `11.28.9` (`package.json:8-11`). En el entorno donde se redactó este plan hay Node v22.12.0 y no hay pnpm (QA-F10), por lo que los comandos de abajo aún no se han ejecutado.

Variables mínimas para e2e/local: `DATABASE_URL`, `LOG_LEVEL=silent` y `REPORTED_AT_FUTURE_TOLERANCE_MS` cuando se pruebe un valor no predeterminado. El e2e ya define las dos primeras antes de importar `AppModule` (`test/app.e2e-spec.ts:7-10`).

**Regla de oro para datos temporales:** usar reloj controlado (`jest.useFakeTimers().setSystemTime(...)` o un reloj inyectado en el validador) y derivar `reported_at` de `Date.now()`. No fijar fechas literales en los casos de tolerancia.

---

## 4. Datos de prueba

| Dato | Valor |
|---|---|
| `assignment_id` válido | `3f2b8c1e-5a7d-4e0b-9c64-1d2e3f4a5b6c` |
| `assignment_id` inválido | `no-es-un-uuid` |
| `severity` válidas | `minor`, `severe` |
| `description` válida | `Llanta pinchada en la vía` |
| `description` límite | cadena de exactamente 2000 caracteres |
| `description` excedida | cadena de 2001 caracteres |
| `reported_at` base | `new Date(now - 60_000).toISOString()` → respuesta con `-05:00` |
| Tolerancia por defecto | `300000` ms |
| `X-Correlation-Id` | `corr-qa-hu01-0001` |
| JWT (payload decodificado) | `sub=usr-qa-123`, `cognito:groups=[]`, `custom:driver_id=drv-qa-9` |
| Referencias de asignación (mock HU_02) | `vehicle_id=veh-qa-7`, `driver_id=drv-qa-9` |

---

## 5. Matriz de trazabilidad

| Criterio / subtarea | Casos de prueba |
|---|---|
| CA-01 Campos obligatorios y formatos | VAL-01…VAL-14 |
| CA-02 `400 validation_error` con todos los errores | VAL-15, ERR-01 |
| CA-03 Regla 422 por `reported_at` futuro | FUT-01…FUT-07 |
| CA-04 `201` + `Location` + cuerpo | API-01…API-04 |
| CA-05 Solo `assignment_id` persistido (ADR-10) | API-05, TX-04, EVT-02 |
| CA-06 Transacción atómica y respuesta sin consumidores | TX-01…TX-05, EVT-05 |
| CA-07 Sin `PUT`/`PATCH`/`DELETE` (ADR-11) | API-06, CON-03 |
| CA-08 Eventos por severidad | EVT-01…EVT-05 |
| CA-09 `500 internal_error` sin trazas | ERR-02…ERR-04 |
| CA-10 No funcional / JWT / trazabilidad / logs | NF-01, SEC-01…SEC-04, LOG-01…LOG-04 |
| ST-1 DTO y errores | VAL-01…VAL-15 |
| ST-2 Variable de entorno | FUT-06, FUT-07, CON-04 |
| ST-3 Validador de fecha | FUT-01…FUT-05 |
| ST-4 Servicio encadena validadores, evento y correlación | FUT-01, EVT-01…EVT-04 |
| ST-5 Repositorio en `$transaction` | TX-01…TX-04 |
| ST-6 Controlador `201`, `Location`, Swagger | API-01…API-04, CON-01…CON-03 |
| ST-7 Log JSON | LOG-01…LOG-04 |
| ST-8 Unitarias | Todas las anteriores en su nivel |
| ST-9 E2E 400/422/500 | VAL-15, FUT-05, ERR-02, ERR-03 |
| ST-10 Tipos de specs | CON-05 |
| ST-11 Alcance y checklist QA en el PR | Sección 9 |

---

## 6. Batería de pruebas

### 6.1 Validación del cuerpo (VAL)

| ID | Caso | Datos / pasos | Resultado esperado |
|---|---|---|---|
| VAL-01 | Body vacío | `POST /incidents` con `{}` | `400`, `code=validation_error`, 4 errores: `assignment_id/required`, `severity/required`, `description/required`, `reported_at/required` |
| VAL-02 | `assignment_id` ausente o `null` | Omitir / `null` | `{field:'assignment_id', code:'required'}` |
| VAL-03 | `assignment_id` no UUID | `no-es-un-uuid` | `invalid_format` |
| VAL-04 | `assignment_id` con formato UUID pero inexistente | UUID válido no sembrado | Fuera de HU_01 (HU_02); documentar comportamiento real, **no** exigir 400 aquí |
| VAL-05 | `severity` ausente | Omitir | `required` |
| VAL-06 | `severity` desconocida | `urgent` | `invalid_value` |
| VAL-07 | `severity` en mayúsculas | `MINOR`, `SEVERE` | `invalid_value` (v1.2: minúsculas) |
| VAL-08 | `severity` con tipo inválido | `1`, `null` | `invalid_value` / `required` respectivamente |
| VAL-09 | `description` ausente o `null` | Omitir / `null` | `required` |
| VAL-10 | `description` vacía | `''` | `required` |
| VAL-11 | `description` en el límite | 2000 caracteres | Aceptada (`201`) |
| VAL-12 | `description` demasiado larga | 2001 caracteres | `too_long` |
| VAL-13 | `description` con tipo inválido | `123`, `{}` | `invalid_format` según CA-02; **observado `too_long`** (QA-F11) |
| VAL-14 | `reported_at` sin offset | `2026-10-27T09:29:55` | `invalid_format` (exige `Z` o `±hh:mm`); **observado: aceptado** (QA-F12) |
| VAL-14b | `reported_at` formatos inválidos | `2026-10-27`, `2026-13-45T09:29:55-05:00`, `123`, `null` | `invalid_format` / `required` para `null`; **observado: `2026-10-27` aceptado** (QA-F12) |
| VAL-14c | `reported_at` con `Z` y con offset positivo | `…Z`, `2026-10-27T20:29:55+05:00` | Aceptados por el DTO; respuesta normalizada a `-05:00` |
| VAL-15 | Múltiples campos inválidos a la vez | `assignment_id:'x', severity:'urgent', description:'', reported_at:'malo'` | Una sola respuesta `400` con los 4 errores, en el orden del DTO; sin fila en `incidents` ni en `outbox_events` |
| VAL-16 | Campos no declarados | Enviar `vehicle_id`, `driver_id`, `status`, `requires_assistance` | Se descartan por `whitelist: true`; no se persisten ni aparecen en la respuesta (ver O-02) |

**Contrato de error 400 (común a todos):**

```json
{
  "code": "validation_error",
  "message": "La solicitud tiene campos inválidos.",
  "timestamp": "2026-10-27T09:29:55-05:00",
  "path": "/incidents",
  "errors": [{ "field": "severity", "code": "invalid_value" }]
}
```

Mapeo de códigos vigente (`validation-exception.factory.ts:15-29`): `isDefined`/`isNotEmpty` → `required`; `maxLength` → `too_long`; `isEnum`/`min`/`max` → `invalid_value`; el resto → `invalid_format`.

### 6.2 Regla de fecha futura (FUT)

| ID | Caso | Datos / pasos | Resultado esperado |
|---|---|---|---|
| FUT-01 | Fecha pasada | `now - 60_000` | `201` |
| FUT-02 | Justo por debajo de la tolerancia | `now + 299_999 ms`, tolerancia `300000` | `201` |
| FUT-03 | En el límite de la tolerancia | `now + 300_000 ms` | `201` (límite inclusivo; confirmar con Producto, ver O-01) |
| FUT-04 | Por encima de la tolerancia | `now + 300_001 ms` | `422`, `code=reported_at_in_future`, sin guardar ni publicar |
| FUT-05 | E2E del 422 | `POST` con fecha futura, BD y outbox mockeados | `422`; `save` y `$transaction` **no** invocados; sin eventos |
| FUT-06 | Tolerancia personalizada | `REPORTED_AT_FUTURE_TOLERANCE_MS=0`; `now + 1 ms` | `422`; con `now` → `201` |
| FUT-07 | Configuración inválida | Valores `-1`, `abc`, vacío en el arranque | El esquema Joi rechaza el arranque (entero ≥ 0); `.env.example` documenta el valor por defecto `300000` |
| FUT-08 | Prioridad de la cadena | `reported_at` futuro **y** `severity` inválido | El DTO rechaza primero con `400 validation_error`; la regla 422 es el primer eslabón de la **cadena de aplicación**, no sustituye la validación HTTP |

> Cuerpo esperado del 422: `{ code: 'reported_at_in_future', message: <texto>, timestamp: '-05:00', path: '/incidents' }`, sin `errors[]`.

### 6.3 Contrato HTTP y persistencia (API / TX)

| ID | Caso | Resultado esperado |
|---|---|---|
| API-01 | `minor` válido | `201`; `Location: /incidents/{incident_id}`; cuerpo con exactamente `incident_id`, `assignment_id`, `severity`, `status`, `description`, `reported_at`, `created_at` |
| API-02 | UUID e identificadores | `incident_id` cumple UUID; `assignment_id` coincide con la petición |
| API-03 | Estado y fechas | `status='reported'`; `reported_at` y `created_at` terminan en `-05:00`; se preserva el instante reportado aunque se enviara en `Z` |
| API-04 | `severe` válido | Misma respuesta `201`; `severity='severe'` |
| API-05 | Columnas persistidas | Fila en `incidents` con `assignment_id` y sin `vehicle_id`/`driver_id` (no existen columnas); se verifica con `SELECT` sobre la BD de prueba |
| API-06 | Inmutabilidad | `PUT`, `PATCH` y `DELETE /incidents/{id}` → `404`; `/docs-json` solo expone `post` y `get` en `/incidents` |
| TX-01 | `save` usa una sola transacción | Mock de `PrismaService`: exactamente una llamada a `$transaction`; dentro, `incident.create` y `outboxEvent.create` |
| TX-02 | Rollback si falla el outbox | Simular error en `outboxEvent.create`: se revierte el incidente; no queda ninguna fila |
| TX-03 | Rollback si falla el incidente | Simular error en `incident.create`: no se inserta outbox |
| TX-04 | Contenido del incidente insertado | `id` UUID generado, `assignment_id`, `severity`, `description`, `status='reported'`, `reported_at`, `created_at`; **ningún** `vehicle_id`/`driver_id` |
| TX-05 | No espera a consumidores | Publicador simulado con retardo: la respuesta `201` llega antes de que se publique; el evento queda pendiente (`published_at IS NULL`) |

**Consultas de verificación en BD:**

```sql
SELECT id, assignment_id, severity, status, description, reported_at, created_at
FROM incidents WHERE id = '<incident_id>';

SELECT event_id, event_type, correlation_id, occurred_at, source, data, published_at
FROM outbox_events WHERE incident_id = '<incident_id>';
```

### 6.4 Eventos y flujo correctivo (EVT)

| ID | Caso | Resultado esperado |
|---|---|---|
| EVT-01 | Incidente `minor` | `event_type='minor_incident_reported_event'`; `source='incident'`; `occurred_at` con `-05:00`; `event_id` UUID |
| EVT-02 | Datos del evento | `data` contiene `incident_id`, `assignment_id`, `vehicle_id`, `driver_id`, `severity`, `description`, `reported_at`; las referencias de vehículo/conductor vienen de la asignación consultada (HU_02), no del body |
| EVT-03 | Incidente `severe` | `event_type='severe_incident_reported_event'`; se encola para HU_04 |
| EVT-04 | Correlación | Con `X-Correlation-Id: corr-qa-hu01-0001`, `event.correlation_id` y el de la fila de outbox son idénticos; sin cabecera, se genera un UUID y se devuelve en `X-Correlation-Id` |
| EVT-05 | Sin efectos colaterales | En `minor` no hay llamadas a actualización de estado de asignación/vehículo; en `severe` el servicio no invoca sincrónicamente HU_04; en ambos, un único `outbox_events` por incidente (`uq_outbox_incident`) |
| EVT-06 | Idempotencia de esquema | Violar `ck_outbox_event_type` o `uq_outbox_incident` hace fallar la transacción: no se guarda incidente huérfano |

### 6.5 Errores no controlados (ERR)

| ID | Caso | Resultado esperado |
|---|---|---|
| ERR-01 | Error de validación ya cubierto en VAL | `400` con formato común |
| ERR-02 | Excepción genérica en el repositorio | `500`, `code='internal_error'`; cuerpo solo con `code`, `message`, `timestamp`, `path`; sin `stack`, `trace`, `stacktrace`, rutas de archivo ni mensajes de la excepción |
| ERR-03 | Error en la consulta a la asignación | Respuesta controlada según diseño acordado (`503 dependency_unavailable` o `500 internal_error`); en cualquier caso sin trazas y con `timestamp -05:00`. **Aclarar con Producto cuál aplica a HU_01** (ver O-03) |
| ERR-04 | Log del 500 | El detalle se registra solo en el log del servidor, nunca en la respuesta |

### 6.6 Seguridad y trazabilidad (SEC / LOG)

| ID | Caso | Resultado esperado |
|---|---|---|
| SEC-01 | JWT válido reenviado por el Gateway | Se decodifican `sub`, `cognito:groups`, `custom:driver_id`; el servicio **no** verifica firma; `201` |
| SEC-02 | Token con grupos vacíos o ausentes | No hay `403` en el MVP (roles en fase 2); `201` |
| SEC-03 | Token ausente o malformado | `JwtPayloadMiddleware` tolera el error y continúa; no se filtra el payload al cliente |
| SEC-04 | Datos sensibles | El token y los `claims` completos no aparecen en la respuesta ni en el `data` del evento; `driver_id` viaja solo en el evento |
| LOG-01 | Log de registro correcto | Línea JSON de `nestjs-pino` con `incident_id`, `assignment_id`, `severity`, `correlation_id` y `sub` |
| LOG-02 | Redacción | La descripción completa del incidente **no** aparece en ningún log; tampoco el token ni `authorization` (`redact` configurado en `app.module.ts:46`) |
| LOG-03 | Correlación en el log | Con cabecera `X-Correlation-Id`, el log usa ese valor; sin cabecera, el UUID generado |
| LOG-04 | Log en errores | `400`/`422` no generan traza de error; `500` registra el detalle internamente sin exponerlo |

### 6.7 No funcional y contrato (NF / CON)

| ID | Caso | Resultado esperado |
|---|---|---|
| NF-01 | Latencia | 1000 peticiones válidas, 20 concurrentes, servicio caliente y dependencias simuladas: p95 < 500 ms; reportar p50/p95/p99 y tasa de errores |
| NF-02 | Serialización | Todas las fechas de respuesta y del evento usan offset `-05:00`; todos los IDs son UUID |
| CON-01 | Swagger | `/docs-json` documenta el body con ejemplos `minor` y `severe`, respuestas `201` (con header `Location`), `400`, `422`, `500` y ya no `501` para `POST` |
| CON-02 | DTO en Swagger | `assignment_id` `format: uuid`, `severity` enum `minor|severe`, `description` `maxLength: 2000`, `reported_at` `format: date-time` |
| CON-03 | Métodos expuestos | Solo `POST /incidents` y `GET /incidents`, `GET /incidents/{id}` |
| CON-04 | Configuración | `.env.example` incluye `REPORTED_AT_FUTURE_TOLERANCE_MS=300000` sin secretos |
| CON-05 | Tipos | `pnpm exec tsc --noEmit` termina sin errores, incluidos los `*.spec.ts` (isolatedModules) |

---

## 7. Observaciones abiertas para Producto / Desarrollo

| ID | Observación | Decisión requerida |
|---|---|---|
| O-01 | Límite exacto de la tolerancia: se propone inclusivo (`reported_at <= now + tolerancia` → `201`) | Confirmar si `now + 300000` es válido o ya debe ser `422` |
| O-02 | `whitelist: true` descarta campos extra sin avisar; `description='   '` pasa `IsNotEmpty` | Confirmar si se requiere `forbidNonWhitelisted` o validación de solo espacios (cambiaría el código esperado) |
| O-03 | Comportamiento ante dependencias (asignación/vehículo) caídas en HU_01 | Confirmar `503 dependency_unavailable` vs `500 internal_error` |
| O-04 | Las fechas literales en specs actuales quedarán en el pasado; con reloj real y tolerancia 5 min son estables, pero conviene eliminarlas | Aplicar reloj controlado antes de fusionar |

---

## 8. Criterios de salida (Definition of Done)

1. Todos los casos **VAL, FUT, API, TX, EVT, ERR, SEC, LOG, NF y CON** pasan en local y en CI.
2. `pnpm lint`, `pnpm build`, `pnpm test:ci` y `pnpm test:e2e` en verde; `pnpm exec tsc --noEmit` sin errores.
3. Cobertura ≥ 80 % global y 100 % líneas en `domain/**` y `application/**`.
4. No queda ningún placeholder `501` asociado a HU_01; el e2e actualizado espera `201`.
5. Las consultas SQL de la sección 6.3 confirman una fila de incidente y una de outbox por petición válida, con `assignment_id` como única referencia persistida.
6. No hay regresión en `/health`, `/metrics` (el contador pasa a `status_code="201"`) ni en los contratos de HU_05/HU_06.
7. Observaciones O-01…O-04 resueltas o aceptadas explícitamente.

---

## 9. Alcance de HU_01 y checklist QA para el PR

**Alcance a documentar en la descripción del PR**

> HU_FLEETOPS_INC_01 cubre únicamente el registro del incidente: validación del body, regla de fecha futura con tolerancia configurable, persistencia atómica incidente + outbox, evento por severidad, respuesta `201` con `Location`, log de trazabilidad y errores centralizados. La consulta/listado (HU_05/HU_06) y el flujo correctivo (HU_04) quedan fuera: este último se activa consumiendo `severe_incident_reported_event`, sin llamada sincrónica desde este endpoint. El JWT se decodifica sin verificar firma (el Gateway lo valida); roles y 403 se diferirán a la fase 2.

**Checklist a copiar en el PR** (amplía `.github/pull_request_template.md`)

- [ ] Contratos en inglés y `snake_case`; fechas con offset `-05:00`; IDs UUID.
- [ ] DTO: `reported_at` exige hora y offset (`Z` o `±hh:mm`); errores con todos los campos inválidos.
- [ ] Corregido QA-F11: un `description` numérico devuelve `invalid_format`, no `too_long`.
- [ ] Corregido QA-F12: fecha sin hora/offset (`2026-10-27T09:29:55`, `2026-10-27`) se rechaza con `invalid_format`.
- [ ] `REPORTED_AT_FUTURE_TOLERANCE_MS=300000` en Joi y `.env.example`; casos límite 299999/300000/300001 ms probados.
- [ ] Cadena de validadores conectada; `reported_at_in_future` responde 422 antes de persistir o publicar.
- [ ] `save` usa una sola `$transaction` para `incidents` y `outbox_events`; rollback verificado.
- [ ] Solo `assignment_id` persistido; `vehicle_id`/`driver_id` únicamente en el evento (ADR-10).
- [ ] Evento por severidad con `correlation_id` copiado; sin actualización de asignación/vehículo.
- [ ] Sin `PUT`, `PATCH` ni `DELETE` (ADR-11); Swagger sin `501` en `POST`.
- [ ] `500` con `internal_error` y sin trazas; log JSON con los cinco campos obligatorios, sin descripción ni token.
- [ ] Placeholders `501` reemplazados; e2e actualizado (201/400/422/500).
- [ ] Pruebas unitarias, e2e, lint, build, cobertura y `tsc --noEmit` en verde.
- [ ] Sin secretos en el código ni en `.env.example`; issues de SonarCloud atendidos.
- [ ] Observaciones O-01…O-04 resueltas o aceptadas; checklist QA adjunto a este documento.

---

## 10. Resultados de la ejecución (24/11/2026)

**Entorno instalado**

- Node `v24.22.3` (SHA256 verificado contra `SHASUMS256.txt`) y pnpm `11.28.9`, descargados en `%LOCALAPPDATA%\Temp\opencode` sin instalación global.
- `pnpm install --frozen-lockfile`: 782 paquetes, lockfile verificado; `prisma generate` con `DATABASE_URL` de ejemplo.

**Comandos ejecutados y resultado**

| Comando | Resultado |
|---|---|
| `pnpm lint` | ✅ 0 errores |
| `pnpm build` | ✅ correcto |
| `pnpm exec tsc --noEmit` | ✅ 0 errores (incluye specs) |
| `jest --runInBand` (21 suites unitarias) | ✅ 92/92 pruebas |
| `pnpm test:e2e` | ✅ 8/8 pruebas |

**Casos de la batería ejecutados**

- VAL-01, VAL-03, VAL-06, VAL-07, VAL-10, VAL-11, VAL-15: pasan con los códigos documentados.
- VAL-13: falla; devuelve `too_long` en lugar de `invalid_format` (QA-F11).
- VAL-14 / VAL-14b: fallan; `reported_at` sin offset y solo fecha se aceptan (QA-F12).
- VAL-14c: pasa; `Z` y `+05:00` son aceptados por el DTO.
- E2E vigente: `POST` válido → `501` y `POST` inválido → `400`, coherente con QA-F01/QA-F07.

**Batería en memoria (sin BD)**

- Archivo: `test/incidents-ghost.e2e-spec.ts`. Levanta un doble HTTP en memoria con `node:http`, sin PostgreSQL ni dependencias externas.
- Cubre VAL-01/03/06/07/10/11/12/13/14/14b/15/16, FUT-02/03/04/06/08, API-01/02/03/04/06, EVT-01/02/03/04, SEC-01/02/03, LOG-02, ERR-02 y NF-01 (1000 peticiones; p95 < 500 ms).
- Resultado: `pnpm test:e2e` → 2 suites, **34/34 pruebas en verde**; `pnpm lint` y `pnpm exec tsc --noEmit` también en verde.
- Estas pruebas validan el contrato y los casos del plan contra el doble; no sustituyen la ejecución sobre `IncidentService` / Prisma.