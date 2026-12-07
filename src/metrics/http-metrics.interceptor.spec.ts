import { CallHandler, ExecutionContext, Logger } from '@nestjs/common';
import { Counter, Histogram } from '@prometheus-io/client';
import { EventEmitter } from 'node:events';
import { lastValueFrom, of, throwError } from 'rxjs';
import { HttpMetricsInterceptor } from './http-metrics.interceptor';

type HttpLabels = 'method' | 'route' | 'status_code';

describe('HttpMetricsInterceptor', () => {
  let stop: jest.Mock;
  let startTimer: jest.Mock;
  let inc: jest.Mock;
  let interceptor: HttpMetricsInterceptor;

  beforeEach(() => {
    stop = jest.fn();
    startTimer = jest.fn().mockReturnValue(stop);
    inc = jest.fn();
    interceptor = new HttpMetricsInterceptor(
      { startTimer } as unknown as Histogram<HttpLabels>,
      { inc } as unknown as Counter<HttpLabels>,
    );
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  function contextFor(route: string, method = 'GET') {
    const response = Object.assign(new EventEmitter(), { statusCode: 200 });
    const context = {
      switchToHttp: () => ({
        getRequest: () => ({ method, path: route, route: { path: route } }),
        getResponse: () => response,
      }),
    } as unknown as ExecutionContext;
    return { context, response };
  }

  it('cuenta la petición y observa su duración con method, route del controlador y status final', async () => {
    const { context, response } = contextFor('/incidents/:id');

    await lastValueFrom(
      interceptor.intercept(context, { handle: () => of('ok') } as CallHandler),
    );
    response.emit('finish');

    const labels = { method: 'GET', route: '/incidents/:id', status_code: 200 };
    expect(stop).toHaveBeenCalledWith(labels);
    expect(inc).toHaveBeenCalledWith(labels);
  });

  it('también mide cuando la petición termina en error', async () => {
    const { context, response } = contextFor('/incidents', 'POST');

    await expect(
      lastValueFrom(
        interceptor.intercept(context, {
          handle: () => throwError(() => new Error('501')),
        } as CallHandler),
      ),
    ).rejects.toThrow('501');
    response.statusCode = 501; // lo fija el filtro global antes de 'finish'
    response.emit('finish');

    const labels = { method: 'POST', route: '/incidents', status_code: 501 };
    expect(stop).toHaveBeenCalledWith(labels);
    expect(inc).toHaveBeenCalledWith(labels);
  });

  it.each(['/metrics', '/health'])('no mide %s', async (route) => {
    const { context, response } = contextFor(route);

    await lastValueFrom(
      interceptor.intercept(context, { handle: () => of('ok') } as CallHandler),
    );
    response.emit('finish');

    expect(startTimer).not.toHaveBeenCalled();
    expect(inc).not.toHaveBeenCalled();
  });

  // Criterio 5: si el componente de métricas falla, la petición se atiende y queda el error en el log.
  it('si falla al iniciar la medición, atiende la petición y registra el error', async () => {
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    startTimer.mockImplementation(() => {
      throw new Error('registro caído');
    });
    const { context } = contextFor('/incidents', 'POST');

    await expect(
      lastValueFrom(
        interceptor.intercept(context, {
          handle: () => of('ok'),
        } as CallHandler),
      ),
    ).resolves.toBe('ok');
    expect(error).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'metric_record_failed' }),
    );
  });

  it('si falla al registrar el resultado, no rompe la respuesta y registra el error', async () => {
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    inc.mockImplementation(() => {
      throw new Error('etiqueta inválida');
    });
    const { context, response } = contextFor('/incidents');

    await lastValueFrom(
      interceptor.intercept(context, { handle: () => of('ok') } as CallHandler),
    );

    expect(() => response.emit('finish')).not.toThrow();
    expect(error).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'metric_record_failed',
        error: 'Error: etiqueta inválida',
      }),
    );
  });
});
