import { HttpService } from '@nestjs/axios';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AxiosError, AxiosHeaders, AxiosResponse } from 'axios';
import { of, throwError } from 'rxjs';
import { getCorrelationId } from '../../shared/context/correlation-context';
import { IncidentMetrics } from '../application/ports/incident-metrics.port';
import { VehiclesHttpClient } from './vehicles-http.client';

jest.mock('../../shared/context/correlation-context', () => ({
  getCorrelationId: jest.fn(),
}));

// HU_FLEETOPS_INC_07: consulta GET a Vehículos con timeout, circuit breaker y bulkhead.
describe('VehiclesHttpClient', () => {
  const ID = '33333333-3333-4333-8333-333333333333';
  const get = jest.fn();
  const http = { get } as unknown as HttpService;
  const correlation = getCorrelationId as jest.Mock;

  const configValues: Record<string, unknown> = {
    VEHICLES_BASE_URL: 'http://vehicles:3002',
    VEHICLES_ROUTE: '/vehicles',
    HTTP_TIMEOUT_MS: 3000,
    CIRCUIT_BREAKER_ERROR_THRESHOLD: 50,
    CIRCUIT_BREAKER_RESET_TIMEOUT_MS: 30000,
  };
  const config = {
    getOrThrow: jest.fn((key: string) => configValues[key]),
    get: jest.fn((key: string) => configValues[key]),
  } as unknown as ConfigService;

  let metrics: jest.Mocked<IncidentMetrics>;
  let client: VehiclesHttpClient;

  function httpError(status?: number, code?: string): AxiosError {
    const error = new AxiosError('boom', code);
    if (status) {
      error.response = {
        status,
        data: {},
        statusText: '',
        headers: {},
        config: { headers: new AxiosHeaders() },
      } as AxiosResponse;
    }
    return error;
  }

  beforeEach(() => {
    get.mockReset();
    correlation.mockReturnValue('corr-1');
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    jest.spyOn(Logger.prototype, 'log').mockImplementation();
    metrics = {
      incidentRegistered: jest.fn(),
      eventPublished: jest.fn(),
      eventFailed: jest.fn(),
      setOutboxPending: jest.fn(),
      setCircuitBreakerState: jest.fn(),
    };
    client = new VehiclesHttpClient(http, config, metrics);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('llama GET {VEHICLES_BASE_URL}{VEHICLES_ROUTE}/{id} con X-Correlation-Id', async () => {
    get.mockReturnValue(of({ data: { id: ID, status: 'available' } }));

    await client.findById(ID);

    expect(get).toHaveBeenCalledWith(`http://vehicles:3002/vehicles/${ID}`, {
      headers: { 'X-Correlation-Id': 'corr-1' },
    });
  });

  it('usa VEHICLES_ROUTE configurable, sin fijar la ruta en el código', async () => {
    const routeConfig = {
      getOrThrow: jest.fn((key: string) => configValues[key]),
      get: jest.fn((key: string) =>
        key === 'VEHICLES_ROUTE' ? '/vehiculos' : configValues[key],
      ),
    } as unknown as ConfigService;
    const routed = new VehiclesHttpClient(http, routeConfig, metrics);
    get.mockReturnValue(of({ data: { id: ID, status: 'available' } }));

    await routed.findById(ID);

    expect(get).toHaveBeenCalledWith(
      `http://vehicles:3002/vehiculos/${ID}`,
      expect.anything(),
    );
  });

  it('normaliza barras finales de la URL base', async () => {
    const trailingConfig = {
      getOrThrow: jest.fn((key: string) =>
        key === 'VEHICLES_BASE_URL'
          ? 'http://vehicles:3002/'
          : configValues[key],
      ),
      get: jest.fn((key: string) => configValues[key]),
    } as unknown as ConfigService;
    const normalized = new VehiclesHttpClient(http, trailingConfig, metrics);
    get.mockReturnValue(of({ data: { id: ID, status: 'available' } }));

    await normalized.findById(ID);

    expect(get).toHaveBeenCalledWith(
      `http://vehicles:3002/vehicles/${ID}`,
      expect.anything(),
    );
  });

  it('no envía X-Correlation-Id si no hay contexto de petición', async () => {
    correlation.mockReturnValue(undefined);
    get.mockReturnValue(of({ data: { id: ID, status: 'available' } }));

    await client.findById(ID);

    expect(get).toHaveBeenCalledWith(expect.any(String), { headers: {} });
  });

  it('mapea la respuesta al modelo interno', async () => {
    get.mockReturnValue(of({ data: { id: ID, status: 'blocked' } }));

    await expect(client.findById(ID)).resolves.toEqual({
      id: ID,
      status: 'blocked',
    });
  });

  it('solo usa GET: nunca POST, PUT, PATCH ni DELETE', async () => {
    const forbidden = {
      get,
      post: jest.fn(),
      put: jest.fn(),
      patch: jest.fn(),
      delete: jest.fn(),
    };
    const guarded = new VehiclesHttpClient(
      forbidden as unknown as HttpService,
      config,
      metrics,
    );
    get.mockReturnValue(of({ data: { id: ID, status: 'available' } }));

    await guarded.findById(ID);

    expect(forbidden.post).not.toHaveBeenCalled();
    expect(forbidden.put).not.toHaveBeenCalled();
    expect(forbidden.patch).not.toHaveBeenCalled();
    expect(forbidden.delete).not.toHaveBeenCalled();
  });

  it('devuelve null cuando Vehículos responde 404', async () => {
    get.mockReturnValue(throwError(() => httpError(404)));

    await expect(client.findById(ID)).resolves.toBeNull();
  });

  it.each([
    ['timeout', httpError(undefined, 'ECONNABORTED')],
    ['error de red', httpError(undefined, 'ECONNREFUSED')],
    ['500', httpError(500)],
    ['401', httpError(401)],
  ])('responde 503 dependency_unavailable ante %s', async (_name, error) => {
    get.mockReturnValue(throwError(() => error));

    await expect(client.findById(ID)).rejects.toMatchObject({
      status: 503,
      response: { code: 'dependency_unavailable' },
    });
  });

  it.each([
    ['sin id', { status: 'available' }],
    ['vacía', undefined],
  ])('responde 503 si la respuesta viene %s', async (_name, data) => {
    get.mockReturnValue(of({ data }));

    await expect(client.findById(ID)).rejects.toMatchObject({ status: 503 });
  });

  // HU_FLEETOPS_INC_07: al abrirse el circuito se responde 503 sin invocar Vehículos.
  it('responde 503 sin llamar a Vehículos cuando el circuito está abierto', async () => {
    get.mockReturnValue(throwError(() => httpError(500)));

    await expect(client.findById(ID)).rejects.toMatchObject({ status: 503 });
    expect(metrics.setCircuitBreakerState).toHaveBeenCalledWith(
      'vehicles',
      'open',
    );

    get.mockClear();
    await expect(client.findById(ID)).rejects.toMatchObject({
      status: 503,
      response: { code: 'dependency_unavailable' },
    });
    expect(get).not.toHaveBeenCalled();
  });
});
