export const VEHICLES_GATEWAY = Symbol('VEHICLES_GATEWAY');

// Resumen mínimo de un vehículo de Vehículos (G7). Incidentes solo valida que exista, no su estado.
export interface VehicleSummary {
  id: string;
  status: string;
}

export interface VehiclesGateway {
  /**
   * Devuelve `null` si Vehículos responde que el vehículo no existe (404 con code VEHICLE_NOT_FOUND).
   * Cualquier otra falla (timeout, 5xx, ruta equivocada) lanza 503 dependency_unavailable.
   */
  findById(id: string): Promise<VehicleSummary | null>;
}
