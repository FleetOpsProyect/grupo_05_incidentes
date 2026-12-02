# Informe de pruebas de seguridad con ZAP · Incidentes (Grupo 5)

**Fecha:** 02/12/2026 · **Herramienta:** OWASP ZAP 2.17.1 (`ghcr.io/zaproxy/zaproxy:stable`) · **Código:** rama `feature/hu-03-05-06-security-testing` (231e43e), con HU_01 a HU_06.
**Entorno:** local, `docker compose` con `security/docker-compose.security.yml`: app NestJS, Postgres 18, LocalStack (SNS/SQS) y dobles de Asignaciones y Vehículos. Datos ficticios. No se tocó AWS, EC2 ni servicios de otros grupos (ver `scope.md`).

## 1. Resumen

- ZAP no encontró vulnerabilidades de riesgo **Alto ni Medio**. El escaneo activo (inyección SQL, XSS, traversal, comandos, SSTI, XXE, Log4Shell, etc.) terminó con **0 fallos** y sin alertas de esas reglas.
- Reportó **5 tipos de aviso de riesgo Bajo** y **3 informativos**. Todos son de configuración: cabeceras que faltan y fuga de la tecnología del servidor.
- Los payloads de ZAP y la reproducción manual expusieron **2 defectos de robustez que ZAP no clasifica como vulnerabilidad**: el servicio responde 500 (en vez de 400) con un carácter NUL o un sustituto Unicode suelto en `description`, y con un `X-Correlation-Id` de más de 64 caracteres.
- Una hipótesis de mi revisión previa quedó **corregida por Strix**: un `page` moderadamente grande no da 500, pero sí cuando `page × size` supera el máximo de un bigint de Postgres (ver H11).
- Nada de esto se corrigió todavía: este informe es el insumo para la rama de correcciones (paso 10 de la guía). Falta la segunda ejecución para comparar. Strix se ejecutó después: ver `INFORME_STRIX.md`, con la comparación de ambas herramientas.

## 2. Qué se ejecutó

| # | Escaneo | Comando (resumido) | Resultado |
|---|---|---|---|
| 1 | Baseline pasivo | `zap-baseline.py -t http://host.docker.internal:3000` | 0 fallos, 2 avisos, 66 reglas pasan |
| 2 | API scan, modo seguro | `zap-api-scan.py -t …/docs-json -f openapi -S` | 0 fallos, 4 avisos, 116 reglas pasan |
| 3 | API scan, **activo** | `zap-api-scan.py -t …/docs-json -f openapi` (con `scanner.maxScanDurationInMins=15`) | 0 fallos, 5 avisos, 116 reglas pasan |

Reportes en `security/zap/`: `baseline-report.{html,json}`, `api-safe-report.{html,json}`, `api-active-report.{html,json}`.

**Cobertura real (para no sobrevalorar el resultado):**
- El baseline solo rastreó 3 URLs: la raíz del API devuelve 404 y no tiene páginas que seguir. **Para este servicio el baseline aporta poco**; el valor está en el API scan.
- El API scan importó **7 URLs del contrato OpenAPI** (32 en total con las que ZAP exploró). La corrida activa que se reporta duró unos 15 segundos y envió alrededor de 1.250 requests (la corrida segura, unas decenas). Como la lista `PASS` de ZAP aparece también en modo seguro, **no prueba por sí sola que una regla activa se ejecutara**; la evidencia de que sí hubo ataque es ese volumen de requests y el 500 provocado por un payload (H7).
- **Primer intento del escaneo activo con una limitación:** el `assignment_id` de ejemplo del contrato no existía en el doble de Asignaciones. Los payloads de `description` se quedaban en el 404 de la validación y nunca llegaban a la inserción en la base de datos. Se agregó ese ID al doble (`security/mocks/server.js`) y se repitió; los resultados de este informe son de la segunda corrida. Esa corrida creó unos 130 incidentes de prueba en la base local.
- Sin autenticación: ZAP no puede probar autorización (lo dice la propia guía) y el servicio no valida JWT por diseño.
- Los dobles de Asignaciones y Vehículos no representan a los servicios reales.

## 3. Hallazgos consolidados

Formato de la tabla de la guía (sección 8.2). La severidad de los avisos de ZAP es la que da la herramienta; la de los hallazgos manuales es **una propuesta de este informe** y el equipo debe confirmarla. "Corrección" es propuesta, aún sin aplicar.

| ID | Hallazgo | Detectado por | Severidad | ¿Reproducido? | Corrección propuesta | Estado |
|---|---|---|---|---|---|---|
| H1 | `X-Powered-By: Express` expuesto (ZAP 10037, CWE-497) | ZAP (los 3 escaneos) | Baja | Sí: presente en todas las respuestas, incluida `GET /health` | `app.disable('x-powered-by')` | pendiente |
| H2 | Falta `X-Content-Type-Options` (ZAP 10021, CWE-693) | ZAP (API scan) | Baja | Sí: ausente en `/health`, `/metrics` y `/docs-json` | `X-Content-Type-Options: nosniff` (p. ej. con `helmet`) | pendiente |
| H3 | Falta `Cross-Origin-Resource-Policy` (ZAP 90004, CWE-693) | ZAP (API scan) | Baja | Sí: ausente en las mismas rutas | `Cross-Origin-Resource-Policy: same-origin` (p. ej. con `helmet`) | pendiente |
| H4 | Timestamp Unix en `/metrics` (ZAP 10096, CWE-497) | ZAP (API scan) | Baja | Sí: el valor `1796239294` es `process_start_time_seconds`, la hora de arranque del proceso que expone Prometheus | **Falso positivo**: no es un dato sensible. Documentar y, si se quiere, ignorar la regla con justificación | falso positivo |
| H5 | Contenido almacenable en caché (ZAP 10049, CWE-524) | ZAP | Informativa | Sí: 404 de la raíz y `/docs-json` sin `Cache-Control` | Revisar `Cache-Control: no-store` en las respuestas del API; las de `/health` ya lo traen | pendiente (informativa) |
| H6 | Respuestas de error 4xx y 5xx (ZAP 100000) | ZAP | Informativa | 4xx: esperadas (validación y rutas inexistentes). La 5xx corresponde a H7 | Ninguna para los 4xx | informativa |
| H7 | **500 con NUL (`\u0000`) o sustituto Unicode suelto (`\ud800`) en `description`** | ZAP (payload) y reproducción manual | Baja (propuesta) | **Sí**, ver 4.1 | Rechazar esos caracteres en el DTO con 400 `invalid_format` | pendiente |
| H8 | **500 con `X-Correlation-Id` de más de 64 caracteres** | Revisión del esquema y reproducción manual (ZAP no lo ejerce) | Media (propuesta) | **Sí**, ver 4.2 | Acotar el valor en `resolveCorrelationId` | pendiente |
| H9 | Swagger UI y contrato expuestos: `/docs` y `/docs-json` responden 200 sin credenciales | Reproducción manual | Baja (propuesta) | Sí | `SWAGGER_ENABLED=false` en producción; hoy el valor por defecto es `true` | pendiente |
| H10 | `/metrics` y `/health` sin autenticación (cumple el diseño del DAS: están fuera del Gateway) | Reproducción manual | Baja (propuesta) | Sí: 200 sin credenciales; `/metrics` incluye rutas y contadores | Confirmar que el security group del puerto 3000 limita el acceso | por confirmar |
| H11 | `page` enorme: con `page=9007199254740993` devuelve datos en vez de una página vacía y, cuando `page × size` supera ≈ 9,22 × 10¹⁸, responde **500** | Reproducción manual; Strix lo reportó después y se precisó | Baja (propuesta) | Sí, ver 4.3 | Limitar `page` (`@Max`) o responder una página vacía si `page * size` no cabe en un entero seguro | pendiente |
| H12 | Se aceptan caracteres de control (U+0001) y de inversión de texto (U+202E) en `description` | Reproducción manual | Informativa | Sí: 201 y se guardan | Valorar restringirlos si algún consumidor muestra el texto | por decidir |

**Hipótesis de la revisión de la guía que no se confirmaron:** la inyección SQL en filtros (los filtros se validan antes de llegar a la consulta: `assignment_id` exige UUID y `severity` exige el enum, con 400).

## 4. Evidencia y reproducción

### 4.1 H7 · 500 por NUL y sustitutos Unicode sueltos
Petición (con el stack levantado y el doble de Asignaciones):

```bash
curl -s -w '\nHTTP %{http_code}\n' -X POST localhost:3000/incidents \
  -H 'Content-Type: application/json' \
  -d '{"assignment_id":"0b9e5d2a-7c41-4f3e-8a6d-1e2f3a4b5c6d","severity":"minor","description":"antes\u0000despues","reported_at":"2026-12-02T14:00:00Z"}'
# → {"code":"internal_error","message":"Internal server error", …}  HTTP 500
```

El mismo cuerpo sin `\u0000` responde 201. Con `"a\ud800b"` ocurre lo mismo; `\u0001`, `‮` y un emoji válido responden 201.

Causa (log de la app): `PrismaClientKnownRequestError` en `tx.incident.create()`, código de Postgres `22021`: `invalid byte sequence for encoding "UTF8": 0x00`. La validación del DTO solo exige texto de 1 a 2000 caracteres. La respuesta no expone trazas (`internal_error`).

Impacto: bajo. Una entrada del cliente genera un 500 que se cuenta como error del servicio y puede disparar alertas, pero no hay fuga de información ni escritura parcial (la transacción se revierte).

### 4.2 H8 · 500 por `X-Correlation-Id` largo
```bash
# 100 caracteres → 500; con un UUID la misma petición → 201
curl -s -w '\nHTTP %{http_code}\n' -X POST localhost:3000/incidents \
  -H 'Content-Type: application/json' \
  -H "X-Correlation-Id: $(printf 'A%.0s' $(seq 1 100))" \
  -d '{"assignment_id":"0b9e5d2a-7c41-4f3e-8a6d-1e2f3a4b5c6d","severity":"minor","description":"x","reported_at":"2026-12-02T14:00:00Z"}'
```

Causa (log de la app): `tx.outboxEvent.create()` falla con *"The provided value for the column is too long"*: el valor llega a `outbox_events.correlation_id`, que es `VARCHAR(64)`, y `resolveCorrelationId` acepta cualquier texto no vacío sin límite (también lo devuelve en la cabecera de respuesta).

Impacto: el incidente no se guarda. Si el API Gateway o un cliente envían un identificador largo, el registro falla sin una causa visible para quien llama. Es el caso que ya estaba anotado para HU_07.

Nota: Vehículos (G7) reemplaza en silencio las cabeceras que no son UUID; el catálogo habla de UUID.

### 4.3 H11 · `page` gigante
```bash
curl -s 'localhost:3000/incidents?page=99999999999&size=100'            # 200, content []
curl -s 'localhost:3000/incidents?page=9007199254740993&size=100'       # 200, content con registros
curl -s -o /dev/null -w '%{http_code}\n' 'localhost:3000/incidents?page=9000000000000000000&size=1'   # 200
curl -s -o /dev/null -w '%{http_code}\n' 'localhost:3000/incidents?page=9300000000000000000&size=1'   # 500
curl -s -o /dev/null -w '%{http_code}\n' 'localhost:3000/incidents?page=100000000000000000&size=100'  # 500
```
Con `page=9007199254740993` el offset supera el rango seguro de enteros de JavaScript y la consulta devuelve registros en vez de una página vacía. Cuando `page × size` supera ≈ 9,22 × 10¹⁸ (máximo de un bigint de Postgres) la consulta falla y el servicio responde 500. **Esto se confirmó tras el análisis de Strix**: mi primera prueba solo llegó hasta `page=9007199254740993` y concluí, por error, que no había 500. Sin autenticación, solo lectura.

### 4.4 Lo que ZAP probó y no encontró
En el escaneo activo, ZAP no levantó alertas de las reglas de inyección y ataque que figuran en su reporte: SQL Injection (genérica y de tiempo para PostgreSQL, MySQL, Oracle, MsSQL e HSQL), XSS reflejado, persistente y DOM, Path Traversal, Remote File Inclusion, Remote OS Command Injection (también de tiempo), Server Side Code Injection, Server Side Template Injection (también ciega), XPath Injection, XXE, CRLF Injection, Log4Shell, Spring4Shell, Shell Shock, Buffer Overflow, Format String, Parameter Tampering y Cloud Metadata Potentially Exposed.

Lo que respalda que esas pruebas se ejecutaron (más allá de la lista `PASS`, que también sale en modo seguro): la corrida activa envió alrededor de 1.250 requests, el servicio respondió miles de 400 a payloads malformados, y los payloads de `description` (con `<script>`, URLs de prueba de OWASP y cadenas SQL) quedaron almacenados tal cual en la base de datos: la consulta parametrizada de Prisma no los interpreta. Una prueba adicional manual con `' OR 1=1--` en `description`, `assignment_id` y `severity` tampoco inyectó nada: los filtros se rechazan con 400 por validación.

ZAP también probó rutas de metadatos de nube y `/actuator/health`: todas respondieron 404.

## 5. Correcciones recomendadas

No se aplicaron. Orden sugerido (un commit por hallazgo, rama aparte, PR a `develop`):

1. **H7: rechazar NUL y sustitutos sueltos** en `description` con un validador del DTO que devuelva `invalid_format`, por ejemplo:
   ```ts
   // description no puede contener U+0000 ni sustitutos Unicode sueltos (Postgres los rechaza)
   const isCleanText = (v: unknown) =>
     typeof v === 'string' && !v.includes('\u0000') && v.isWellFormed();
   ```
   (`String.prototype.isWellFormed` existe en Node 20 o superior; el proyecto usa Node 24.) Añadir pruebas del DTO y un caso e2e que espere 400.
2. **H8: acotar el correlation id.** Opciones: aceptar solo UUID y generar uno nuevo si no lo es (coherente con el catálogo y con G7), o limitar a 64 caracteres de un conjunto seguro. Cambia `resolveCorrelationId` en `src/shared/context/correlation-context.ts` y sus pruebas; **decisión del equipo**.
3. **H1, H2, H3: cabeceras.** Quitar `X-Powered-By` con `app.disable('x-powered-by')` y añadir `helmet` para `nosniff` y `Cross-Origin-Resource-Policy`. **Es una dependencia nueva** (confirmar versión con el equipo; el DAS fija versiones). Verificar que la configuración por defecto de `helmet` no rompa la interfaz de Swagger (su política CSP es estricta) y que `/docs` siga funcionando donde esté habilitado.
4. **H9: Swagger.** Definir `SWAGGER_ENABLED=false` en el `.env` de producción y documentarlo en el README. No requiere cambio de código.
5. **H11: `page`.** Añadir un tope razonable con `@Max(...)` en `ListIncidentsQueryDto`, o devolver una página vacía cuando `page * size` supere el entero de 32 bits. Mantener el contrato de la HU_06 (400 solo por valores inválidos).
6. **H4, H5, H10, H12:** documentar como aceptados o mitigados en el perímetro, con la justificación en el reporte final.

Tras aplicar las correcciones se vuelve a correr ZAP con los mismos comandos (`security/README.md`) y se llena la columna "Resultado de la 2.ª ejecución".

## 6. Limitaciones y pendientes

- Este informe cubre solo ZAP. Strix se ejecutó más tarde, el mismo día (`INFORME_STRIX.md`).
- No se probó autenticación ni autorización: el servicio decodifica el payload del JWT sin verificar la firma por diseño (MVP) y lo valida el API Gateway, que no está en este repositorio.
- Entorno local con dobles: no se probó contra Asignaciones ni Vehículos reales, ni contra una instancia EC2.
- El escaneo activo recorrió 7 URLs del contrato; no cubre la publicación de eventos hacia SNS/SQS, que no expone HTTP.
- La ruta de Vehículos (`/vehicles/{id}`) y los estados de Asignaciones siguen por confirmar con G7 y G2.
- No hay hallazgos de servicios de AWS, por lo que no aplica el reporte a AWS Security en 24 horas.

## 7. Cómo repetir

```bash
docker compose -f docker-compose.yml -f security/docker-compose.security.yml up -d --build
chmod a+w security/zap
docker run --rm -v "$(pwd)/security/zap:/zap/wrk/:rw" ghcr.io/zaproxy/zaproxy:stable \
  zap-api-scan.py -t http://host.docker.internal:3000/docs-json -f openapi \
  -J api-active-report.json -r api-active-report.html
docker compose -f docker-compose.yml -f security/docker-compose.security.yml down -v
```
