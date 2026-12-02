# Alcance de las pruebas de seguridad · Incidentes (Grupo 5)

Documento de alcance previo a ejecutar ZAP y Strix. Base: guía `GUIA_PRUEBAS_SEGURIDAD_ZAP_STRIX.md` (sección 2) y la política de pruebas de penetración de AWS (https://aws.amazon.com/es/security/penetration-testing/). Debe aprobarlo el equipo antes de la primera corrida.

## Objetivo
Microservicio de Incidentes (Grupo 5), recursos propios del equipo, con los endpoints:

| Método y ruta | HU |
|---|---|
| `POST /incidents` | HU_FLEETOPS_INC_01, 02 y 03 (validación de asignación y de vehículo) |
| `GET /incidents/{id}` | HU_FLEETOPS_INC_05 |
| `GET /incidents` | HU_FLEETOPS_INC_06 |
| `GET /health`, `GET /metrics` | operativos |
| `GET /docs`, `GET /docs-json` | Swagger, si `SWAGGER_ENABLED=true` |

La publicación de eventos (HU_FLEETOPS_INC_04) corre contra LocalStack, nunca contra AWS.

## Entorno permitido
- **Primario:** local con `docker compose` y el override `security/docker-compose.security.yml`. App en `http://localhost:3000`, Postgres y LocalStack locales, Asignaciones y Vehículos simulados por `security/mocks/server.js`. Datos y usuarios ficticios.
- **Secundario (solo si el profesor lo exige):** una instancia EC2 propia del equipo, únicamente ZAP baseline (pasivo) y, si acaso, API scan con `-S`, respetando los límites de peticiones de AWS.

## Fuera de alcance
- Cualquier recurso de otro grupo: servicios reales de Asignaciones (G2), Vehículos (G7), Mantenimiento u otros.
- La base de datos de pruebas compartida y la de QA. No se apunta ninguna herramienta a ellas.
- DoS, inundación de peticiones o de protocolos, secuestro de S3 o DNS, C2.
- Pruebas salientes desde API Gateway.
- El API Gateway y Cognito: se documentan como controles del perímetro, no se prueban desde este repositorio.

## Herramientas
- ZAP `baseline` y `api-scan` en modo seguro. El escaneo activo completo solo contra el entorno local.
- Strix en modo `quick`, con tope de presupuesto y con el archivo `security/strix/instruction.md`.

## Reglas de ejecución
1. Datos ficticios y credenciales de prueba únicamente.
2. Strix se ejecuta desde un worktree limpio, sin `.env` ni archivos con credenciales (envía el código a un proveedor de LLM).
3. Antes de cada herramienta se comprueba que el modo elegido no inunda el servicio.
4. Las vulnerabilidades de servicios de AWS se reportan a AWS Security dentro de las 24 h siguientes; las de nuestro código se corrigen en una rama de corrección.
5. Los reportes de ZAP se guardan en `security/zap/`. La salida de Strix (`strix_runs/`) no se versiona.
