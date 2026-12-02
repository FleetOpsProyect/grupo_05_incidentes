import { HttpService } from '@nestjs/axios';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AxiosError, AxiosHeaders, AxiosResponse } from 'axios';
import { of, throwError } from 'rxjs';
import { getCorrelationId } from '../../shared/context/correlation-context';
import { VehiclesHttpClient } from './vehicles-http.client';

jest.mock('../../shared/context/correlation-context', () => ({
  getCorrelationId: jest.fn(),
}));

// HU_FLEETOPS_INC_03: consulta síncrona GET al servicio de Vehículos (G7).
describe('VehiclesHttpClient', () => {
  const ID = '3451d013-5675-46ad-b25b-55dd78572976';
  const get = jest.fn();
  const http = { get } as unknown as HttpService;
  const settings: Record<string, string> = {
    VEHICLES_BASE_URL: 'http://vehicles:8085',
  };
  const config = {
    getOrThrow: jest.fn((key: string) => settings[key]),
    get: jest.fn((key: string, fallback?: string) => settings[key] ?? fallback),
  } as unknown as ConfigService;
  const client = new VehiclesHttpClient(http, config);
  const correlation = getCorrelationId as jest.Mock;

  function httpError(
    status?: number,
    data?: unknown,
    code?: string,
  ): AxiosError {
    const error = new AxiosError('boom', code);
    if (status) {
      error.response = {
        status,
        data,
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
    delete settings.VEHICLES_PATH;
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  // CA: URL base y ruta configurables, con X-Correlation-Id.
  it('llama GET /vehicles/{id} por defecto, con X-Correlation-Id', async () => {
    get.mockReturnValue(of({ data: { status: 'ACTIVE' } }));

    await client.findById(ID);

    expect(get).toHaveBeenCalledWith(`http://vehicles:8085/vehicles/${ID}`, {
      headers: { 'X-Correlation-Id': 'corr-1' },
    });
  });

  it('usa la ruta de VEHICLES_PATH cuando está configurada', async () => {
    settings.VEHICLES_PATH = '/vehiculos/{id}';
    get.mockReturnValue(of({ data: { status: 'ACTIVE' } }));

    await client.findById(ID);

    expect(get).toHaveBeenCalledWith(
      `http://vehicles:8085/vehiculos/${ID}`,
      expect.any(Object),
    );
  });

  it('no envía X-Correlation-Id si no hay contexto de petición', async () => {
    correlation.mockReturnValue(undefined);
    get.mockReturnValue(of({ data: { status: 'ACTIVE' } }));

    await client.findById(ID);

    expect(get).toHaveBeenCalledWith(expect.any(String), { headers: {} });
  });

  // CA: Incidentes nunca cambia el estado del vehículo: solo hace GET.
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
    );
    get.mockReturnValue(of({ data: { status: 'ACTIVE' } }));

    await guarded.findById(ID);

    expect(forbidden.post).not.toHaveBeenCalled();
    expect(forbidden.put).not.toHaveBeenCalled();
    expect(forbidden.patch).not.toHaveBeenCalled();
    expect(forbidden.delete).not.toHaveBeenCalled();
  });

  // CA: 200 → el vehículo existe; el estado no se valida y un cuerpo inesperado no rompe.
  it('devuelve el vehículo cuando Vehículos responde 200', async () => {
    get.mockReturnValue(of({ data: { vehicle_id: ID, status: 'BLOCKED' } }));

    await expect(client.findById(ID)).resolves.toEqual({
      id: ID,
      status: 'BLOCKED',
    });
  });

  it.each([[undefined], [{}], [{ status: 7 }]])(
    'un 200 con cuerpo %j sigue siendo "existe" con estado unknown',
    async (data) => {
      get.mockReturnValue(of({ data }));

      await expect(client.findById(ID)).resolves.toEqual({
        id: ID,
        status: 'unknown',
      });
    },
  );

  // CA: 404 VEHICLE_NOT_FOUND → null (el validador responde vehicle_not_found).
  it('devuelve null cuando Vehículos responde 404 con code VEHICLE_NOT_FOUND', async () => {
    get.mockReturnValue(
      throwError(() => httpError(404, { code: 'VEHICLE_NOT_FOUND' })),
    );

    await expect(client.findById(ID)).resolves.toBeNull();
  });

  // Un 404 sin ese code es una ruta o URL base mal configurada, no un vehículo inexistente.
  it.each([
    ['sin cuerpo', undefined],
    ['con otro code', { code: 'NOT_FOUND' }],
    ['HTML de un proxy', '<html>404</html>'],
  ])(
    'un 404 %s se trata como dependencia no disponible (503)',
    async (_name, data) => {
      get.mockReturnValue(throwError(() => httpError(404, data)));

      await expect(client.findById(ID)).rejects.toMatchObject({
        status: 503,
        response: { code: 'dependency_unavailable' },
      });
    },
  );

  // Integración: timeout, red, 5xx o ruta equivocada (500 en G7) → 503.
  it.each([
    ['timeout', httpError(undefined, undefined, 'ECONNABORTED')],
    ['error de red', httpError(undefined, undefined, 'ECONNREFUSED')],
    ['500 de ruta equivocada', httpError(500, { code: 'INTERNAL_ERROR' })],
    ['503 de G7', httpError(503, { code: 'SERVICE_UNAVAILABLE' })],
    ['401', httpError(401)],
  ])('responde 503 dependency_unavailable ante %s', async (_name, error) => {
    get.mockReturnValue(throwError(() => error));

    await expect(client.findById(ID)).rejects.toMatchObject({
      status: 503,
      response: { code: 'dependency_unavailable' },
    });
  });

  it('un error que no es de Axios también responde 503', async () => {
    get.mockReturnValue(throwError(() => new Error('boom')));

    await expect(client.findById(ID)).rejects.toMatchObject({ status: 503 });
  });

  // G7 responde 404 a un id mal formado: se evita la llamada y no se confunde con "no existe".
  it.each(['abc', '123', '3451d013-5675-46ad-b25b', '../admin', ''])(
    'un vehicle_id que no es UUID ("%s") responde 503 sin llamar a Vehículos',
    async (badId) => {
      await expect(client.findById(badId)).rejects.toMatchObject({
        status: 503,
      });
      expect(get).not.toHaveBeenCalled();
    },
  );
});
