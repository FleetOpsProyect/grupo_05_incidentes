import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { ErrorCode } from '../../../shared/errors/error-catalog';
import {
  VEHICLES_GATEWAY,
  type VehiclesGateway,
} from '../ports/vehicles.gateway.port';
import { CreateIncidentContext } from './create-incident.context';
import { ValidationHandler } from './validation-handler';

// HU_FLEETOPS_INC_03: el vehículo de la asignación debe existir en Vehículos (404 vehicle_not_found).
// Solo valida la existencia, no el estado: un vehículo bloqueado ya no tendría asignación in_progress
// y HU_FLEETOPS_INC_02 habría rechazado la solicitud antes.
@Injectable()
export class VehicleExistsValidator extends ValidationHandler<CreateIncidentContext> {
  constructor(
    @Inject(VEHICLES_GATEWAY) private readonly vehicles: VehiclesGateway,
  ) {
    super();
  }

  protected async validate(context: CreateIncidentContext): Promise<void> {
    if (!context.vehicleId) {
      // Este validador va después de AssignmentInProgressValidator, que fija vehicle_id.
      throw new Error(
        'VehicleExistsValidator necesita vehicle_id: debe ejecutarse tras la validación de la asignación',
      );
    }

    const vehicle = await this.vehicles.findById(context.vehicleId);
    if (!vehicle) {
      throw new NotFoundException({
        code: ErrorCode.VehicleNotFound,
        message: `No existe un vehículo con id '${context.vehicleId}'.`,
      });
    }
  }
}
