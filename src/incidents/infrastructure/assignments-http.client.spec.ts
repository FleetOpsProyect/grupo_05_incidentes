import { HttpService } from '@nestjs/axios';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AxiosError, AxiosHeaders, AxiosResponse } from 'axios';
import { of, throwError } from 'rxjs';
import {
  getCorrelationId,
  getRequestAuthorization,
} from '../../shared/context/correlation-context';
import { IncidentMetrics } from '../application/ports/incident-metrics.port';
import { AssignmentsHttpClient } from './assignments-http.client';

jest.mock('../../shared/context/correlation-context', () => ({
  getCorrelationId: jest.fn(),
  getRequestAuthorization: jest.fn(),
}));

// HU_FLEETOPS_INC_02: consulta síncrona GET /assignment/{id} a Asignaciones (G2).
// HU_FLEETOPS_INC_07: circuit breaker y timeout -> 503 dependency_unavailable.
describe('AssignmentsHttpClient', () => {
  const ID = '22222222-2222-4222-8222-222222222222';
  const get = jest.fn();
  const http = { get } as unknown as HttpService;
  const correlation = getCorrelationId as jest.Mock;
  const authorization = getRequestAuthorization as jest.Mock;

  const configValues: Record<string, unknown> = {
    ASSIGNMENTS_BASE_URL: 'http://assignments:3001',
    HTTP_TIMEOUT_MS: 3000,
    CIRCUIT_BREAKER_ERROR_THRESHOLD: 50,
    CIRCUIT_BREAKER_RESET_TIMEOUT_MS: 30000,
  };
  const config = {
    getOrThrow: jest.fn((key: string) => configValues[key]),
  } as unknown as ConfigService;

  let metrics: jest.Mocked<IncidentMetrics>;
  let client: AssignmentsHttpClient;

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
    authorization.mockReturnValue(undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    jest.spyOn(Logger.prototype, 'log').mockImplementation();
    metrics = {
      incidentRegistered: jest.fn(),
      eventPublished: jest.fn(),
      eventFailed: jest.fn(),
      setOutboxPending: jest.fn(),
      setCircuitBreakerState: jest.fn(),
    };
    // Un cliente por prueba: el circuit breaker es estado y no debe filtrarse entre casos.
    client = new AssignmentsHttpClient(http, config, metrics);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  // CA: GET {ASSIGNMENTS_BASE_URL}/assignment/{id} propagando X-Correlation-Id.
  it('llama GET /assignment/{id} en la URL base configurada con X-Correlation-Id', async () => {
    get.mockReturnValue(
      of({ data: { status: 'EN_CURSO', vehicle_id: 'v', driver_id: 'd' } }),
    );

    await client.findById(ID);

    expect(get).toHaveBeenCalledWith(
      `http://assignments:3001/assignment/${ID}`,
      {
        headers: { 'X-Correlation-Id': 'corr-1' },
      },
    );
  });

  it('no envía X-Correlation-Id si no hay contexto de petición', async () => {
    correlation.mockReturnValue(undefined);
    get.mockReturnValue(
      of({ data: { status: 'EN_CURSO', vehicle_id: 'v', driver_id: 'd' } }),
    );

    await client.findById(ID);

    expect(get).toHaveBeenCalledWith(expect.any(String), { headers: {} });
  });

  // CA: Asignaciones se consulta por el API Gateway → se reenvía el token Bearer de la petición.
  it('reenvía la cabecera Authorization de la petición', async () => {
    authorization.mockReturnValue('Bearer token-del-driver');
    get.mockReturnValue(
      of({ data: { status: 'EN_CURSO', vehicle_id: 'v', driver_id: 'd' } }),
    );

    await client.findById(ID);

    expect(get).toHaveBeenCalledWith(expect.any(String), {
      headers: {
        'X-Correlation-Id': 'corr-1',
        Authorization: 'Bearer token-del-driver',
      },
    });
  });

  // CA: Incidentes nunca modifica la asignación: solo hace GET.
  it('solo usa GET: nunca POST, PUT, PATCH ni DELETE', async () => {
    const forbidden = {
      get,
      post: jest.fn(),
      put: jest.fn(),
      patch: jest.fn(),
      delete: jest.fn(),
    };
    const guarded = new AssignmentsHttpClient(
      forbidden as unknown as HttpService,
      config,
      metrics,
    );
    get.mockReturnValue(
      of({ data: { status: 'EN_CURSO', vehicle_id: 'v', driver_id: 'd' } }),
    );

    await guarded.findById(ID);

    expect(forbidden.post).not.toHaveBeenCalled();
    expect(forbidden.put).not.toHaveBeenCalled();
    expect(forbidden.patch).not.toHaveBeenCalled();
    expect(forbidden.delete).not.toHaveBeenCalled();
  });

  // CA: traduce status, vehicle_id y driver_id al modelo interno (capa anticorrupción).
  it('mapea la respuesta al modelo interno', async () => {
    get.mockReturnValue(
      of({
        data: {
          status: 'EN_CURSO',
          vehicle_id: 'vehicle-1',
          driver_id: 'driver-1',
          otro_campo: 'se ignora',
        },
      }),
    );

    await expect(client.findById(ID)).resolves.toEqual({
      id: ID,
      status: 'EN_CURSO',
      vehicleId: 'vehicle-1',
      driverId: 'driver-1',
    });
  });

  // CA: 404 de Asignaciones → null (el validador responde assignment_not_found).
  it('devuelve null cuando Asignaciones responde 404', async () => {
    get.mockReturnValue(throwError(() => httpError(404)));

    await expect(client.findById(ID)).resolves.toBeNull();
  });

  // Integración: timeout, error de red, 5xx u otros 4xx → 503 dependency_unavailable.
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
    ['sin status', { vehicle_id: 'v', driver_id: 'd' }],
    ['sin vehicle_id', { status: 'EN_CURSO', driver_id: 'd' }],
    ['sin driver_id', { status: 'EN_CURSO', vehicle_id: 'v' }],
    ['vacía', undefined],
  ])(
    'responde 503 si la respuesta de Asignaciones viene %s',
    async (_name, data) => {
      get.mockReturnValue(of({ data }));

      await expect(client.findById(ID)).rejects.toMatchObject({ status: 503 });
    },
  );

  // HU_FLEETOPS_INC_07: al abrirse el circuito se responde 503 sin invocar Asignaciones.
  it('responde 503 sin llamar a Asignaciones cuando el circuito está abierto', async () => {
    get.mockReturnValue(throwError(() => httpError(500)));

    await expect(client.findById(ID)).rejects.toMatchObject({ status: 503 });
    expect(metrics.setCircuitBreakerState).toHaveBeenCalledWith(
      'assignments',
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
