# Plan de pruebas — HU_FLEETOPS_INC_03: rechazar incidentes de vehículos inexistentes

**Versión:** 1.0 (DAS v3.2 / v1.3)
**Endpoint bajo prueba:** `POST /incidents`
**Historia:** Yo como administrador de flota, requiero que se rechacen los incidentes cuyo vehículo no exista, para evitar disparar el flujo correctivo sobre vehículos inexistentes.
**ID backlog:** HU_FLEETOPS_INC_03 · **MoSCoW:** Must
**Estado del documento:** propuesto para ejecución durante el desarrollo de la HU y como checklist de QA del PR.

---

## 1. Objetivo y alcance

Verificar que, **después** de validar la asignación (HU_FLEETOPS_INC_02), el sistema consulte el detalle del vehículo en Vehículos (G7) propagando `X-Correlation-Id`; que responda `404 vehicle_not_found` cuando el vehículo no exista; y que solo continúe con el guardado del incidente cuando Vehículos responda `200`. La validación es **solo de existencia**: el estado del vehículo no se evalúa aquí.

**Alcance incluido**

- Posición del validador en la cadena: fecha → asignación → **vehículo**.
- Consulta síncrona `GET` al detalle del vehículo con URL base y ruta configurables por variable de entorno.
- Propagación de `X-Correlation-Id` hacia Vehículos (G7).
- Mapeo `404` de Vehículos → `404` de Incidentes con `code="vehicle_not_found"`.
- Mapeo `200` de Vehículos → continuación del flujo y guardado del incidente.
- Validación de existencia únicamente; `status` del vehículo se ignora.
- Ausencia de persistencia y de eventos si el vehículo no existe.
- Integración mediante `VehiclesHttpClient` con timeout, circuit breaker y bulkhead (límites de HU_FLEETOPS_INC_07).
- Errores controlados de dependencia (`503 dependency_unavailable`) y trazabilidad.
- Pruebas unitarias, de integración y e2e; contrato Swagger; configuración de entorno.

**Fuera de alcance**

- Reglas de asignación (HU_FLEETOPS_INC_02): existencia y estado `in_progress`.
- Persistencia atómica y eventos de HU_FLEETOPS_INC_01, salvo verificar que no se ejecutan cuando el vehículo no existe.
- Consumo de `severe_incident_reported_event` y cambio de estado del vehículo por Vehículos (HU_FLEETOPS_INC_04/G7).
- Implementación completa de circuit breaker y bulkhead (HU_FLEETOPS_INC_07); aquí se prueban sus fronteras y el contrato esperado.
- Consulta o listado de incidentes (HU_FLEETOPS_INC_05/HU_FLEETOPS_INC_06).
- Verificación de que el vehículo sea realmente el asignado a la flota más allá del `vehicle_id` que entrega Asignaciones (G2).

**Decisión de diseño relevante**

El servicio **no** modifica el estado del vehículo. El cambio de estado ocurre cuando Vehículos (G7) consume `severe_incident_reported_event`; Incidentes solo hace lecturas. Cualquier intento de escritura hacia Vehículos es un defecto.

---

## 2. Contrato bajo prueba

### 2.1 Entrada

La HU no agrega campos al body. El `vehicle_id` se toma del contexto que dejó la validación de asignación (HU_02), nunca del cliente. El DTO mantiene `whitelist: true`, por lo que un `vehicle_id` enviado en el body se descarta.

### 2.2 Consulta a Vehículos (G7)

| Elemento | Valor esperado |
|---|---|
| Método y ruta | `GET {VEHICLES_BASE_URL}{VEHICLES_ROUTE}/{vehicle_id}` |
| Ruta pendiente | `VEHICLES_ROUTE` configurable: `/vehicles` (DAS) o `/vehiculos` (catálogo G7) |
| Cabecera | `X-Correlation-Id` con el valor del contexto de la petición |
| Respuesta existente | `200` con detalle del vehículo |
| Respuesta inexistente | `404` |
| Respuesta no disponible | timeout, error de red, `5xx` u otro `4xx` → `503 dependency_unavailable` |
| Efectos sobre Vehículos | Solo lectura: nunca `POST`, `PUT`, `PATCH` ni `DELETE` |

### 2.3 Salida de Incidentes

| Caso | Respuesta |
|---|---|
| Vehículo existe | `201` con el contrato vigente de HU_01 (`Location`, `incident_id`, etc.) |
| Vehículo no existe | `404` con `code="vehicle_not_found"`, sin `errors[]`, `timestamp` con offset `-05:00` y `path="/incidents"` |
| Vehículos no disponible | `503` con `code="dependency_unavailable"` |
| Asignación inválida | Se mantiene el comportamiento de HU_02 (`404 assignment_not_found` / `409 assignment_not_in_progress`) |

Cuerpo esperado del `404`:

```json
{
  "code": "vehicle_not_found",
  "message": "No existe un vehículo con id '<vehicle_id>'.",
  "timestamp": "2026-12-03T09:30:00-05:00",
  "path": "/incidents"
}
```

> El código va en minúsculas, igual que el DAS v3.1 y el catálogo actual (`src/shared/errors/error-catalog.ts:7`).

---

## 3. Estrategia, entorno y ejecución

| Nivel | Qué cubre | Dónde | Comando |
|---|---|---|---|
| Unitario | Validador de vehículo, cliente HTTP, validador de entorno, cadena | `src/**/*.spec.ts` | `pnpm test` |
| Cobertura | Umbral global 80 %; `domain/**` y `application/**` 100 % líneas | `jest.config.ts` | `pnpm test:cov` |
| Integración / e2e | HTTP real con `PrismaService` y gateways mockeados | `test/app.e2e-spec.ts` | `pnpm test:e2e` |
| Batería en memoria | Doble HTTP sin BD para contrato y casos de la cadena | `test/incidents-ghost.e2e-spec.ts` | `pnpm test:e2e` |
| Estático | Lint y tipos de specs | — | `pnpm lint`, `pnpm exec tsc --noEmit`, `pnpm build` |

**Requisito previo:** Node `>=24` y pnpm `11.28.9` (`package.json`). Para e2e/local se necesitan `DATABASE_URL`, `LOG_LEVEL=silent`, `VEHICLES_BASE_URL` y, una vez definida, `VEHICLES_ROUTE`. En producción, `VEHICLES_BASE_URL` ya es obligatoria (`src/shared/config/env.validation.ts:23`).

**Doble de Vehículos:** en unitarias se inyecta un `VehiclesGateway` falso. En e2e se debe sobrescribir `VEHICLES_GATEWAY` igual que hoy se hace con `ASSIGNMENTS_GATEWAY` (`test/app.e2e-spec.ts`), para no llamar a `VEHICLES_BASE_URL` durante las pruebas.

**Regla de oro:** ningún test debe depender de una ruta fija. Toda prueba de cliente y e2e debe parametrizar `VEHICLES_ROUTE` con al menos `/vehicles` y `/vehiculos` para demostrar que la ruta es configurable y no está codificada.

---

## 4. Datos de prueba

| Dato | Valor |
|---|---|
| `assignment_id` válido | `3f2b8c1e-5a7d-4e0b-9c64-1d2e3f4a5b6c` |
| `vehicle_id` de la asignación | `33333333-3333-4333-8333-333333333333` |
| `driver_id` de la asignación | `44444444-4444-4444-8444-444444444444` |
| Vehículo existente (200) | `{ "id": "<vehicle_id>", "status": "available" }` |
| Vehículo bloqueado (200) | `{ "id": "<vehicle_id>", "status": "blocked" }` |
| Vehículo inexistente (404) | Cuerpo no relevante; status HTTP `404` |
| Vehículo con respuesta 200 incompleta | `{}` o `{ "status": "available" }` sin `id` |
| `VEHICLES_BASE_URL` de prueba | `http://vehicles:3002` |
| `VEHICLES_ROUTE` de prueba | `/vehicles` y `/vehiculos` |
| `X-Correlation-Id` | `corr-qa-hu03-0001` |
| `severity` | `minor` o `severe` (la validación de vehículo es independiente) |
| `description` válida | `Llanta pinchada en la vía` |
| `reported_at` base | `new Date(now - 60_000).toISOString()` |
| Timeout de prueba | `HTTP_TIMEOUT_MS=3000` (o un valor menor en la prueba de timeout) |
| Umbral de circuito | `CIRCUIT_BREAKER_ERROR_THRESHOLD=2` para pruebas de apertura |
| Reset del circuito | `CIRCUIT_BREAKER_RESET_TIMEOUT_MS=1000` para pruebas de recuperación |

---

## 5. Matriz de trazabilidad

| Criterio de aceptación | Casos de prueba |
|---|---|
| CA-01 Consultar detalle del vehículo tras validar la asignación, con `X-Correlation-Id` y URL/ruta configurables | VEH-01, VEH-04, CLI-01, CLI-02, CFG-01…CFG-05, INT-03, E2E-03 |
| CA-02 Si Vehículos responde `404` → `404 vehicle_not_found` | VEH-02, VEH-07, CLI-04, INT-02, E2E-01, E2E-05 |
| CA-03 Si Vehículos responde `200` → continuar y guardar el incidente | VEH-01, CLI-03, INT-01, E2E-02 |
| CA-04 Validar solo existencia, no estado del vehículo | VEH-03, INT-07 |
| CA-05 Si el vehículo no existe, no guardar ni publicar eventos | VEH-02, VEH-07, INT-02, INT-04, E2E-05 |
| CA-06 Dependencia síncrona con timeout, circuit breaker y bulkhead (HU_07) | CLI-07, RES-01…RES-06 |
| CA-07 No cambiar el estado del vehículo; solo lectura | CLI-08, CLI-10, INT-07 |
| v1.3 Ruta pendiente configurable, sin fijar `/vehicles` ni `/vehiculos` | CFG-02…CFG-05, CLI-09 |
| v1.2 Códigos en minúsculas | VEH-02, ERR-01, CON-01 |
| HU_02 previa: solo se consulta el vehículo si la asignación es válida | INT-03, INT-06 |

---

## 6. Batería de pruebas

### 6.1 Validador de existencia (VEH)

Validador bajo prueba: `VehicleExistsValidator` (`src/incidents/application/validation/vehicle-exists.validator.ts`). Hoy es un placeholder que resuelve sin consultar (`:7-10`); estos casos reemplazan su spec actual.

| ID | Caso | Datos / pasos | Resultado esperado |
|---|---|---|---|
| VEH-01 | Vehículo existente | Gateway devuelve `VehicleSummary` para el `vehicle_id` | No lanza; el contexto sigue intacto y se delega al siguiente eslabón |
| VEH-02 | Vehículo inexistente | Gateway devuelve `null` | `NotFoundException` con `status=404` y `response.code="vehicle_not_found"`; mensaje con el id consultado |
| VEH-03 | Vehículo bloqueado o en cualquier estado | Gateway devuelve `{ id, status: 'blocked' }` | Pasa: el validador no inspecciona `status` |
| VEH-04 | Id consultado | Contexto con `vehicleId` dejado por HU_02 | Se llama `findById` exactamente con ese `vehicleId`, no con datos del body |
| VEH-05 | Errores de dependencia | Gateway rechaza con `503 dependency_unavailable` | El error se propaga sin convertirse en `404 vehicle_not_found` |
| VEH-06 | No se consulta sin asignación previa | Cadena real con asignación `404`/`409` | El validador de vehículo no se ejecuta (ver INT-03) |
| VEH-07 | No delega al siguiente si rechaza | `findById` devuelve `null` y hay un `next` espía | `next` no se invoca |
| VEH-08 | Id ausente en contexto | Contexto sin `vehicleId` | Falla de forma controlada; no se consulta con `undefined` (ver O-02) |

### 6.2 Cliente HTTP de Vehículos (CLI)

Cliente bajo prueba: `VehiclesHttpClient` (`src/incidents/infrastructure/vehicles-http.client.ts`). Hoy lanza `NotImplementedException` (`:11-15`); debe implementarse con `HttpService`.

| ID | Caso | Datos / pasos | Resultado esperado |
|---|---|---|---|
| CLI-01 | URL y cabecera | `VEHICLES_BASE_URL=http://vehicles:3002`, `VEHICLES_ROUTE=/vehicles`, `vehicle_id=X`, correlación `corr-1` | `GET http://vehicles:3002/vehicles/X` con `X-Correlation-Id: corr-1` |
| CLI-02 | Sin contexto de correlación | `getCorrelationId()` devuelve `undefined` | `GET` sin cabecera `X-Correlation-Id` (objeto `headers: {}`) |
| CLI-03 | Respuesta `200` | `{ id, status: 'available' }` | Devuelve el `VehicleSummary` mapeado (o al menos `id`) |
| CLI-04 | Respuesta `404` | Axios con `response.status=404` | Devuelve `null`; el validador lo traduce a `404 vehicle_not_found` |
| CLI-05 | Respuesta `200` malformada | Cuerpo vacío o sin `id` | Según O-03: `503 dependency_unavailable` o tratar como existente; la decisión debe quedar cubierta |
| CLI-06 | Otros `4xx`/`5xx` | `401`, `403`, `500` | `503 dependency_unavailable`; nunca `vehicle_not_found` |
| CLI-07 | Timeout o error de red | `ECONNABORTED`, `ECONNREFUSED` | `503 dependency_unavailable` |
| CLI-08 | Solo lectura | Espías en `post`, `put`, `patch`, `delete` | Ninguno se invoca; solo `get` |
| CLI-09 | Ruta configurable | Ejecutar CLI-01 con `/vehicles` y con `/vehiculos` | Ambas construyen la URL sin duplicar ni omitir `/` |
| CLI-10 | No cambia estado del vehículo | Inspeccionar métodos invocados | No hay llamadas de escritura ni actualización de estado |

### 6.3 Configuración (CFG)

| ID | Caso | Datos / pasos | Resultado esperado |
|---|---|---|---|
| CFG-01 | `VEHICLES_BASE_URL` obligatoria en producción | Arranque con `NODE_ENV=production` sin la variable | Joi rechaza el arranque |
| CFG-02 | Ruta configurable | Variable nueva `VEHICLES_ROUTE` (nombre a confirmar, O-01) | Se lee por `ConfigService`; no hay ruta fija en el código |
| CFG-03 | URL inválida | `VEHICLES_BASE_URL=ftp://...` o texto no URL | Joi rechaza el arranque |
| CFG-04 | Normalización de barras | Base con `/` final y ruta con/sin `/` inicial | URL final válida, sin `//` |
| CFG-05 | `.env.example` | Revisar plantilla | Documenta `VEHICLES_BASE_URL` y `VEHICLES_ROUTE` sin secretos |

> La historia v1.3 exige que la ruta quede pendiente y configurable, "sin fijar ninguna". Por tanto no se debe añadir `/vehicles` como constante en el cliente; el valor debe venir del entorno. Ver O-01.

### 6.4 Integración con la cadena y persistencia (INT)

| ID | Caso | Resultado esperado |
|---|---|---|
| INT-01 | Asignación `in_progress` + vehículo `200` | `201`; una llamada a `findById` del vehículo; `repository.save` una vez; incidente + outbox creados |
| INT-02 | Asignación `in_progress` + vehículo `404` | `404 vehicle_not_found`; `repository.save` **no** invocado; `$transaction` **no** invocado; sin filas en `incidents` ni `outbox_events` |
| INT-03 | Orden de la cadena | Fecha → asignación → vehículo. Si fecha o asignación fallan, el gateway de vehículo no se llama |
| INT-04 | Sin eventos si el vehículo no existe | `EVENT_PUBLISHER` / outbox no reciben nada; no se encola `severe_incident_reported_event` |
| INT-05 | Vehículos `503` | `503 dependency_unavailable`; sin guardado ni eventos |
| INT-06 | No confundir 404 | Asignación existe, vehículo no: el código es `vehicle_not_found`, no `assignment_not_found` |
| INT-07 | Solo existencia | Con vehículo `status=blocked` la asignación ya habría sido rechazada por HU_02; si llegara `200`, el validador de vehículo no cambia ni persiste ese estado |
| INT-08 | Contrato de HU_01 intacto | La respuesta `201` no incluye `vehicle_id` ni `driver_id`; el incidente solo persiste `assignment_id` (ADR-10) |

### 6.5 Contrato HTTP y e2e (E2E)

| ID | Caso | Pasos | Resultado esperado |
|---|---|---|---|
| E2E-01 | Vehículo inexistente | `POST /incidents` válido; asignación OK; gateway de vehículo devuelve `null` | `404`; `code=vehicle_not_found`; `path=/incidents`; `timestamp` con `-05:00`; sin `errors`; sin `Location` |
| E2E-02 | Vehículo existente | Mismo caso con vehículo `200` | `201`; `Location`; cuerpo vigente; una fila de incidente y una de outbox |
| E2E-03 | Correlación hacia G7 | `X-Correlation-Id: corr-qa-hu03-0001` | El gateway recibe esa cabecera; la respuesta la conserva |
| E2E-04 | Vehículos caído | Gateway rechaza con `503` | `503 dependency_unavailable`; sin `$transaction` |
| E2E-05 | Sin persistencia ni eventos | En E2E-01, espiar `prisma.$transaction` y el publicador | Ninguno invocado; no hay outbox |
| E2E-06 | Validación previa | Body inválido (`assignment_id` no UUID) | `400 validation_error`; el gateway de vehículo no se llama |
| E2E-07 | Asignación inválida | Asignación `404`/`409` | Se conserva el error de HU_02; el gateway de vehículo no se llama |
| E2E-08 | Swagger | `GET /docs-json` | `POST /incidents` documenta `404` con `vehicle_not_found` además de `assignment_not_found` |

### 6.6 Resiliencia de la dependencia (RES, HU_FLEETOPS_INC_07)

Estos casos definen el contrato que HU_03 necesita de HU_07. Si HU_07 aún no está implementada, se marcan como dependientes y no bloquean la entrega de HU_03, pero el `VehiclesHttpClient` debe dejar el punto de integración preparado.

| ID | Caso | Resultado esperado |
|---|---|---|
| RES-01 | Timeout | Una respuesta de Vehículos más lenta que `HTTP_TIMEOUT_MS` produce `503 dependency_unavailable` |
| RES-02 | Apertura del circuito | Tras `CIRCUIT_BREAKER_ERROR_THRESHOLD` fallos consecutivos, las llamadas siguientes fallan rápido con `503` sin hacer `GET` |
| RES-03 | Recuperación | Tras `CIRCUIT_BREAKER_RESET_TIMEOUT_MS`, el circuito permite una llamada de prueba y se cierra si responde bien |
| RES-04 | `404` no abre el circuito | Un `404` es respuesta válida de negocio: no cuenta como fallo, no abre el circuito y se traduce a `vehicle_not_found` |
| RES-05 | Bulkhead | Con el límite de concurrencia saturado, las llamadas excedentes fallan con `503` sin bloquear el resto del servicio |
| RES-06 | Configuración | Umbral, reset y timeout se leen del entorno y valores inválidos impiden el arranque |

### 6.7 Errores y trazabilidad (ERR / LOG)

| ID | Caso | Resultado esperado |
|---|---|---|
| ERR-01 | `404 vehicle_not_found` | Código exacto en minúsculas; `message` claro; sin trazas |
| ERR-02 | `404` de otra dependencia | No se reutiliza `vehicle_not_found` para fallos de Asignaciones ni de rutas inexistentes |
| ERR-03 | `200` inesperado o mapeo fallido | Error controlado según O-03; nunca `500` con stack en la respuesta |
| ERR-04 | Log del rechazo | Se registra `vehicle_id`, `assignment_id` y `correlation_id` sin descripción completa ni token |
| LOG-01 | Correlación | El `correlation_id` del log coincide con el enviado a Vehículos y con el de la respuesta/evento |
| LOG-02 | Sin datos sensibles | Ni el token ni el detalle completo del vehículo se exponen en la respuesta |

### 6.8 No funcional y contrato (NF / CON)

| ID | Caso | Resultado esperado |
|---|---|---|
| NF-01 | Latencia | Con Vehículos simulado, p95 de `POST /incidents` sigue bajo el presupuesto de HU_01 (< 500 ms); reportar impacto de la llamada extra |
| NF-02 | Serialización | El `404` conserva `timestamp` con offset `-05:00` y `path` correcto |
| CON-01 | Swagger | `POST /incidents` documenta `201`, `400`, `404` (asignación y vehículo), `409`, `422`, `500` y `503` |
| CON-02 | Configuración | `.env.example` documenta `VEHICLES_BASE_URL`, `VEHICLES_ROUTE`, `HTTP_TIMEOUT_MS` y umbrales del circuito |
| CON-03 | Tipos y lint | `pnpm lint`, `pnpm build`, `pnpm exec tsc --noEmit` y `pnpm test` en verde |
| CON-04 | Sin ruta fija | Búsqueda en `src/` no encuentra `/vehicles` ni `/vehiculos` codificados fuera de specs |
| CON-05 | Sin secretos | No se añaden credenciales ni URLs privadas a `.env.example` |

---

## 7. Observaciones abiertas para Producto / Desarrollo

| ID | Observación | Decisión requerida |
|---|---|---|
| O-01 | La ruta de G7 sigue pendiente (`/vehicles` del DAS vs `/vehiculos` del catálogo). La historia v1.3 pide configurarla sin fijarla | Definir nombre de la variable (`VEHICLES_ROUTE` o `VEHICLES_PATH`), si tendrá valor por defecto y si será obligatoria en producción |
| O-02 | No está definido qué hacer si el contexto llega sin `vehicle_id` (no debería ocurrir si HU_02 se ejecutó) | Confirmar error interno controlado vs `422`/`400`; se propone error interno sin persistir |
| O-03 | Vehículos puede responder `200` con un cuerpo inesperado o incompleto | Confirmar si basta el `200` para considerar existente el vehículo o si un cuerpo inválido debe ser `503 dependency_unavailable` |
| O-04 | Timeout, circuit breaker y bulkhead pertenecen a HU_FLEETOPS_INC_07 | HU_03 debe implementar el `VehiclesHttpClient` y dejar las fronteras listas; RES-01…RES-06 se cierran con HU_07 |
| O-05 | El código actual es un placeholder: `VehicleExistsValidator` no consulta y `VehiclesHttpClient` responde `501` | Reemplazar `vehicle-exists.validator.spec.ts` y la entrada de `stubs.spec.ts` en el mismo PR; no dejar pruebas de placeholder |
| O-06 | El controlador documenta hoy el `404` solo como `assignment_not_found` | Actualizar Swagger para incluir `vehicle_not_found` y, si aplica, `503` |
| O-07 | La historia prohíbe validar el estado del vehículo, pero el puerto expone `status` | Mantener el campo solo como dato de mapeo y no usarlo para decidir; documentar que no se valida |
| O-08 | `errorCodeForStatus(404)` devuelve `not_found` por defecto; el validador debe enviar el código de negocio en el cuerpo | Verificar que el filtro global respete el `code` enviado (`GlobalExceptionFilter`) y no lo sobrescriba |

---

## 8. Criterios de salida (Definition of Done)

1. Todos los casos **VEH, CLI, CFG, INT, E2E, RES, ERR, LOG, NF y CON** pasan en local y en CI.
2. `VehicleExistsValidator` consulta el gateway y lanza `404 vehicle_not_found`; su spec de placeholder fue reemplazado.
3. `VehiclesHttpClient` implementa `GET` con `HttpService`, propaga `X-Correlation-Id` y traduce `404` a `null` y fallos a `503`.
4. Existe una variable de entorno para la ruta de Vehículos, validada con Joi y documentada en `.env.example`, sin ruta fija en el código.
5. Un vehículo inexistente produce `404 vehicle_not_found` y **no** deja filas en `incidents` ni en `outbox_events`; no se invoca el publicador.
6. Un vehículo existente conserva el contrato `201` de HU_01; no se persiste ni se devuelve `vehicle_id`/`driver_id` en el incidente.
7. El estado del vehículo no se valida ni se modifica; solo se hacen lecturas.
8. Swagger documenta `404 vehicle_not_found` y, si aplica, `503 dependency_unavailable`.
9. `pnpm lint`, `pnpm build`, `pnpm test`, `pnpm test:e2e`, `pnpm test:cov` y `pnpm exec tsc --noEmit` en verde, sin regresión de HU_01/HU_02.
10. Observaciones O-01…O-08 resueltas o aceptadas explícitamente.

---

## 9. Revisión del estado actual del proyecto (03/12/2026)

Esta sección no es una ejecución de la batería: resume lo que hoy existe en el repositorio y lo que falta para poder ejecutarla.

| Elemento | Estado observado | Evidencia |
|---|---|---|
| Código `vehicle_not_found` | Existe en el catálogo | `src/shared/errors/error-catalog.ts:7` |
| `VehicleExistsValidator` | Placeholder: no consulta, resuelve sin error | `src/incidents/application/validation/vehicle-exists.validator.ts:7-10` |
| Spec del validador | Placeholder que espera que deje pasar | `src/incidents/application/validation/vehicle-exists.validator.spec.ts` |
| `VehiclesHttpClient` | Placeholder: lanza `NotImplementedException` | `src/incidents/infrastructure/vehicles-http.client.ts:11-15` |
| Spec del cliente | Entrada de placeholder 501 en `stubs.spec.ts` | `src/incidents/infrastructure/stubs.spec.ts` |
| Puerto de Vehículos | Define `findById` y `VehicleSummary`, con TODO de ruta/campos | `src/incidents/application/ports/vehicles.gateway.port.ts:3-11` |
| Cadena en el servicio | Ya encadena fecha → asignación → vehículo | `src/incidents/application/incident.service.ts:51` |
| Inyección del gateway | `VEHICLES_GATEWAY` está registrado con `VehiclesHttpClient` | `src/incidents/incidents.module.ts:39` |
| `VEHICLES_BASE_URL` | Validada; obligatoria en producción | `src/shared/config/env.validation.ts:23` |
| Ruta de Vehículos | **No existe** variable de entorno para la ruta | `src/shared/config/env.validation.ts` |
| Timeout / circuito | Variables Joi ya definidas (`HTTP_TIMEOUT_MS`, umbral y reset) | `src/shared/config/env.validation.ts:24-32` |
| Circuit breaker / bulkhead | Pendientes de HU_07 | TODO en `vehicles-http.client.ts:8` |
| Swagger del `POST /incidents` | Declara `404` solo como `assignment_not_found` | `src/incidents/api/incidents.controller.ts` |
| E2E actual | No cubre aún el caso de vehículo inexistente ni mockea `VEHICLES_GATEWAY` | `test/app.e2e-spec.ts`, `test/incidents-ghost.e2e-spec.ts` |

