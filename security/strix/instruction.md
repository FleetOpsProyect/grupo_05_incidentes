# Alcance de la prueba — Microservicio de Incidentes (Grupo 5)

## Objetivo
- El código de este repositorio (microservicio NestJS de Incidentes).
- Entorno dinámico permitido: solo `http://localhost:3000` (docker compose local con `security/docker-compose.security.yml`).

## Prohibido
- Cualquier prueba contra AWS, EC2, API Gateway, SNS/SQS reales o recursos de otros grupos.
- DoS, inundación de peticiones o de protocolos.
- Leer, copiar o enviar archivos `.env`, credenciales o claves. Los datos de prueba son ficticios.
- Modificar el código fuente: solo se reportan hallazgos.

## Endpoints en alcance
- `POST /incidents`, `GET /incidents/{id}`, `GET /incidents`, `GET /health`, `GET /metrics`, `GET /docs-json`.
- No existen `PUT`, `PATCH` ni `DELETE` sobre incidentes: el registro es inmutable (ADR-11).

## Datos de prueba (servidores simulados de Asignaciones y Vehículos)
- Asignación en curso, vehículo existente: `assignment_id = 0b9e5d2a-7c41-4f3e-8a6d-1e2f3a4b5c6d`.
- Asignación terminada (debe dar 409 `assignment_not_in_progress`): `1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f`.
- Asignación en curso con vehículo inexistente (debe dar 404 `vehicle_not_found`): `2d3e4f5a-6b7c-4d8e-9fa0-1b2c3d4e5f60`.
- Cualquier otro UUID de asignación: 404 `assignment_not_found`.

## Enfoque: lógica de negocio del dominio
1. `vehicle_id` y `driver_id` se toman de la asignación, no del body: lo que envíe el cliente se descarta (`whitelist`).
2. No deben existir `PUT`, `PATCH` ni `DELETE` sobre `/incidents`.
3. Validación de entrada: `severity` solo `minor` o `severe`; `description` de 1 a 2000 caracteres; `reported_at` ISO 8601 con offset y no futura (tolerancia configurable).
4. Manejo de dependencias: asignación inexistente (404), no `in_progress` (409), vehículo inexistente (404), dependencias caídas (503).
5. Listado: `size` máximo 100, `page` no negativa, rango de fechas coherente; el `summary` no debe filtrar datos de otros filtros.
6. Respuestas de error sin trazas ni detalles internos (`internal_error`).
7. Cabeceras, fugas de información (versión, `X-Powered-By`), Swagger y `/metrics` expuestos sin autenticación.
8. `X-Correlation-Id` sin límite de longitud y su efecto en la base de datos y en los logs.
9. Inyección SQL (Prisma parametrizado), inyección de cabeceras y de logs, y contenido de `description` reenviado en el evento.

## Fuera de la lógica de este servicio
La autenticación (401) y la limitación de peticiones (429) las resuelve el API Gateway. El servicio decodifica el payload del JWT sin verificar la firma por diseño (MVP). No se reportan como vulnerabilidad del servicio; se documentan como controles del perímetro.
