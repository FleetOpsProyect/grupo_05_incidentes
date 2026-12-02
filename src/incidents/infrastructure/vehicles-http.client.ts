import { HttpService } from '@nestjs/axios';
import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { isAxiosError } from 'axios';
import { firstValueFrom } from 'rxjs';
import { getCorrelationId } from '../../shared/context/correlation-context';
import { ErrorCode } from '../../shared/errors/error-catalog';
import {
  VehicleSummary,
  VehiclesGateway,
} from '../application/ports/vehicles.gateway.port';

const DEFAULT_PATH = '/vehicles/{id}';
// Vehículos (G7) responde 404 con este code cuando el vehículo no existe.
const VEHICLE_NOT_FOUND_CODE = 'VEHICLE_NOT_FOUND';
// G7 devuelve 404 también para un id mal formado: se valida antes para no confundirlo con "no existe".
const CANONICAL_UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface VehicleResponse {
  status?: unknown;
}

interface VehicleErrorResponse {
  code?: unknown;
}

// Adaptador / capa anticorrupción de Vehículos (G7). Solo hace GET: no cambia el estado del vehículo.
// TODO(HU_FLEETOPS_INC_07): circuit breaker (opossum) y bulkhead (agente HTTP con maxSockets propio).
@Injectable()
export class VehiclesHttpClient implements VehiclesGateway {
  private readonly logger = new Logger(VehiclesHttpClient.name);

  constructor(
    private readonly http: HttpService,
    private readonly config: ConfigService,
  ) {}

  async findById(id: string): Promise<VehicleSummary | null> {
    if (!CANONICAL_UUID.test(id)) {
      this.logger.warn({
        event: 'vehicles_invalid_vehicle_id',
        reason: 'vehicle_id de la asignación no es un UUID',
      });
      throw this.unavailable();
    }

    const baseUrl = this.config.getOrThrow<string>('VEHICLES_BASE_URL');
    const path = this.config
      .get<string>('VEHICLES_PATH', DEFAULT_PATH)
      .replace('{id}', id);
    const correlationId = getCorrelationId();

    try {
      const { data } = await firstValueFrom(
        this.http.get<VehicleResponse>(`${baseUrl}${path}`, {
          headers: correlationId ? { 'X-Correlation-Id': correlationId } : {},
        }),
      );
      // Basta con que exista: el estado no se valida.
      return {
        id,
        status: typeof data?.status === 'string' ? data.status : 'unknown',
      };
    } catch (error) {
      if (this.isVehicleNotFound(error)) {
        return null;
      }
      this.logger.warn({
        event: 'vehicles_unavailable',
        http_status: isAxiosError(error) ? error.response?.status : undefined,
        error_code: isAxiosError(error) ? error.code : undefined,
      });
      throw this.unavailable();
    }
  }

  // Un 404 sin el code esperado es una ruta o una URL base mal configurada, no un vehículo inexistente.
  private isVehicleNotFound(error: unknown): boolean {
    if (!isAxiosError<VehicleErrorResponse>(error)) {
      return false;
    }
    return (
      error.response?.status === 404 &&
      error.response.data?.code === VEHICLE_NOT_FOUND_CODE
    );
  }

  private unavailable(): ServiceUnavailableException {
    return new ServiceUnavailableException({
      code: ErrorCode.DependencyUnavailable,
      message: 'El servicio de Vehículos no está disponible.',
    });
  }
}
