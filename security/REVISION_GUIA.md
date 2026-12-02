# Revisión de la guía de pruebas de seguridad ZAP + Strix

Guía revisada: `docs/Seguridad/GUIA_PRUEBAS_SEGURIDAD_ZAP_STRIX.md` (v1.0, 29/11/2026).
Código contrastado: `develop` (2286aec) más las HU_03, HU_05 y HU_06 de la rama `feature/hu-03-05-06-security-testing`.
Fecha de la revisión: 02/12/2026. Actualizada tras ejecutar ZAP y Strix el mismo día (ver `INFORME_ZAP.md` e `INFORME_STRIX.md`).

La guía no se modificó. Este documento reúne lo que coincide con el código, lo que hay que corregir y lo que conviene esperar de los escáneres.

## Cómo se verificó cada cosa
- **Código:** lectura de `main.ts`, `app.module.ts`, `docker-compose.yml`, `docker-compose.prod.yml`, `Dockerfile`, `package.json`, `env.validation.ts` y el contrato de Vehículos (G7) en su repositorio.
- **Sonda en proceso:** una prueba temporal con `supertest` sobre la aplicación real, con Prisma y los gateways simulados y sin red. No se ejecutó contra Docker, Postgres ni LocalStack: Docker no estaba disponible. La sonda se borró y no forma parte del repositorio.
- **Clientes reales contra los dobles:** los clientes HTTP compilados (`dist/`) contra `security/mocks/server.js`, con 200, 404, 500, id mal formado y servicio caído.
- **Documentación externa:** búsqueda web de las opciones de Strix y ZAP. No se ejecutó ninguna de las dos herramientas.

## 1. Lo que coincide con el código
| La guía dice | Estado |
|---|---|
| NestJS en el puerto 3000 | Coincide (`PORT`, por defecto 3000) |
| Swagger en `/docs` y contrato en `/docs-json` | Coincide en `main.ts`; se sirve solo si `SWAGGER_ENABLED=true` (por defecto `true`) |
| `POST /incidents`, `GET /incidents/{id}` y `GET /incidents`, más `/health` y `/metrics` | Coincide **en esta rama**. En `develop` los dos `GET` respondían 501 (HU_05 y HU_06 sin implementar) |
| `docker compose` con app, Postgres, migrate y LocalStack | Coincide (`docker-compose.yml`) |
| `ValidationPipe` con `whitelist: true` | Coincide (`app.module.ts`). No usa `forbidNonWhitelisted`: los campos extra se descartan en silencio, no dan 400 |
| No existen `PUT`, `PATCH` ni `DELETE` sobre `/incidents` | Verificado con la sonda para `PUT` y `DELETE`: responden 404 `not_found` (no 405) |

## 2. Correcciones y huecos de la guía
1. **Faltan las dependencias del servicio.** El compose no define `ASSIGNMENTS_BASE_URL` ni `VEHICLES_BASE_URL`. Con `NODE_ENV=development` la validación del entorno no los exige, y un `POST /incidents` válido falla con 500 al leer la variable. ZAP y Strix no llegarían nunca a los caminos 201, 404 y 409. **Solución incluida:** `security/mocks/server.js` y `security/docker-compose.security.yml`.
2. **Strix envía el código a un proveedor de LLM.** Con `--target ./` va todo el directorio, incluido el `.env` local, que puede tener credenciales de la base de datos de QA. La guía no lo advierte. Ejecutarlo desde un worktree limpio (`git worktree add --detach`), que no copia archivos ignorados, y comprobar que no hay `.env`. Revisar además los términos de la capa gratuita del proveedor, porque algunas pueden usar los datos para entrenar.
3. **`git add -A && git commit` de "snapshot".** Barre cambios ajenos (por ejemplo el `.gitignore` local) y choca con las reglas del repositorio. Usar rutas explícitas, o simplemente exigir un árbol limpio con `git status`.
4. **`--network host` no sirve con Docker Desktop sobre WSL2.** La guía solo menciona Mac y Windows. En este equipo se usa `host.docker.internal`. En Linux nativo hace falta `--add-host=host.docker.internal:host-gateway`.
5. **Permisos del directorio de salida de ZAP.** El contenedor escribe como otro usuario; el directorio montado debe permitirlo (`chmod a+w security/zap`). Verificar con la documentación de la imagen.
6. **Opciones de Strix.** Las fuentes no coinciden en el nombre del tope de gasto (`--max-budget` o `--max-budget-usd`); confirmar con `strix --help`. En modo headless el código de salida `2` significa "se encontraron vulnerabilidades", dato importante si se usa como compuerta de CI.
7. **Opciones de ZAP: confirmadas** con `zap-api-scan.py -h` y `zap-baseline.py -h` en ZAP 2.17.1: `-S` (modo seguro), `-g`, `-c`, `-O` (sobrescribir el host del OpenAPI), `-J`, `-r`, `-I` y `-z` existen y se ejecutaron. Strix 1.8.0: el tope de gasto es `--max-budget USD` (alias `--max-budget-usd`), confirmado con `strix --help` y ejecutado.
8. **Autenticidad y limitación de peticiones dependen del API Gateway**, que no está en este repositorio. Hay que documentarlas como "mitigadas en el perímetro" y no como probadas.
9. **`strix_runs/` y los reportes pueden contener pruebas de concepto.** No se versionan (`security/.gitignore`); se copia solo lo curado al reporte.
10. **La guía pide `scope.md` en `security/`.** Quedó escrito en esta rama y debe aprobarlo el equipo antes de la primera corrida.

## 3. Qué esperar de los escáneres
Estado de cada hipótesis. "Verificado" significa observado con la sonda en proceso; "inferido" es lectura de código sin ejecutar.

| # | Hipótesis | Estado | Evidencia |
|---|---|---|---|
| 1 | Cabecera `X-Powered-By: Express` expuesta | **Verificado** | Presente en `/health`, en errores 404 y en respuestas de negocio |
| 2 | Faltan cabeceras de seguridad (`X-Content-Type-Options`, `Strict-Transport-Security`, `Content-Security-Policy`, `X-Frame-Options`) | **Verificado** | Ausentes en las respuestas observadas. No hay `helmet` en `package.json` |
| 3 | CORS permisivo | **No aplica** | Sin cabeceras CORS; un `OPTIONS` con `Origin` ajeno responde 404 |
| 4 | `PUT`/`DELETE` sobre un incidente | **Verificado, cumple ADR-11** | 404 `not_found`; un escáner puede pedir 405 |
| 5 | Cuerpos muy grandes | **Verificado, cumple** | 200 KB responde 413 `request_error` |
| 6 | `X-Correlation-Id` sin límite de longitud | **Confirmado con Postgres real** | 100 caracteres en un POST dan 500 (con un UUID, 201): `outbox_events.correlation_id` es `VARCHAR(64)`. Ver `INFORME_ZAP.md` H8 |
| 7 | `/metrics` y `/health` sin autenticación | **Verificado** | `/metrics` responde 200 sin credenciales. Se espera que los proteja el security group |
| 8 | Swagger expuesto | **Inferido** | `SWAGGER_ENABLED` vale `true` por defecto; el `docker-compose.prod.yml` usa un `.env` externo que no está en el repositorio. No se probó `/docs` en la sonda |
| 9 | `page` muy grande provoca 500 | **Confirmado (con un umbral)** | Con Postgres real: 200 hasta `page × size` ≈ 9,22 × 10¹⁸ y 500 por encima (`page=9300000000000000000&size=1`). Con `page=9007199254740993` devuelve registros en vez de una página vacía. Una primera prueba, que no llegó a ese rango, lo dio por refutado; Strix lo corrigió (H11) |
| 10 | El payload del JWT no se verifica | **Por diseño** | `JwtPayloadMiddleware` solo decodifica (MVP). El `sub` llega al log |
| 11 | `description` sin sanear | **Confirmado** | Se guarda tal cual (HTML, SQL) y viaja en el evento. Además un NUL (`\u0000`) o un sustituto suelto provocan 500 (H7 del informe). El riesgo de renderizado está en el consumidor |
| 12 | `GET /incidents/{id}` y `GET /incidents` sin control de acceso | **Por diseño (MVP)** | Cualquier token válido accede; la regla "el conductor solo ve los propios" es de la fase 2 |

## 4. Comportamiento de las dependencias (para interpretar resultados)
Verificado con los clientes reales contra `security/mocks/server.js`:

| Caso | Resultado del servicio |
|---|---|
| Asignaciones 200 `in_progress` | continúa |
| Asignaciones 404 | `null` → 404 `assignment_not_found` |
| Asignación en otro estado | 409 `assignment_not_in_progress` |
| Vehículos 200 | continúa (no valida el estado) |
| Vehículos 404 con `VEHICLE_NOT_FOUND` | `null` → 404 `vehicle_not_found` |
| `vehicle_id` que no es UUID | 503 sin llamar a Vehículos |
| Ruta equivocada de Vehículos (500 en el doble) | 503 `dependency_unavailable`, no un falso "no existe" |
| Servicio caído | 503 `dependency_unavailable` |

El comportamiento del doble de Vehículos se basa en la lectura del código de G7; el 500 por ruta desconocida es inferido y debe confirmarse con una instancia real.

## 5. Pendiente para ejecutar la guía
- ~~Probar `security/docker-compose.security.yml`~~: **ejecutado el 02/12/2026** con Docker Desktop; el stack levanta, el POST llega a 201 y el evento llega a SQS. Resultados de ZAP en `INFORME_ZAP.md`.
- Decidir modelo, API key con límite de gasto y tope de presupuesto para Strix.
- Aprobación del equipo del alcance (`scope.md`).
- Confirmar con G2 los nombres de estado de la asignación y con G7 la ruta y la URL del servicio.
- La corrección de hallazgos (guía, paso 10) va en una rama aparte, un commit por hallazgo.
