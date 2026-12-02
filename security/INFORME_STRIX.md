# Informe de pruebas de seguridad con Strix · Incidentes (Grupo 5)

**Fecha:** 02/12/2026 · **Herramienta:** Strix 1.8.0 (agentes de IA en un sandbox Docker) · **Modelo:** `anthropic/claude-haiku-5-5`, esfuerzo de razonamiento `medium` · **Modo:** `quick`, alcance `full`.
**Código:** rama `feature/hu-03-05-06-security-testing` (1279b84), con HU_01 a HU_06, analizada desde un worktree limpio.
**Entorno dinámico:** local, `docker compose` con `security/docker-compose.security.yml` (app, Postgres, LocalStack y dobles de Asignaciones y Vehículos). Datos ficticios. No se tocó AWS, EC2 ni servicios de otros grupos.
Los resultados crudos curados están en `security/strix/results/`. Este informe se complementa con `INFORME_ZAP.md`.

## 1. Resumen

- **Estado de la corrida: completada** (no se agotó el presupuesto). 244 peticiones al modelo, **3,02 USD** de un tope de 5 USD, 9 agentes (8 completados y 1 fallido, ver sección 2).
- Strix reporta **1 vulnerabilidad de severidad media** (CWE-639, CVSS 5.3): `POST /incidents` no vincula al llamador con el conductor de la asignación. Se **reprodujo**. Es una **limitación documentada del MVP** (roles y 403 quedan para la fase 2), no una regresión.
- Strix además confirmó por su cuenta los problemas de robustez que ya habían salido en ZAP y en la revisión manual: 500 con un `X-Correlation-Id` largo, con `page` enorme y con NUL o sustitutos sueltos en `description`.
- Descartó inyección SQL, inyección de cabeceras, asignación masiva y fallos de validación de enums, longitudes y fechas futuras.
- Código de salida del proceso: **2** (hay hallazgos). No significa que Strix fallara.

## 2. Qué se ejecutó

```bash
STRIX_REASONING_EFFORT=medium strix -n --target ./ --target http://localhost:3000 \
  --scan-mode quick --scope-mode full \
  --instruction-file security/strix/instruction.md --max-budget 5 --max-turns 100
```

| Dato | Valor |
|---|---|
| Versión / modelo | Strix 1.8.0 · `claude-haiku-5-5` · razonamiento `medium` |
| Objetivos | el código del worktree y `http://localhost:3000` (Strix lo reescribe a `host.docker.internal` dentro del sandbox) |
| Tope de gasto / turnos | 5 USD / 100 por agente |
| Costo y volumen | 3,02 USD · 244 peticiones · 32,5 M tokens de entrada (30,7 M en caché) · 152 mil de salida |
| Duración | de 15:01 a 15:29 (hora local), en dos tramos |
| Agentes | Dynamic Recon Mapper, Source Mapper v2, Incident Creation Logic, Incident Read and Authz, Headers Logging and Dependency, Object Ownership BOLA y Coverage Closure Validator: completados · Threat Model and Source Mapper: **fallido** |

**Incidencias de la corrida (para interpretar el resultado):**
1. El primer tramo se interrumpió a los 10 minutos: la cuenta de Anthropic se quedó sin saldo («credit balance is too low»). Se detuvo la corrida de forma ordenada y se **reanudó con otra cuenta** con `--resume`. El costo acumulado incluye ambos tramos.
2. El agente «Threat Model and Source Mapper» falló porque Anthropic rechazó una de sus peticiones («reverse engineering or duplicating model outputs»), probablemente un falso positivo de su filtro. Sus tareas las cubrieron los demás agentes de mapeo, pero **no se reintentó**.
3. Strix no ejecutó `trivy` ni `trufflehog` sobre todo el repositorio (limitación de herramientas del sandbox, según su propio reporte). No hubo análisis de dependencias ni de secretos.

**Archivos retirados del worktree** antes de la corrida, para que Strix no viera los resultados de ZAP y la comparación sea independiente: `security/INFORME_ZAP.md`, `security/REVISION_GUIA.md` y `security/zap/*`. Tampoco había `.env` en el worktree.

**Qué se envió al proveedor (Anthropic):** el código versionado del repositorio, sin `.env` y sin esos reportes. La clave no aparece en los reportes ni en los logs de la corrida; Strix guardó una copia en `~/.strix/cli-config.json` (permisos 600, fuera del repo), que se borró al terminar.

## 3. Hallazgo confirmado por Strix

### vuln-0001 · `POST /incidents` no está ligado al conductor de la asignación
- **Severidad:** media (CWE-639, CVSS 5.3 según Strix). **Confianza de Strix:** media.
- **Qué pasa:** el servicio decodifica `custom:driver_id` del JWT, pero nadie lo compara con el `driver_id` de la asignación. `AssignmentInProgressValidator` copia el conductor de la asignación al evento y descarta la comparación. Con cualquier identidad, con un token mal formado o **sin** `Authorization`, un POST válido responde 201.
- **Reproducido (02/12/2026):** token sin firma con un conductor ajeno → 201; sin cabecera → 201; `Bearer no-es-un-jwt` → 201. Un incidente `severe` creado con la identidad ajena emitió `severe_incident_reported_event` con el `driver_id` y el `vehicle_id` **de la asignación**, no los del llamador.
- **Contraevidencia (la reconoce el propio Strix):** el MVP lo documenta. HU_01 dice que «cualquier token válido puede registrar y el servicio no responde 403 (los roles quedan para la fase 2)», y el catálogo de endpoints (`Ejemplo_patch.md`) añade «Fase 2: solo sobre su propia asignación (claim `custom:driver_id`)». La firma la valida el API Gateway. Además, la prueba del conductor «ajeno» depende del doble de Asignaciones; las pruebas sin token no dependen de él.
- **Impacto si el servicio fuera alcanzable sin Gateway:** cualquier llamador puede crear incidentes falsos sobre la asignación de otro conductor y dispararlos hacia los suscriptores; un `severe` activa el flujo correctivo (HU_04).
- **Corrección (de Strix y propia):** leer la identidad de un token verificado o del contexto verificado del Gateway, comparar con el `driver_id` de la asignación y responder 403 si no coincide; en producción, confirmar que el puerto 3000 solo se alcanza desde el Gateway (`docker-compose.prod.yml` publica `3000:3000`). Corresponde a la **fase 2**.
- **Ficha completa:** `security/strix/results/vulnerabilities/vuln-0001.md`.

## 4. Observaciones de Strix que no se archivaron como vulnerabilidad

Reproducidas el 02/12/2026 salvo donde se indica.

| Observación | Resultado de la reproducción |
|---|---|
| `X-Powered-By: Express` y falta de cabeceras de seguridad | Confirmado (también lo marcó ZAP) |
| Swagger (`/docs`, `/docs-json`) activo por defecto y `/metrics` sin autenticación | Confirmado: 200 sin credenciales |
| 500 con `X-Correlation-Id` de más de 64 caracteres | Confirmado: la columna `outbox_events.correlation_id` es `VARCHAR(64)` |
| 500 con NUL o sustitutos sueltos en `description` | Confirmado (también lo provocó ZAP) |
| 500 con valores de `page` enormes | Confirmado y **precisado**: devuelve 500 cuando `page × size` supera el máximo de un bigint de Postgres (≈ 9,22 × 10¹⁸). Ejemplos: `page=9300000000000000000&size=1` → 500, `page=9000000000000000000&size=1` → 200, `page=100000000000000000&size=100` → 500 |
| `reported_at` antiguo aceptado | Confirmado: `1990-01-01T00:00:00Z` → 201. El año `0001` da 400 y el `9999` da 422 (futuro). Decisión de negocio: ¿hace falta un límite inferior? |
| Lectura sin ámbito: `GET /incidents` y `GET /incidents/{id}` devuelven lo mismo a cualquier identidad | Por diseño del MVP; el incidente no guarda dueño (ADR-10) |
| El puerto 3000 se publica en `docker-compose.prod.yml` | Confirmado en el archivo; el control de red está fuera del repositorio |

**Descartado por Strix (probado y sin hallazgo):** inyección SQL (consultas parametrizadas; los metacaracteres se guardan literales), inyección CRLF en cabeceras (la rechaza el parser HTTP), asignación masiva de `vehicle_id` y `driver_id` (se descartan), validación del enum de `severity`, longitudes de `description`, tolerancia de fechas futuras, `size` máximo, rango de fechas invertido, métodos `PUT`, `PATCH` y `DELETE` (404), errores genéricos sin trazas y HTML almacenado devuelto como JSON.

## 5. ZAP y Strix, comparados

| Tema | ZAP | Strix | Reproducido manualmente |
|---|---|---|---|
| `X-Powered-By`, cabeceras de seguridad ausentes | Sí (Bajo) | Sí (observación) | Sí |
| 500 con NUL o sustitutos sueltos en `description` | Sí (provocado por un payload) | Sí | Sí |
| 500 con `X-Correlation-Id` mayor de 64 caracteres | No lo ejercita | Sí | Sí |
| 500 con `page × size` fuera de rango | No | Sí | Sí |
| Swagger y `/metrics` sin autenticación | Solo señala el timestamp de `/metrics` (falso positivo) | Sí | Sí |
| `POST /incidents` no ligado al conductor | No (ZAP no prueba autorización) | **Sí (Medio)** | Sí |
| `reported_at` sin límite inferior | No | **Sí** | Sí |
| Inyección SQL, XSS, traversal, comandos | Sin alertas | Sin hallazgos | Sin hallazgos |

**Coincidieron** (ambos): cabeceras, `X-Powered-By` y el 500 por caracteres inválidos en `description`. **Solo Strix** (más de lógica de negocio): la falta de vínculo con el conductor y el `reported_at` sin límite inferior, además de ordenar los 500 de `X-Correlation-Id` y `page`. **Solo ZAP:** el aviso de `Cross-Origin-Resource-Policy` y el de contenido en caché. Es la complementariedad que anticipa la guía: ZAP barre configuración, Strix razona sobre la lógica.

## 6. Correcciones recomendadas

Se suman a las de `INFORME_ZAP.md` (H1 a H12). Orden sugerido, un commit por hallazgo en una rama aparte:

1. **Antes de producción:** confirmar que el puerto 3000 no es alcanzable fuera del Gateway y del security group, y que el Gateway rechaza solicitudes sin token válido.
2. **Fase 2 (vuln-0001):** verificar la identidad y comparar con el `driver_id` de la asignación (403 si no coincide). Hoy es una limitación aceptada y documentada del MVP.
3. **Robustez (500 → 400):** acotar `X-Correlation-Id`, acotar `page` y `page × size`, y rechazar NUL y sustitutos sueltos en `description`.
4. **Decisión de negocio:** si `reported_at` necesita un límite inferior.
5. **Configuración:** quitar `X-Powered-By`, añadir cabeceras de seguridad, desactivar Swagger por defecto en producción y restringir `/metrics`.

Tras corregir, se repite ZAP y Strix y se compara con este informe.

## 7. Limitaciones

- Modelo económico (`claude-haiku-5-5`) con esfuerzo `medium` y modo `quick`: la profundidad es menor que en un modo `standard` o `deep`. Una corrida más cara podría encontrar más.
- Corrida en dos tramos y un agente fallido por un rechazo del proveedor.
- Sin análisis de dependencias ni de secretos (`trivy` y `trufflehog` no corrieron).
- Doble de Asignaciones y Vehículos: el «dueño» de la asignación sale del doble, no de un servicio real.
- Sin autenticación real: el servicio decodifica el JWT sin verificar la firma por diseño (MVP) y lo valida el API Gateway, que no está en este repositorio.
- Entorno local: no se probó una instancia EC2 ni el Gateway.
- No hay hallazgos de servicios de AWS, por lo que no aplica el reporte a AWS Security en 24 horas.
- El costo se mide con la tabla de precios de LiteLLM; el gasto facturado por el proveedor puede diferir.
