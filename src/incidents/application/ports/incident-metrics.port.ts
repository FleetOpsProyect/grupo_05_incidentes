import { Severity } from '../../domain/severity';

export const INCIDENT_METRICS = Symbol('INCIDENT_METRICS');

/** Dependencias externas protegidas por un circuit breaker (HU_FLEETOPS_INC_07). */
export type DependencyName = 'assignments' | 'vehicles';

export type CircuitBreakerState = 'closed' | 'half_open' | 'open';

/**
 * Métricas de negocio del servicio (HU_FLEETOPS_INC_09). Ninguna recibe datos del incidente
 * (description, ids): solo valores de catálogo, para no crear series por cada incidente.
 * Las implementaciones no deben lanzar: si la métrica falla, el servicio sigue atendiendo.
 */
export interface IncidentMetrics {
  incidentRegistered(severity: Severity): void;
  eventPublished(eventType: string): void;
  eventFailed(eventType: string): void;
  setOutboxPending(count: number): void;
  setCircuitBreakerState(
    dependency: DependencyName,
    state: CircuitBreakerState,
  ): void;
}
