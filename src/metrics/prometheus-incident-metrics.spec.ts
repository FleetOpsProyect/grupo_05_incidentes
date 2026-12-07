import { Logger } from '@nestjs/common';
import { Counter, Gauge } from '@prometheus-io/client';
import { Severity } from '../incidents/domain/severity';
import {
  CIRCUIT_BREAKER_STATE_METRIC,
  PrometheusIncidentMetrics,
} from './prometheus-incident-metrics';

describe('PrometheusIncidentMetrics', () => {
  let incidents: { inc: jest.Mock };
  let published: { inc: jest.Mock };
  let failed: { inc: jest.Mock };
  let pending: { set: jest.Mock };
  let breaker: { set: jest.Mock };
  let metrics: PrometheusIncidentMetrics;

  beforeEach(() => {
    incidents = { inc: jest.fn() };
    published = { inc: jest.fn() };
    failed = { inc: jest.fn() };
    pending = { set: jest.fn() };
    breaker = { set: jest.fn() };
    metrics = new PrometheusIncidentMetrics(
      incidents as unknown as Counter<'severity'>,
      published as unknown as Counter<'event_type'>,
      failed as unknown as Counter<'event_type'>,
      pending as unknown as Gauge,
      breaker as unknown as Gauge<'dependency'>,
    );
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('al arrancar publica el circuit breaker cerrado (0) para cada dependencia', () => {
    expect(breaker.set.mock.calls).toEqual([
      [{ dependency: 'assignments' }, 0],
      [{ dependency: 'vehicles' }, 0],
    ]);
  });

  it('cuenta los incidentes por severidad', () => {
    metrics.incidentRegistered(Severity.Severe);

    expect(incidents.inc).toHaveBeenCalledWith({ severity: 'severe' });
  });

  it('cuenta los eventos publicados y los fallidos por tipo', () => {
    metrics.eventPublished('minor_incident_reported_event');
    metrics.eventFailed('severe_incident_reported_event');

    expect(published.inc).toHaveBeenCalledWith({
      event_type: 'minor_incident_reported_event',
    });
    expect(failed.inc).toHaveBeenCalledWith({
      event_type: 'severe_incident_reported_event',
    });
  });

  it('fija los pendientes del outbox', () => {
    metrics.setOutboxPending(7);

    expect(pending.set).toHaveBeenCalledWith(7);
  });

  it.each([
    ['closed', 0],
    ['half_open', 1],
    ['open', 2],
  ] as const)(
    'traduce el estado %s del circuit breaker a %i',
    (state, value) => {
      metrics.setCircuitBreakerState('vehicles', state);

      expect(breaker.set).toHaveBeenLastCalledWith(
        { dependency: 'vehicles' },
        value,
      );
    },
  );

  // Criterio 5: una métrica que falla no interrumpe el flujo de negocio.
  it('si una métrica falla, no lanza y deja el error en el log', () => {
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    breaker.set.mockImplementation(() => {
      throw new Error('registro caído');
    });

    expect(() =>
      metrics.setCircuitBreakerState('assignments', 'open'),
    ).not.toThrow();
    expect(error).toHaveBeenCalledWith({
      event: 'metric_record_failed',
      metric: CIRCUIT_BREAKER_STATE_METRIC,
      error: 'Error: registro caído',
    });
  });
});
