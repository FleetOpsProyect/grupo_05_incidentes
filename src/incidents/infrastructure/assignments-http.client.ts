import { HttpService } from '@nestjs/axios';
import { Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { isAxiosError } from 'axios';
import type CircuitBreaker from 'opossum';
import { firstValueFrom } from 'rxjs';
import {
  getCorrelationId,
  getRequestAuthorization,
} from '../../shared/context/correlation-context';
import { ErrorCode } from '../../shared/errors/error-catalog';
import {
  INCIDENT_METRICS,
  type IncidentMetrics,
} from '../application/ports/incident-metrics.port';
import {
  AssignmentsGateway,
  AssignmentSummary,
} from '../application/ports/assignments.gateway.port';
import { ASSIGNMENTS_HTTP } from './http-clients.providers';
import { createDependencyCircuitBreaker } from './resilience/dependency-circuit-breaker';

// Forma de la respuesta de Asignaciones (G2) para GET /assignment/{id}. Confirmada con G2.
interface AssignmentResponse {
  status?: unknown;
  vehicle_id?: unknown;
  driver_id?: unknown;
}

// Adaptador / capa anticorrupción: traduce la respuesta de Asignaciones al modelo interno.
// Solo hace GET: Asignaciones es la única autoridad sobre la asignación.
// HU_FLEETOPS_INC_07: circuit breaker (opossum) y bulkhead (agente HTTP con maxSockets propio).
@Injectable()
export class AssignmentsHttpClient implements AssignmentsGateway {
  private readonly logger = new Logger(AssignmentsHttpClient.name);
  private readonly breaker: CircuitBreaker<[string], AssignmentSummary | null>;

  constructor(
    @Inject(ASSIGNMENTS_HTTP) private readonly http: HttpService,
    private readonly config: ConfigService,
    @Inject(INCIDENT_METRICS) private readonly metrics: IncidentMetrics,
  ) {
    this.breaker = createDependencyCircuitBreaker(
      (id: string) => this.request(id),
      { dependency: 'assignments', config, metrics, logger: this.logger },
    );
  }

  async findById(id: string): Promise<AssignmentSummary | null> {
    try {
      return await this.breaker.fire(id);
    } catch {
      // Timeout, error de red, 5xx/4xx, respuesta inválida o circuito abierto.
      throw this.unavailable();
    }
  }

  private async request(id: string): Promise<AssignmentSummary | null> {
    const baseUrl = this.config.getOrThrow<string>('ASSIGNMENTS_BASE_URL');

    try {
      const { data } = await firstValueFrom(
        this.http.get<AssignmentResponse>(`${baseUrl}/assignment/${id}`, {
          headers: this.buildHeaders(),
        }),
      );
      return this.toSummary(id, data);
    } catch (error) {
      if (isAxiosError(error) && error.response?.status === 404) {
        return null;
      }
      throw this.unavailable();
    }
  }

  // Reenvía el token Bearer de la petición: Asignaciones se consulta a través del API Gateway,
  // que exige el autorizador. El rol DRIVER (quien reporta el incidente) puede leer GET /assignment/{id}.
  private buildHeaders(): Record<string, string> {
    const headers: Record<string, string> = {};
    const correlationId = getCorrelationId();
    if (correlationId) {
      headers['X-Correlation-Id'] = correlationId;
    }
    const authorization = getRequestAuthorization();
    if (authorization) {
      headers.Authorization = authorization;
    }
    return headers;
  }

  private toSummary(id: string, data: AssignmentResponse): AssignmentSummary {
    if (
      typeof data?.status !== 'string' ||
      typeof data.vehicle_id !== 'string' ||
      typeof data.driver_id !== 'string'
    ) {
      throw this.unavailable();
    }
    return {
      id,
      status: data.status,
      vehicleId: data.vehicle_id,
      driverId: data.driver_id,
    };
  }

  private unavailable(): ServiceUnavailableException {
    return new ServiceUnavailableException({
      code: ErrorCode.DependencyUnavailable,
      message: 'El servicio de Asignaciones no está disponible.',
    });
  }
}
