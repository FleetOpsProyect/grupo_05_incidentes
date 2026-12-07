import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import CircuitBreaker from 'opossum';
import { getCorrelationId } from '../../../shared/context/correlation-context';
import {
  DependencyName,
  IncidentMetrics,
} from '../../application/ports/incident-metrics.port';

/** Margen para que axios agote su timeout antes de que lo haga opossum. */
export const CIRCUIT_BREAKER_TIMEOUT_GRACE_MS = 1000;

export interface DependencyCircuitBreakerOptions {
  dependency: DependencyName;
  config: ConfigService;
  metrics: IncidentMetrics;
  logger: Logger;
}

function describeError(error: unknown): string {
  // Solo nombre y mensaje: nunca el body de la petición ni la descripción del incidente.
  return error instanceof Error
    ? `${error.name}: ${error.message}`
    : String(error);
}

/**
 * Envuelve una dependencia en un circuit breaker de opossum (HU_FLEETOPS_INC_07).
 * El timeout de opossum es mayor que el HTTP para que un timeout real lo corte
 * primero axios y se traduzca a `dependency_unavailable`. Expone el estado en
 * /metrics y registra cada fallo con la dependencia y el X-Correlation-Id.
 */
export function createDependencyCircuitBreaker<TArgs extends unknown[], TResult>(
  action: (...args: TArgs) => Promise<TResult>,
  { dependency, config, metrics, logger }: DependencyCircuitBreakerOptions,
): CircuitBreaker<TArgs, TResult> {
  const breaker = new CircuitBreaker<TArgs, TResult>(action, {
    errorThresholdPercentage: config.getOrThrow<number>(
      'CIRCUIT_BREAKER_ERROR_THRESHOLD',
    ),
    resetTimeout: config.getOrThrow<number>(
      'CIRCUIT_BREAKER_RESET_TIMEOUT_MS',
    ),
    timeout:
      config.getOrThrow<number>('HTTP_TIMEOUT_MS') +
      CIRCUIT_BREAKER_TIMEOUT_GRACE_MS,
  });

  breaker.on('failure', (error: unknown) => {
    logger.warn({
      event: 'dependency_call_failed',
      dependency,
      correlation_id: getCorrelationId(),
      error: describeError(error),
    });
  });

  breaker.on('timeout', (error: unknown) => {
    logger.warn({
      event: 'dependency_call_timed_out',
      dependency,
      correlation_id: getCorrelationId(),
      error: describeError(error),
    });
  });

  breaker.on('open', () => {
    metrics.setCircuitBreakerState(dependency, 'open');
    logger.warn({
      event: 'circuit_breaker_open',
      dependency,
      correlation_id: getCorrelationId(),
    });
  });

  breaker.on('halfOpen', () => {
    metrics.setCircuitBreakerState(dependency, 'half_open');
    logger.log({
      event: 'circuit_breaker_half_open',
      dependency,
      correlation_id: getCorrelationId(),
    });
  });

  breaker.on('close', () => {
    metrics.setCircuitBreakerState(dependency, 'closed');
    logger.log({
      event: 'circuit_breaker_closed',
      dependency,
      correlation_id: getCorrelationId(),
    });
  });

  return breaker;
}
