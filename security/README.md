# Pruebas de seguridad · ZAP y Strix

Material para ejecutar la guía `GUIA_PRUEBAS_SEGURIDAD_ZAP_STRIX.md` sobre el servicio tal como está en esta rama. Antes de empezar lee `scope.md` (alcance) y `REVISION_GUIA.md` (correcciones a la guía). Todo corre en local con datos ficticios.

| Archivo | Para qué |
|---|---|
| `scope.md` | Alcance por escrito que debe aprobar el equipo |
| `REVISION_GUIA.md` | Qué de la guía coincide con el código, qué se corrige y qué hallazgos esperar |
| `docker-compose.security.yml` | Añade los dobles de Asignaciones y Vehículos y apunta la app a ellos |
| `mocks/server.js` | Los dobles (sin dependencias, solo `GET`, datos ficticios) |
| `strix/instruction.md` | Archivo de alcance para Strix |
| `zap/` | Aquí quedan los reportes de ZAP |
| `strix/results/` | Resultados curados de la corrida de Strix |
| `INFORME_ZAP.md`, `INFORME_STRIX.md` | Informes de cada herramienta con hallazgos, evidencia y correcciones |

## 0. Requisitos
- Docker Desktop encendido, con la integración WSL activa. Comprobar con `docker info`.
- Para Strix: la herramienta instalada, una API key de LLM **con límite de gasto** y la decisión del equipo sobre el modelo.

## 1. Levantar el servicio con los dobles
Desde la raíz del repositorio:

```bash
docker compose -f docker-compose.yml -f security/docker-compose.security.yml up -d --build
curl -s http://localhost:3000/health
```

Prueba de humo del camino feliz (debe responder 201 con `Location`):

```bash
curl -i -X POST http://localhost:3000/incidents \
  -H 'Content-Type: application/json' \
  -H 'X-Correlation-Id: 6f1c2b7e-3d4a-4b5c-9d6e-7f8a9b0c1d2e' \
  -d '{"assignment_id":"0b9e5d2a-7c41-4f3e-8a6d-1e2f3a4b5c6d","severity":"severe","description":"Prueba local","reported_at":"2026-10-27T09:29:55-05:00"}'
```

Otros IDs de prueba: `1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f` (409), `2d3e4f5a-6b7c-4d8e-9fa0-1b2c3d4e5f60` (404 `vehicle_not_found`). Ver `strix/instruction.md`.

## 2. ZAP (gratuito)
Con Docker Desktop sobre WSL2 se usa `host.docker.internal`, no `--network host` (en Linux nativo añade `--add-host=host.docker.internal:host-gateway`). El directorio de salida debe poder escribirlo el usuario del contenedor.

```bash
chmod a+w security/zap

# Baseline (pasivo), siempre primero
docker run --rm -v "$(pwd)/security/zap:/zap/wrk/:rw" ghcr.io/zaproxy/zaproxy:stable \
  zap-baseline.py -t http://host.docker.internal:3000 \
  -J baseline-report.json -r baseline-report.html

# API scan en modo seguro sobre el contrato OpenAPI
docker run --rm -v "$(pwd)/security/zap:/zap/wrk/:rw" ghcr.io/zaproxy/zaproxy:stable \
  zap-api-scan.py -t http://host.docker.internal:3000/docs-json -f openapi -S \
  -J api-safe-report.json -r api-safe-report.html
```

Antes de apoyarte en `-S`, `-g`, `-c` u `-O`, confirma que existen en la imagen que descargaste:
`docker run --rm ghcr.io/zaproxy/zaproxy:stable zap-api-scan.py -h`.
Si el API scan solo recorre `localhost`, el contrato no declara `servers`: revisa la opción para sobrescribir el host.

El escaneo activo completo (sin `-S`) solo contra este entorno local.

## 3. Strix (cuesta dinero: tokens del LLM)
Strix envía el código del directorio objetivo a un proveedor de LLM. **No lo corras desde tu copia de trabajo**: ahí está tu `.env` con credenciales. Usa un worktree limpio, que no copia archivos ignorados por git:

```bash
git worktree add --detach ../grupo_05_incidentes-security-scan HEAD
cd ../grupo_05_incidentes-security-scan
ls -a | grep -c '^\.env$'   # debe imprimir 0

export STRIX_LLM="<modelo en formato LiteLLM>"
export LLM_API_KEY="<key con límite de gasto>"   # nunca al repositorio
strix --help | grep -i budget                    # el flag es --max-budget o --max-budget-usd según la versión

strix -n --target ./ --scan-mode quick \
  --instruction-file ./security/strix/instruction.md \
  --max-budget 5
```

Para Strix en modo headless, el código de salida `2` significa que encontró vulnerabilidades. Si el tope de presupuesto se agota puede cerrar la corrida con código `0`: revisa en el reporte que el estado sea "completed". Los resultados quedan en `strix_runs/`, que no se versiona; copia a `security/` solo lo que quieras adjuntar al reporte.

Al terminar: `cd - && git worktree remove ../grupo_05_incidentes-security-scan`.

## 4. Consolidar hallazgos
Cada hallazgo se reproduce (petición `curl` o captura) antes de clasificarlo. Plantilla:

| ID | Hallazgo | Microservicio | Detectado por (ZAP / Strix / ambos) | Severidad | ¿Reproducido? (evidencia) | Corrección aplicada (commit) | Estado (corregido / pendiente / falso positivo) | Resultado de la 2.ª ejecución |
|----|----------|---------------|--------------------------------------|-----------|---------------------------|------------------------------|--------------------------------------------------|-------------------------------|
| 1 | | incident | | | | | | |

Las correcciones van en una rama aparte, un commit por hallazgo, y se vuelve a correr ZAP y Strix para comparar. Los controles que corresponden al API Gateway (401, 429) se documentan como mitigados en el perímetro.

## 5. Apagar
```bash
docker compose -f docker-compose.yml -f security/docker-compose.security.yml down -v
```
