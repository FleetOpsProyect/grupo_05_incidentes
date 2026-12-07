import { HttpService } from '@nestjs/axios';
import {
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { isAxiosError } from 'axios';
import type CircuitBreaker from 'opossum';
import { firstValueFrom } from 'rxjs';
import { getCorrelationId } from '../../shared/context/correlation-context';
import { ErrorCode } from '../../shared/errors/error-catalog';
import {
  INCIDENT_METRICS,
  type IncidentMetrics,
} from '../application/ports/incident-metrics.port';
import {
  VehicleSummary,
  VehiclesGateway,
} from '../application/ports/vehicles.gateway.port';
import { VEHICLES_HTTP } from './http-clients.providers';
import { createDependencyCircuitBreaker } from './resilience/dependency-circuit-breaker';

// Forma de la respuesta de Vehículos (G7) que usa Incidentes. La ruta es configurable
// (VEHICLES_ROUTE) porque aún está pendiente de confirmar con el equipo de Vehículos.
interface VehicleResponse {
  id?: unknown;
  status?: unknown;
}

// Adaptador de solo lectura a Vehículos. HU_FLEETOPS_INC_07: circuit breaker y
// bulkhead (agente HTTP con maxSockets propio).
@Injectable()
export class VehiclesHttpClient implements VehiclesGateway {
  private readonly logger = new Logger(VehiclesHttpClient.name);
  private readonly breaker: CircuitBreaker<[string], VehicleSummary | null>;

  constructor(
    @Inject(VEHICLES_HTTP) private readonly http: HttpService,
    private readonly config: ConfigService,
    @Inject(INCIDENT_METRICS) private readonly metrics: IncidentMetrics,
  ) {
    this.breaker = createDependencyCircuitBreaker(
      (id: string) => this.request(id),
      { dependency: 'vehicles', config, metrics, logger: this.logger },
    );
  }

  async findById(id: string): Promise<VehicleSummary | null> {
    try {
      return await this.breaker.fire(id);
    } catch {
      // Timeout, error de red, 5xx/4xx, respuesta inválida o circuito abierto.
      throw this.unavailable();
    }
  }

  private async request(id: string): Promise<VehicleSummary | null> {
    const correlationId = getCorrelationId();

    try {
      const { data } = await firstValueFrom(
        this.http.get<VehicleResponse>(this.urlFor(id), {
          headers: correlationId ? { 'X-Correlation-Id': correlationId } : {},
        }),
      );
      return this.toSummary(data);
    } catch (error) {
      if (isAxiosError(error) && error.response?.status === 404) {
        return null;
      }
      throw this.unavailable();
    }
  }

  private urlFor(id: string): string {
    const baseUrl = this.config
      .getOrThrow<string>('VEHICLES_BASE_URL')
      .replace(/\/+$/, '');
    const route = this.config.get<string>('VEHICLES_ROUTE') ?? '/vehicles';
    const normalizedRoute = route.startsWith('/') ? route : `/${route}`;
    return `${baseUrl}${normalizedRoute.replace(/\/+$/, '')}/${id}`;
  }

  private toSummary(data: VehicleResponse): VehicleSummary {
    if (typeof data?.id !== 'string') {
      throw this.unavailable();
    }
    return {
      id: data.id,
      // El estado no se evalúa en Incidentes (solo lectura/existencia).
      status: typeof data.status === 'string' ? data.status : 'unknown',
    };
  }

  private unavailable(): ServiceUnavailableException {
    return new ServiceUnavailableException({
      code: ErrorCode.DependencyUnavailable,
      message: 'El servicio de Vehículos no está disponible.',
    });
  }
}
