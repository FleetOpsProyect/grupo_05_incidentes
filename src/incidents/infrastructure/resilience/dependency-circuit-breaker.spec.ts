import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { getCorrelationId } from '../../../shared/context/correlation-context';
import { IncidentMetrics } from '../../application/ports/incident-metrics.port';
import { createDependencyCircuitBreaker } from './dependency-circuit-breaker';

jest.mock('../../../shared/context/correlation-context', () => ({
  getCorrelationId: jest.fn(),
}));

const getCorrelationIdMock = getCorrelationId as jest.Mock;

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe('createDependencyCircuitBreaker (HU_FLEETOPS_INC_07)', () => {
  const RESET_TIMEOUT_MS = 20;
  const config = {
    getOrThrow: jest.fn((key: string) => {
      if (key === 'CIRCUIT_BREAKER_ERROR_THRESHOLD') return 50;
      if (key === 'CIRCUIT_BREAKER_RESET_TIMEOUT_MS') return RESET_TIMEOUT_MS;
      if (key === 'HTTP_TIMEOUT_MS') return 3000;
      throw new Error(`config inesperada: ${key}`);
    }),
  } as unknown as ConfigService;

  let metrics: jest.Mocked<IncidentMetrics>;
  let logger: Logger;

  beforeEach(() => {
    getCorrelationIdMock.mockReturnValue('corr-1');
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    jest.spyOn(Logger.prototype, 'log').mockImplementation();
    metrics = {
      incidentRegistered: jest.fn(),
      eventPublished: jest.fn(),
      eventFailed: jest.fn(),
      setOutboxPending: jest.fn(),
      setCircuitBreakerState: jest.fn(),
    };
    logger = new Logger('test');
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  function build<T>(
    action: () => Promise<T>,
  ): ReturnType<typeof createDependencyCircuitBreaker<[], T>> {
    return createDependencyCircuitBreaker<[], T>(action, {
      dependency: 'assignments',
      config,
      metrics,
      logger,
    });
  }

  it('ejecuta la acción y devuelve su resultado', async () => {
    const breaker = build(() => Promise.resolve('ok'));

    await expect(breaker.fire()).resolves.toBe('ok');
  });

  it('abre el circuito tras superar el umbral de fallos y deja de invocar la dependencia', async () => {
    const action = jest.fn().mockRejectedValue(new Error('timeout'));
    const breaker = build(action);

    await expect(breaker.fire()).rejects.toThrow('timeout');
    expect(metrics.setCircuitBreakerState).toHaveBeenCalledWith(
      'assignments',
      'open',
    );

    await expect(breaker.fire()).rejects.toBeDefined();
    expect(action).toHaveBeenCalledTimes(1);
  });

  it('registra cada fallo con la dependencia y el X-Correlation-Id', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    const breaker = build(() => Promise.reject(new Error('ECONNREFUSED')));

    await expect(breaker.fire()).rejects.toBeDefined();

    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'dependency_call_failed',
        dependency: 'assignments',
        correlation_id: 'corr-1',
      }),
    );
  });

  it('pasa por half_open y se cierra cuando la llamada de prueba responde', async () => {
    const action = jest
      .fn()
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValue('ok');
    const breaker = build(action);

    await expect(breaker.fire()).rejects.toThrow('boom');
    await wait(RESET_TIMEOUT_MS + 40);

    await expect(breaker.fire()).resolves.toBe('ok');
    expect(metrics.setCircuitBreakerState).toHaveBeenCalledWith(
      'assignments',
      'half_open',
    );
    expect(metrics.setCircuitBreakerState).toHaveBeenLastCalledWith(
      'assignments',
      'closed',
    );
  });
});
