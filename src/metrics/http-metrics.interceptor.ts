import {
  CallHandler,
  ExecutionContext,
  Injectable,
  Logger,
  NestInterceptor,
} from '@nestjs/common';
import { Counter, Histogram } from '@prometheus-io/client';
import { InjectMetric } from '@willsoto/nestjs-prometheus';
import type { Request, Response } from 'express';
import { Observable } from 'rxjs';

export const HTTP_DURATION_METRIC = 'http_request_duration_seconds';
export const HTTP_REQUESTS_METRIC = 'http_requests_total';
export const HTTP_DURATION_BUCKETS = [0.05, 0.1, 0.2, 0.5, 1, 2, 5];
const EXCLUDED_ROUTES = ['/metrics', '/health'];

type HttpLabels = 'method' | 'route' | 'status_code';

// Cuenta cada petición y mide su latencia (meta del DAS: p95 de POST < 500 ms y de GET por id
// < 200 ms). Si el registro falla, la petición se atiende igual (HU_FLEETOPS_INC_09, criterio 5).
@Injectable()
export class HttpMetricsInterceptor implements NestInterceptor {
  private readonly logger = new Logger(HttpMetricsInterceptor.name);

  constructor(
    @InjectMetric(HTTP_DURATION_METRIC)
    private readonly duration: Histogram<HttpLabels>,
    @InjectMetric(HTTP_REQUESTS_METRIC)
    private readonly requests: Counter<HttpLabels>,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const http = context.switchToHttp();
    const request = http.getRequest<Request>();
    const response = http.getResponse<Response>();
    // Ruta del controlador (p. ej. /incidents/:id), no la URL con el id real.
    const route: string = request.route?.path ?? request.path;

    if (!EXCLUDED_ROUTES.includes(route)) {
      this.safely(() => {
        const stop = this.duration.startTimer();
        // 'finish' ya trae el status final, también cuando el filtro global convirtió un error.
        response.once('finish', () =>
          this.safely(() => {
            const labels = {
              method: request.method,
              route,
              status_code: response.statusCode,
            };
            stop(labels);
            this.requests.inc(labels);
          }),
        );
      });
    }
    return next.handle();
  }

  private safely(write: () => void): void {
    try {
      write();
    } catch (error) {
      this.logger.error({
        event: 'metric_record_failed',
        metric: 'http',
        error: String(error),
      });
    }
  }
}
