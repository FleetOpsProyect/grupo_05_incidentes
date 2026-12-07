import { Injectable, Logger } from '@nestjs/common';
import { Counter, Gauge } from '@prometheus-io/client';
import { InjectMetric } from '@willsoto/nestjs-prometheus';
import {
  CircuitBreakerState,
  DependencyName,
  IncidentMetrics,
} from '../incidents/application/ports/incident-metrics.port';
import { Severity } from '../incidents/domain/severity';

export const INCIDENTS_REGISTERED_METRIC = 'incidents_registered_total';
export const EVENTS_PUBLISHED_METRIC = 'events_published_total';
export const EVENTS_FAILED_METRIC = 'events_failed_total';
export const OUTBOX_PENDING_METRIC = 'outbox_pending_events';
export const CIRCUIT_BREAKER_STATE_METRIC = 'circuit_breaker_state';

// Valores acordados en el backlog v1.3 (criterio 2 de HU_FLEETOPS_INC_09).
export const CIRCUIT_BREAKER_STATE_VALUE: Record<CircuitBreakerState, number> =
  {
    closed: 0,
    half_open: 1,
    open: 2,
  };

const DEPENDENCIES: DependencyName[] = ['assignments', 'vehicles'];

// Adaptador de IncidentMetrics sobre Prometheus. Ningún método lanza: si el registro de una
// métrica falla, se deja el error en el log y el servicio sigue atendiendo (criterio 5).
@Injectable()
export class PrometheusIncidentMetrics implements IncidentMetrics {
  private readonly logger = new Logger(PrometheusIncidentMetrics.name);

  constructor(
    @InjectMetric(INCIDENTS_REGISTERED_METRIC)
    private readonly incidentsRegistered: Counter<'severity'>,
    @InjectMetric(EVENTS_PUBLISHED_METRIC)
    private readonly eventsPublished: Counter<'event_type'>,
    @InjectMetric(EVENTS_FAILED_METRIC)
    private readonly eventsFailed: Counter<'event_type'>,
    @InjectMetric(OUTBOX_PENDING_METRIC)
    private readonly outboxPending: Gauge,
    @InjectMetric(CIRCUIT_BREAKER_STATE_METRIC)
    private readonly circuitBreakerState: Gauge<'dependency'>,
  ) {
    // La serie existe desde el arranque: sin esto, Grafana no muestra nada hasta el primer cambio.
    for (const dependency of DEPENDENCIES) {
      this.setCircuitBreakerState(dependency, 'closed');
    }
  }

  incidentRegistered(severity: Severity): void {
    this.record(INCIDENTS_REGISTERED_METRIC, () =>
      this.incidentsRegistered.inc({ severity }),
    );
  }

  eventPublished(eventType: string): void {
    this.record(EVENTS_PUBLISHED_METRIC, () =>
      this.eventsPublished.inc({ event_type: eventType }),
    );
  }

  eventFailed(eventType: string): void {
    this.record(EVENTS_FAILED_METRIC, () =>
      this.eventsFailed.inc({ event_type: eventType }),
    );
  }

  setOutboxPending(count: number): void {
    this.record(OUTBOX_PENDING_METRIC, () => this.outboxPending.set(count));
  }

  setCircuitBreakerState(
    dependency: DependencyName,
    state: CircuitBreakerState,
  ): void {
    this.record(CIRCUIT_BREAKER_STATE_METRIC, () =>
      this.circuitBreakerState.set(
        { dependency },
        CIRCUIT_BREAKER_STATE_VALUE[state],
      ),
    );
  }

  private record(metric: string, write: () => void): void {
    try {
      write();
    } catch (error) {
      this.logger.error({
        event: 'metric_record_failed',
        metric,
        error: String(error),
      });
    }
  }
}
