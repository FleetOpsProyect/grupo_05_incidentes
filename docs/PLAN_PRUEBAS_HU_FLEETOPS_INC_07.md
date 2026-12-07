# Plan de pruebas — HU_FLEETOPS_INC_07: errores controlados cuando una dependencia no responde

**Versión:** 1.0 (DAS v3.2 / v1.3)
**Endpoints bajo prueba:** `POST /incidents` (flujo que consulta dependencias), `GET /incidents`, `GET /incidents/{id}`, `GET /health` y `GET /metrics`
**Historia:** Yo como administrador de flota, requiero que el servicio responda de forma controlada cuando Asignaciones o Vehículos no respondan, para evitar bloqueos, errores 500 y registros inconsistentes.
**ID backlog:** HU_FLEETOPS_INC_07 · **MoSCoW:** Must
**Estado del documento:** propuesto para ejecución durante el desarrollo de la HU y como checklist de QA del PR.

---

## 1. Objetivo y alcance

Verificar que las llamadas síncronas a Asignaciones (G2) y Vehículos (G7) tengan **timeout**, **circuit breaker** y **bulkhead**; que cualquier fallo de dependencia se traduzca en `503 dependency_unavailable`; que un `503` no deje incidentes ni eventos persistidos; y que los endpoints de lectura y `/health` sigan funcionando si esas dependencias caen.

**Alcance incluido**

- Timeout HTTP configurable (`HTTP_TIMEOUT_MS`, 3000 ms) en los clientes de Asignaciones y Vehículos.
- Timeout del circuit breaker mayor que el HTTP para que axios corte primero.
- Circuit breaker de `opossum` por dependencia: apertura, medio abierto, cierre y umbral/reset configurables.
- `503 dependency_unavailable` ante timeout, error de red, `4xx`/`5xx` inesperado, respuesta inválida o circuito abierto.
- `404` de la dependencia como respuesta válida de negocio (no abre el circuito; se traduce a `null`).
- Bulkhead: un `HttpService` y un agente HTTP con `maxSockets` propio por dependencia; pool PostgreSQL y cliente SNS independientes.
- Sin efectos secundarios: el `503` ocurre durante la validación, antes de guardar el incidente y de publicar el evento.
- Trazabilidad: `dependency` y `correlation_id` en cada fallo; sin descripción del incidente ni token.
- Métrica `circuit_breaker_state{dependency}` con valores `0/1/2`.
- Endpoints de lectura y `/health` sin dependencia de Asignaciones/Vehículos.
- Validación de entorno, documentación, pruebas unitarias y e2e.

**Fuera de alcance**

- Reglas de negocio de Asignaciones (HU_FLEETOPS_INC_02) y de existencia de vehículo (HU_FLEETOPS_INC_03). `VehicleExistsValidator` sigue siendo un stub; por eso el `503` de Vehículos se prueba a nivel de cliente y aún no de punta a punta por HTTP.
- Cambios en el contrato funcional de `POST /incidents` (HU_FLEETOPS_INC_01).
- Reintentos, rate limiting y trazas distribuidas (OpenTelemetry); el reintento de eventos es responsabilidad del outbox.
- Compartir el estado del circuito entre réplicas (ver O-05).
- Autenticación/autorización y roles; el JWT se decodifica sin verificar firma.

---

## 2. Contrato bajo prueba

### 2.1 Dependencias y llamadas

| Dependencia | Llamada | Cabecera | Respuesta esperada |
|---|---|---|---|
| Asignaciones (G2) | `GET {ASSIGNMENTS_BASE_URL}/assignment/{id}` | `X-Correlation-Id` si hay contexto | `200` con `status`, `vehicle_id`, `driver_id`; `404` si no existe |
| Vehículos (G7) | `GET {VEHICLES_BASE_URL}{VEHICLES_ROUTE}/{id}` | `X-Correlation-Id` si hay contexto | `200` con `id` (y `status` opcional); `404` si no existe |

Solo se permite `GET`: Incidentes nunca hace `POST`, `PUT`, `PATCH` ni `DELETE` sobre Asignaciones ni Vehículos.

### 2.2 Resultado ante fallos

| Situación | Resultado en Incidentes |
|---|---|
| Dependencia responde en menos de `HTTP_TIMEOUT_MS` con datos válidos | Flujo normal (`201` al registrar) |
| Dependencia responde `404` | `null`; el validador de negocio decide (`assignment_not_found` / `vehicle_not_found`) |
| Timeout, error de red, `401`/`403`/`5xx`, cuerpo inválido | `503 dependency_unavailable` |
| Circuito abierto | `503 dependency_unavailable` **sin** invocar la dependencia |
| Dependencia no disponible durante `POST /incidents` | `503`; no se guarda incidente ni se publica evento |

Cuerpo esperado del `503`:

```json
{
  "code": "dependency_unavailable",
  "message": "El servicio de Asignaciones no está disponible.",
  "timestamp": "2026-12-07T10:30:00-05:00",
  "path": "/incidents"
}
```

> El mensaje cambia según la dependencia (`Asignaciones` / `Vehículos`). El código va en minúsculas (`src/shared/errors/error-catalog.ts:10`) y el filtro global respeta el `code` recibido (`src/shared/filters/global-exception.filter.ts:82-88`).

### 2.3 Configuración de resiliencia

| Variable | Regla Joi | Por defecto | Efecto |
|---|---|---|---|
| `HTTP_TIMEOUT_MS` | entero ≥ 100 | `3000` | Timeout del agente axios y base del timeout de opossum (`+1000 ms`) |
| `HTTP_AGENT_MAX_SOCKETS` | entero ≥ 1 | `10` | `maxSockets` de cada agente HTTP (bulkhead) |
| `CIRCUIT_BREAKER_ERROR_THRESHOLD` | entero 1–100 | `50` | Porcentaje de errores que abre el circuito |
| `CIRCUIT_BREAKER_RESET_TIMEOUT_MS` | entero ≥ 1000 | `30000` | Tiempo antes de la llamada de prueba (medio abierto) |
| `DB_POOL_MAX` | entero ≥ 1 | `10` | Conexiones máximas del pool PostgreSQL |

Valores por defecto en `src/shared/config/env.validation.ts:25-42` y plantilla en `.env.example:9-15`.

### 2.4 Semántica del circuit breaker

- `errorThresholdPercentage = CIRCUIT_BREAKER_ERROR_THRESHOLD` (50 %).
- `resetTimeout = CIRCUIT_BREAKER_RESET_TIMEOUT_MS` (30 s).
- `timeout = HTTP_TIMEOUT_MS + CIRCUIT_BREAKER_TIMEOUT_GRACE_MS` (3000 + 1000 = 4000 ms), de modo que axios corta primero (`dependency-circuit-breaker.ts:11,44-47`).
- Estados: `closed` → `open` → `half_open` → `closed`; se reportan a la métrica como `0/1/2`.
- Un `404` resuelve `null`: no cuenta como fallo y no abre el circuito.
- Una respuesta `200` inválida o cualquier otro error cuenta como fallo y puede abrir el circuito.

---

## 3. Estrategia, entorno y ejecución

| Nivel | Qué cubre | Dónde | Comando |
|---|---|---|---|
| Unitario | Breaker, clientes HTTP, proveedores/bulkhead, esquema de entorno | `src/**/*.spec.ts` | `pnpm test` |
| Cobertura | Global 80 %; `domain/**` y `application/**` 100 % líneas | `jest.config.ts:24-28` | `pnpm test:cov` |
| Integración / e2e | `POST` con Asignaciones caída (503 sin transacción), `GET`, `/health`, `/metrics` | `test/app.e2e-spec.ts` | `pnpm test:e2e` |
| Batería en memoria | Contrato y casos de HU_01/HU_03 con doble HTTP | `test/incidents-ghost.e2e-spec.ts` | `pnpm test:e2e` |
| Estático | Lint y tipos de specs | — | `pnpm lint`, `pnpm exec tsc --noEmit`, `pnpm build` |
| Caos manual | Caída real de G2/G7, latencia y saturación de sockets | Entorno Docker/LocalStack o mocks de red | Escenario NF-02 |

**Requisito previo:** Node `>=24` y pnpm `11.28.9` (`package.json:8-11`). En el equipo de desarrollo el Node instalado es v22.12.0 y no hay pnpm en PATH; la ejecución de resultados (sección 9) se hizo con Node v24.23.0 descargado en `%LOCALAPPDATA%\Temp\opencode`, sin instalación global.

Variables mínimas para ejecutar la app en local: `DATABASE_URL`, `LOG_LEVEL=silent`, `ASSIGNMENTS_BASE_URL`, `VEHICLES_BASE_URL` y `VEHICLES_ROUTE`. El e2e solo fija `DATABASE_URL` y `LOG_LEVEL` antes de importar `AppModule` (`test/app.e2e-spec.ts:7-10`); no necesita las URLs porque mockea los gateways y el resto de variables de resiliencia tiene valores por defecto.

**Regla de oro:** no fijar tiempos reales largos en las pruebas. Para el breaker usar un `resetTimeout` corto (p. ej. 20–1000 ms) y esperas controladas; para el resto, mocks de `HttpService` y de `ConfigService`.

---

## 4. Datos de prueba

| Dato | Valor |
|---|---|
| `assignment_id` válido | `3f2b8c1e-5a7d-4e0b-9c64-1d2e3f4a5b6c` |
| `vehicle_id` de la asignación | `33333333-3333-4333-8333-333333333333` |
| `driver_id` de la asignación | `44444444-4444-4444-8444-444444444444` |
| `ASSIGNMENTS_BASE_URL` | `http://assignments:3001` |
| `VEHICLES_BASE_URL` | `http://vehicles:3002` |
| `VEHICLES_ROUTE` | `/vehicles` y `/vehiculos` (configurable) |
| `X-Correlation-Id` | `corr-qa-hu07-0001` |
| `HTTP_TIMEOUT_MS` | `3000` (y un valor menor en pruebas de timeout) |
| `HTTP_AGENT_MAX_SOCKETS` | `10` (y `1` para probar saturación) |
| `CIRCUIT_BREAKER_ERROR_THRESHOLD` | `50` (y `1` para forzar apertura rápida) |
| `CIRCUIT_BREAKER_RESET_TIMEOUT_MS` | `30000` (y `20`–`1000` en pruebas de recuperación) |
| `DB_POOL_MAX` | `10` |
| Respuesta válida de Asignaciones | `{ "status": "in_progress", "vehicle_id": "<uuid>", "driver_id": "<uuid>" }` |
| Respuesta válida de Vehículos | `{ "id": "<uuid>", "status": "available" }` |
| Respuestas inválidas | `{}`, `undefined`, sin `status`/`vehicle_id`/`driver_id`, sin `id` |

---

## 5. Matriz de trazabilidad

| Criterio de aceptación | Casos de prueba |
|---|---|
| CA-01 Timeout de 3 s en Asignaciones y Vehículos; axios corta antes que opossum | CLI-09, CLI-10, CB-06, CFG-01 |
| CA-02 `503 dependency_unavailable` ante timeout, red, `4xx`/`5xx` o cuerpo inválido | CLI-07…CLI-11, E2E-01, INT-01 |
| CA-03 Circuit breaker por dependencia con umbral 50 % y reset 30 s | CB-01…CB-08, CFG-01, CFG-03 |
| CA-04 Circuito abierto responde `503` sin invocar la dependencia | CB-04, CLI-12, E2E-02 |
| CA-05 Bulkhead: `HttpService` y agente con `maxSockets` independientes por dependencia | BLK-01…BLK-04, ISO-01 |
| CA-06 Pool PostgreSQL y cliente SNS independientes de los agentes HTTP | ISO-02, ISO-03 |
| CA-07 Un `503` no guarda incidente ni publica evento | INT-01, INT-02, E2E-01 |
| CA-08 Logs con `dependency` y `correlation_id`, sin datos sensibles | LOG-01…LOG-04, CB-07 |
| CA-09 `GET /incidents`, `GET /incidents/{id}` y `/health` no dependen de G2/G7 | INT-05, E2E-05, E2E-06 |
| CA-10 `404` de la dependencia no abre el circuito y se mapea a `null` | CLI-04, CLI-13, CB-08 |
| v1.3 Variables y valores por defecto (timeout, umbral, reset, sockets, pool) | CFG-01…CFG-05 |
| v1.3 Métrica `circuit_breaker_state` con `0/1/2` | MET-01…MET-03, CB-03 |

---

## 6. Batería de pruebas

### 6.1 Circuit breaker (CB)

Componente bajo prueba: `createDependencyCircuitBreaker` (`src/incidents/infrastructure/resilience/dependency-circuit-breaker.ts`). Spec: `dependency-circuit-breaker.spec.ts`.

| ID | Caso | Datos / pasos | Resultado esperado |
|---|---|---|---|
| CB-01 | Acción exitosa | Acción resuelve `'ok'` | `fire()` resuelve `'ok'`; no se abre |
| CB-02 | Apertura por umbral | Acción rechaza; `errorThresholdPercentage=50` | Tras el primer fallo (con el `volumeThreshold` por defecto de opossum) el circuito abre y actualiza la métrica a `open` |
| CB-03 | Sin invocaciones con circuito abierto | Segunda llamada tras CB-02 | La acción se ejecuta una sola vez; la segunda rechaza sin invocar |
| CB-04 | Recuperación | `resetTimeout` corto; primera llamada falla, la siguiente resuelve | Pasa por `half_open`, luego `closed`; métrica `1` y después `0` |
| CB-05 | Resultado de la acción | Acción resuelve un valor | Se devuelve tal cual (no se transforma) |
| CB-06 | Timeout de opossum | `HTTP_TIMEOUT_MS=3000` | Se configura `4000` (`+1000 ms`), mayor que el de axios |
| CB-07 | Log de fallo | Acción rechaza con `ECONNREFUSED` y correlación `corr-1` | `warn` con `event=dependency_call_failed`, `dependency`, `correlation_id`; el error solo incluye nombre y mensaje |
| CB-08 | `404` como éxito | Cliente que devuelve `null` para `404` | No se emite `failure`; no se abre el circuito |

### 6.2 Clientes HTTP (CLI)

Componentes: `AssignmentsHttpClient` y `VehiclesHttpClient`. Specs: `assignments-http.client.spec.ts`, `vehicles-http.client.spec.ts`.

| ID | Caso | Datos / pasos | Resultado esperado |
|---|---|---|---|
| CLI-01 | URL y cabecera de Asignaciones | Id, correlación `corr-1` | `GET {ASSIGNMENTS_BASE_URL}/assignment/{id}` con `X-Correlation-Id: corr-1` |
| CLI-02 | Asignaciones sin contexto | `getCorrelationId()` = `undefined` | `GET` con `headers: {}` |
| CLI-03 | Mapeo de Asignaciones | Respuesta con campos extra | Devuelve `{ id, status, vehicleId, driverId }`; ignora extras |
| CLI-04 | `404` de Asignaciones | Axios `response.status=404` | Devuelve `null` |
| CLI-05 | URL y cabecera de Vehículos | `VEHICLES_ROUTE=/vehicles` | `GET {VEHICLES_BASE_URL}/vehicles/{id}` con correlación |
| CLI-06 | Ruta configurable | `VEHICLES_ROUTE=/vehiculos` | Construye `/vehiculos/{id}` sin fijar la ruta |
| CLI-07 | Normalización de barras | Base con `/` final | URL final sin `//` |
| CLI-08 | Mapeo de Vehículos | `{ id, status:'blocked' }` | Devuelve el `VehicleSummary`; no evalúa el estado |
| CLI-09 | Timeout de Asignaciones | `ECONNABORTED` | `503 dependency_unavailable` |
| CLI-10 | Timeout de Vehículos | `ECONNABORTED` | `503 dependency_unavailable` |
| CLI-11 | Error de red / `4xx` / `5xx` | `ECONNREFUSED`, `401`, `500` en ambos clientes | `503 dependency_unavailable`; nunca `500` |
| CLI-12 | Circuito abierto | Primer fallo abre el circuito; segunda llamada | `503` con `get` no invocado; métrica `open` |
| CLI-13 | Respuesta `200` inválida | Falta `id` (Vehículos) o `status`/`vehicle_id`/`driver_id` (Asignaciones) | `503 dependency_unavailable` |
| CLI-14 | Solo lectura | Espías en `post`, `put`, `patch`, `delete` | No se invocan; solo `get` |

### 6.3 Bulkhead y proveedores (BLK)

Componente: `http-clients.providers.ts`. Spec: `http-clients.providers.spec.ts`.

| ID | Caso | Resultado esperado |
|---|---|---|
| BLK-01 | Un `HttpService` por dependencia | `ASSIGNMENTS_HTTP` y `VEHICLES_HTTP` producen instancias distintas |
| BLK-02 | Agentes independientes | `axiosRef.defaults.httpAgent` de Asignaciones ≠ de Vehículos |
| BLK-03 | `maxSockets` | Ambos agentes usan `HTTP_AGENT_MAX_SOCKETS` (10 por defecto) |
| BLK-04 | Timeout del agente | `axiosRef.defaults.timeout = HTTP_TIMEOUT_MS` (3000) |
| BLK-05 | Registro en el módulo | `IncidentsModule` registra ambos proveedores y ya no importa `HttpModule` |

> Node `http.Agent` **encola** las peticiones que exceden `maxSockets`; no las rechaza. El aislamiento garantiza que una dependencia saturada no consuma los sockets de la otra. Ver O-02.

### 6.4 Aislamiento de recursos (ISO)

| ID | Caso | Resultado esperado |
|---|---|---|
| ISO-01 | Aislamiento entre dependencias | Asignaciones y Vehículos no comparten `HttpService`, agente ni pool de sockets |
| ISO-02 | Pool PostgreSQL | `PrismaPg.max = DB_POOL_MAX` (10 por defecto) y no usa el agente HTTP |
| ISO-03 | Cliente SNS | `SNSClient` propio, `maxAttempts: 1`, aborto a 3 s; no comparte recursos con HTTP/PostgreSQL |
| ISO-04 | Sin fuga de estado | Un cliente nuevo por prueba en los specs evita que el breaker de un caso afecte a otro |

### 6.5 Configuración (CFG)

Spec: `env.validation.spec.ts`.

| ID | Caso | Resultado esperado |
|---|---|---|
| CFG-01 | Valores por defecto | `HTTP_TIMEOUT_MS=3000`, `HTTP_AGENT_MAX_SOCKETS=10`, umbral `50`, reset `30000`, `DB_POOL_MAX=10` |
| CFG-02 | Valores personalizados | Se aceptan `15` sockets, umbral `60`, reset `30000`, pool `20` |
| CFG-03 | Valores inválidos | `HTTP_AGENT_MAX_SOCKETS=0`, umbral `101`, reset `999` y `DB_POOL_MAX=0` rechazan el arranque |
| CFG-04 | Tipo no numérico | `abc`, `1.5` en variables enteras rechazan el arranque |
| CFG-05 | `.env.example` | Documenta las cinco variables con sus valores iniciales y comentarios, sin secretos |

### 6.6 Integración y ausencia de efectos secundarios (INT)

| ID | Caso | Resultado esperado |
|---|---|---|
| INT-01 | Asignaciones caída en `POST /incidents` | `503 dependency_unavailable`; `prisma.$transaction` **no** se llama; sin filas en `incidents` ni `outbox_events` |
| INT-02 | Sin evento si falla la dependencia | El publicador/outbox no recibe nada (la cadena se corta antes del guardado) |
| INT-03 | Vehículos caído (cuando HU_03 conecte el validador) | `503 dependency_unavailable`; sin guardado ni evento |
| INT-04 | Cadena de validación | Fecha → asignación → vehículo; un `503` de asignación/vehículo corta la cadena |
| INT-05 | Endpoints de lectura | `GET /incidents` y `GET /incidents/{id}` solo usan el repositorio; no invocan G2/G7 |
| INT-06 | `/health` | Solo consulta PostgreSQL; no depende de G2/G7 |
| INT-07 | `404` de negocio | Sigue produciendo `assignment_not_found` / `vehicle_not_found`, no `dependency_unavailable` |

### 6.7 Contrato HTTP y e2e (E2E)

| ID | Caso | Pasos | Resultado esperado |
|---|---|---|---|
| E2E-01 | Asignaciones no responde | Gateway rechaza con `503` | `503`; `code=dependency_unavailable`; `path=/incidents`; `timestamp` con `-05:00`; sin `$transaction` |
| E2E-02 | Circuito abierto | Dos intentos con la dependencia caída | Segunda respuesta `503` sin llamada a la dependencia |
| E2E-03 | Respuesta del 503 | Inspeccionar cuerpo y cabeceras | Sin `stack`, `trace` ni rutas de archivo; `Content-Type: application/json` |
| E2E-04 | Validación previa | Body inválido | `400 validation_error`; el gateway no se llama |
| E2E-05 | Lectura con dependencias caídas | Con G2/G7 simulados caídos, `GET /incidents` y `GET /incidents/{id}` | Siguen respondiendo `200`/`404` según exista el recurso; no hay llamadas a G2/G7 |
| E2E-06 | `/health` con dependencias caídas | G2/G7 caídos, BD arriba | `200`; no consulta G2/G7 |
| E2E-07 | `/metrics` | `GET /metrics` | Expone `circuit_breaker_state{dependency="assignments"}` y `{dependency="vehicles"}` con `0` al arrancar y `2` tras abrir |

### 6.8 Métricas y logs (MET / LOG)

| ID | Caso | Resultado esperado |
|---|---|---|
| MET-01 | Estado inicial | `circuit_breaker_state` en `0` para `assignments` y `vehicles` desde el arranque (`prometheus-incident-metrics.ts:45-49`) |
| MET-02 | Apertura | Evento `open` → valor `2`; log `circuit_breaker_open` |
| MET-03 | Medio abierto y cierre | Eventos `halfOpen`/`close` → valores `1`/`0`; logs `circuit_breaker_half_open` / `circuit_breaker_closed` |
| LOG-01 | Fallo de dependencia | `warn` con `event=dependency_call_failed`, `dependency`, `correlation_id` y error nombre/mensaje |
| LOG-02 | Timeout | `warn` con `event=dependency_call_timed_out`, `dependency`, `correlation_id` |
| LOG-03 | Sin datos sensibles | No aparece la descripción del incidente, el token ni `authorization` |
| LOG-04 | Correlación | El `correlation_id` del log coincide con el enviado a la dependencia y con el de la petición |

### 6.9 No funcional y contrato (NF / CON)

| ID | Caso | Resultado esperado |
|---|---|---|
| NF-01 | Latencia con dependencias sanas | p95 de `POST /incidents` < 500 ms; reportar impacto de la llamada adicional |
| NF-02 | Caos | Con G2/G7 caídos, el servicio no bloquea hilos ni acumula conexiones; el breaker abre y responde rápido; al recuperarse, vuelve a `closed` |
| NF-03 | Aislamiento bajo saturación | Saturar sockets de Asignaciones no impide consultar Vehículos |
| CON-01 | Swagger | `POST /incidents` documenta `503`; no se añaden endpoints de administración del breaker |
| CON-02 | Sin secretos | `.env.example` no contiene credenciales ni URLs privadas |
| CON-03 | Calidad | `pnpm lint`, `pnpm build`, `pnpm exec tsc --noEmit`, `pnpm test`, `pnpm test:e2e` y `pnpm test:cov` en verde |

---

## 7. Observaciones abiertas para Producto / Desarrollo

| ID | Observación | Decisión requerida |
|---|---|---|
| O-01 | `CIRCUIT_BREAKER_ERROR_THRESHOLD` es un **porcentaje** de errores, no un número de fallos consecutivos. Con el `volumeThreshold` por defecto de opossum, un solo fallo puede abrir el circuito | Confirmar si se requiere un mínimo de llamadas antes de abrir (p. ej. `volumeThreshold=5`) y reflejarlo en la configuración |
| O-02 | El bulkhead por `maxSockets` de Node **encola** las peticiones excedentes; no falla rápido con `503` | Confirmar si se acepta la cola (con timeout) o si se requiere rechazo inmediato |
| O-03 | `VehicleExistsValidator` sigue siendo stub (HU_03), así que el `503` de Vehículos no se puede provocar aún por HTTP | Conectar el validador en HU_03 y añadir el e2e correspondiente; hasta entonces, la cobertura es unitaria |
| O-04 | La historia nombra Asignaciones y Vehículos, pero `/health` reporta `503 dependency_unavailable` cuando cae la BD | Aclarar si la BD debe considerarse una dependencia de la HU o mantener el comportamiento actual |
| O-05 | El estado del circuito vive en memoria de cada instancia; con varias réplicas cada una abre/cierra por separado | Aceptar el comportamiento local o evaluar un almacén compartido (Redis) en una HU posterior |
| O-06 | Una respuesta `200` con cuerpo inválido cuenta como fallo y puede abrir el circuito | Confirmar si debe contar como fallo o solo como error de mapeo sin abrir |
| O-07 | No hay e2e que simule G2 y G7 caídos a la vez para `GET`/`/health`; la independencia se garantiza por diseño | Añadir el caso de caos en la batería en memoria |
| O-08 | El log de Nest usa objetos; si se exige formato pino con campos planos, verificar la integración con `nestjs-pino` y el `redact` de `authorization` | Validar en el entorno de despliegue |

---

## 8. Criterios de salida (Definition of Done)

1. Todos los casos **CB, CLI, BLK, ISO, CFG, INT, E2E, MET, LOG, NF y CON** pasan en local y en CI (los que dependan de HU_03 quedan documentados como pendientes).
2. Asignaciones y Vehículos usan `HTTP_TIMEOUT_MS`, circuit breaker de opossum y agente HTTP propio con `maxSockets`; no comparten `HttpService`.
3. Un fallo de dependencia responde `503 dependency_unavailable` y **no** deja incidente ni evento; el circuito abierto no invoca la dependencia.
4. Un `404` de la dependencia se traduce a `null` y no abre el circuito.
5. `GET /incidents`, `GET /incidents/{id}` y `/health` siguen funcionando con G2/G7 caídos.
6. `circuit_breaker_state` refleja `closed/half_open/open` como `0/1/2` y arranca en `0` para ambas dependencias.
7. Los logs incluyen `dependency` y `correlation_id`; no exponen descripción ni token.
8. `.env.example` documenta `HTTP_TIMEOUT_MS`, `HTTP_AGENT_MAX_SOCKETS`, `CIRCUIT_BREAKER_ERROR_THRESHOLD`, `CIRCUIT_BREAKER_RESET_TIMEOUT_MS` y `DB_POOL_MAX`.
9. `pnpm lint`, `pnpm build`, `pnpm exec tsc --noEmit`, `pnpm test`, `pnpm test:e2e` y `pnpm test:cov` en verde, sin regresión de HU_01/HU_02/HU_03.
10. Observaciones O-01…O-08 resueltas o aceptadas explícitamente.

---

## 9. Resultados de la ejecución (07/12/2026)

**Entorno usado**

- Node `v24.23.0` descargado en `%LOCALAPPDATA%\Temp\opencode\node24` (el Node del sistema es v22.12.0 y no soporta `require(esm)` de Jest). No se instaló pnpm globalmente.
- Comandos ejecutados con `node --experimental-vm-modules --disable-warning=ExperimentalWarning ./node_modules/jest/bin/jest.js`.

**Comandos y resultado**

| Comando | Resultado |
|---|---|
| `tsc --noEmit` | ✅ 0 errores |
| ESLint (`src/**/*.ts`, `test/**/*.ts`) | ✅ 0 errores |
| `nest build` | ✅ correcto |
| Jest unitario (`--runInBand`) | ✅ 29 suites, **213/213** pruebas |
| Jest unitario con cobertura | ✅ 99.62 % statements · 84.98 % branches · 98.09 % functions · 99.59 % lines |
| Jest e2e (`test/jest-e2e.json`) | ✅ 2 suites, **48/48** pruebas |

**Casos de la batería ejecutados (automatizados)**

- CB-01, CB-02/CB-03, CB-04 y CB-07: `src/incidents/infrastructure/resilience/dependency-circuit-breaker.spec.ts` (resultado de la acción, apertura y bloqueo de invocaciones, `half_open`/cierre, logs con dependencia y correlación).
- CLI-01…CLI-14: `assignments-http.client.spec.ts` y `vehicles-http.client.spec.ts` (URL, correlación, `404→null`, timeout/red/`4xx`/`5xx`→503, cuerpo inválido→503, circuito abierto sin `GET`, solo `GET`).
- BLK-01…BLK-04: `http-clients.providers.spec.ts` (instancias y agentes distintos, `maxSockets=10`, timeout 3000).
- CFG-01…CFG-04: `env.validation.spec.ts` (defaults, personalizados y valores inválidos).
- INT-01, E2E-01: `test/app.e2e-spec.ts` (`POST /incidents` con Asignaciones caída → 503 y `$transaction` no invocado).
- MET-01: `test/app.e2e-spec.ts` (`/metrics` expone `circuit_breaker_state{dependency}` en `0` al arrancar).
- ISO-02: verificado por inspección en `prisma.service.ts:18-27`; `prisma.service.spec.ts` solo comprueba el ciclo de conexión con un `ConfigService` que expone `get`.

**Casos pendientes de automatizar**

- CB-06 (timeout de opossum = HTTP + 1000 ms) y CB-08 (`404` no abre el circuito): hoy se verifican por inspección y por el comportamiento de CLI-04/CLI-13; falta una aserción explícita sobre la configuración de opossum y sobre el estado tras un `404`.
- E2E-02 (circuito abierto de punta a punta), E2E-05/E2E-06 (caos de `GET`/`/health` con G2 y G7 caídos) y NF-03 (saturación real de sockets).
- INT-03 y CLI de Vehículos en el flujo HTTP: dependen de conectar `VehicleExistsValidator` (HU_FLEETOPS_INC_03).
- NF-01/NF-02 con dependencias reales o un proxy de latencia; hoy solo hay medición en la batería en memoria de HU_01.

**Observaciones de la ejecución**

- Los logs de fallo salen durante los specs que simulan errores; se silencian con `jest.spyOn(Logger.prototype, 'warn'/'log')` para no ensuciar la salida.
- El `503` de Asignaciones está cubierto por e2e; el de Vehículos, por unitarias del cliente, porque el validador aún no lo invoca.
