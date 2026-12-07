# Monitoreo: Prometheus, node_exporter y Grafana

Cubre el criterio 6 de HU_FLEETOPS_INC_09: Prometheus recolecta `GET /metrics` del servicio y `node_exporter` de la EC2; Grafana muestra el dashboard y las alertas.

| Componente | Imagen | Puerto | Acceso |
|---|---|---|---|
| Prometheus | `prom/prometheus:v3.16.0` | 9090 | Solo `localhost` de la EC2 |
| node_exporter | `prom/node-exporter:v1.13.1` | 9100 | Red del host; no se abre en el security group |
| Grafana | `grafana/grafana:13.3.2` | 3001 | Abrir en el security group solo a las IP del equipo |

Prometheus guarda 7 días de datos. Los tres contenedores suman un límite de 832 MB de memoria. Grafana 13 necesita 512 MB: con 256 MB no termina de arrancar.

## Archivos

```
monitoring/
├── docker-compose.monitoring.yml
├── prometheus/prometheus.yml               · qué recolecta y cada cuánto (15 s)
├── prometheus/rules/incident.rules.yml     · 10 alertas (servicio y EC2)
└── grafana/
    ├── provisioning/datasources/           · datasource Prometheus (uid: prometheus)
    ├── provisioning/dashboards/            · carga los JSON de dashboards/
    └── dashboards/fleetops-incident.json   · dashboard "FleetOps · Incidentes (G5)"
```

## Despliegue en la EC2

1. Copiar la carpeta al servidor, desde la raíz del repo:

   ```bash
   scp -i <llave.pem> -r monitoring ubuntu@<ELASTIC_IP>:/opt/fleetops-incident/
   ```

2. En la EC2, crear el `.env` de Grafana (no va al repo):

   ```bash
   cd /opt/fleetops-incident/monitoring
   printf 'GRAFANA_ADMIN_USER=admin\nGRAFANA_ADMIN_PASSWORD=%s\n' "$(openssl rand -hex 16)" > .env
   chmod 600 .env && cat .env
   ```

3. Levantar el stack:

   ```bash
   docker compose -f docker-compose.monitoring.yml up -d
   docker compose -f docker-compose.monitoring.yml ps
   ```

4. Comprobar que Prometheus recolecta los dos destinos (ambos deben decir `"health":"up"`):

   ```bash
   curl -s localhost:9090/api/v1/targets | grep -o '"job":"[a-z-]*"\|"health":"[a-z]*"'
   ```

5. Abrir el puerto 3001 en el security group, con origen las IP del equipo, y entrar a `http://<ELASTIC_IP>:3001` con el usuario y la contraseña del `.env`. El dashboard está en **Dashboards → FleetOps**.

Para ver Prometheus sin abrir su puerto: `ssh -i <llave.pem> -L 9090:localhost:9090 ubuntu@<ELASTIC_IP>` y luego `http://localhost:9090`.

## Alertas

Las evalúa Prometheus (`prometheus/rules/incident.rules.yml`). Se ven en el panel **Alertas activas** del dashboard y en **Alerting → Alert rules** de Grafana, como reglas del datasource.

| Alerta | Condición | Severidad |
|---|---|---|
| `IncidentServiceDown` | `/metrics` sin respuesta 1 min | critical |
| `IncidentHighErrorRate` | más del 5 % de respuestas 5xx durante 5 min | critical |
| `IncidentPostLatencyHigh` | p95 de `POST /incidents` > 500 ms (meta del DAS) | warning |
| `IncidentGetByIdLatencyHigh` | p95 de `GET /incidents/{id}` > 200 ms (meta del DAS) | warning |
| `IncidentOutboxBacklog` | eventos pendientes en el outbox durante 5 min | warning |
| `IncidentEventPublishFailing` | intentos fallidos de publicación en SNS durante 5 min | warning |
| `IncidentCircuitBreakerOpen` | breaker abierto hacia una dependencia 1 min | critical |
| `HostHighCpu` | CPU > 85 % durante 10 min | warning |
| `HostHighMemory` | memoria > 90 % durante 5 min | warning |
| `HostDiskSpaceLow` | menos del 15 % de disco libre | warning |

No hay Alertmanager ni canal de notificación: las alertas se muestran, no se envían. Para probar una, detener el servicio (`docker compose -f ../docker-compose.prod.yml stop app`) y esperar 1 minuto a `IncidentServiceDown`.

## Cambios posteriores

- Reglas o `prometheus.yml`: copiar el archivo y `docker compose -f docker-compose.monitoring.yml restart prometheus`.
- Dashboard: editar el JSON en el repo y copiarlo; Grafana lo recarga solo. No se puede guardar desde la interfaz (`allowUiUpdates: false`), para que el repo sea la única fuente.

## Pendiente de seguridad (criterio 3)

`/metrics` no pide autenticación y hoy el puerto 3000 de la EC2 está abierto a Internet para revisar Swagger, así que las métricas son públicas. Prometheus llega al servicio por la red interna del host y no necesita ese puerto abierto. Cuando exista el API Gateway, el puerto 3000 debe quedar restringido en el security group a su origen y a los grupos de FleetOps.
