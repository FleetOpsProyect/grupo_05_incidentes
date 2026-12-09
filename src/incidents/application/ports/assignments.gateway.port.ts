export const ASSIGNMENTS_GATEWAY = Symbol('ASSIGNMENTS_GATEWAY');

// Único estado que acepta Incidentes: solo una asignación EN_CURSO puede interrumpirse por un
// incidente. Los demás (PENDIENTE, FINALIZADA, INTERRUMPIDA_POR_INCIDENTE) provocan 409.
// Estados confirmados con Asignaciones (G2).
export const ASSIGNMENT_IN_PROGRESS = 'EN_CURSO';

export interface AssignmentSummary {
  id: string;
  status: string;
  vehicleId: string;
  driverId: string;
}

export interface AssignmentsGateway {
  /** Devuelve `null` si Asignaciones responde 404. Si no está disponible lanza 503 dependency_unavailable. */
  findById(id: string): Promise<AssignmentSummary | null>;
}
