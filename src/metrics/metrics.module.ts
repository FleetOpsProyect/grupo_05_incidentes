import { Controller, Get, Module, Res } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  makeCounterProvider,
  makeGaugeProvider,
  makeHistogramProvider,
  PrometheusController,
  PrometheusModule,
} from '@willsoto/nestjs-prometheus';
import type { Response } from 'express';
import { INCIDENT_METRICS } from '../incidents/application/ports/incident-metrics.port';
import {
  HTTP_DURATION_BUCKETS,
  HTTP_DURATION_METRIC,
  HTTP_REQUESTS_METRIC,
  HttpMetricsInterceptor,
} from './http-metrics.interceptor';
import {
  CIRCUIT_BREAKER_STATE_METRIC,
  EVENTS_FAILED_METRIC,
  EVENTS_PUBLISHED_METRIC,
  INCIDENTS_REGISTERED_METRIC,
  OUTBOX_PENDING_METRIC,
  PrometheusIncidentMetrics,
} from './prometheus-incident-metrics';

const HTTP_LABELS = ['method', 'route', 'status_code'];

// Controlador propio solo para que /metrics aparezca documentado en Swagger.
@ApiTags('metrics')
@Controller()
export class MetricsController extends PrometheusController {
  @Get()
  @ApiOperation({ summary: 'Métricas en formato Prometheus' })
  @ApiResponse({ status: 200, description: 'Texto en formato Prometheus' })
  index(@Res({ passthrough: true }) response: Response) {
    return super.index(response);
  }
}

@Module({
  imports: [
    PrometheusModule.register({
      path: '/metrics',
      defaultMetrics: { enabled: true },
      controller: MetricsController,
    }),
  ],
  providers: [
    makeHistogramProvider({
      name: HTTP_DURATION_METRIC,
      help: 'Duración de las peticiones HTTP en segundos',
      labelNames: HTTP_LABELS,
      buckets: HTTP_DURATION_BUCKETS,
    }),
    makeCounterProvider({
      name: HTTP_REQUESTS_METRIC,
      help: 'Peticiones HTTP atendidas, por método, ruta y código de respuesta',
      labelNames: HTTP_LABELS,
    }),
    makeCounterProvider({
      name: INCIDENTS_REGISTERED_METRIC,
      help: 'Incidentes registrados, por severidad',
      labelNames: ['severity'],
    }),
    makeCounterProvider({
      name: EVENTS_PUBLISHED_METRIC,
      help: 'Eventos publicados en SNS, por tipo de evento',
      labelNames: ['event_type'],
    }),
    makeCounterProvider({
      name: EVENTS_FAILED_METRIC,
      help: 'Intentos fallidos de publicación en SNS, por tipo de evento',
      labelNames: ['event_type'],
    }),
    makeGaugeProvider({
      name: OUTBOX_PENDING_METRIC,
      help: 'Eventos pendientes de publicar en outbox_events',
    }),
    makeGaugeProvider({
      name: CIRCUIT_BREAKER_STATE_METRIC,
      help: 'Estado del circuit breaker por dependencia (0 = cerrado, 1 = medio abierto, 2 = abierto)',
      labelNames: ['dependency'],
    }),
    { provide: APP_INTERCEPTOR, useClass: HttpMetricsInterceptor },
    { provide: INCIDENT_METRICS, useClass: PrometheusIncidentMetrics },
  ],
  exports: [INCIDENT_METRICS],
})
export class MetricsModule {}
