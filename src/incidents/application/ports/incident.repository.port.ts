import {
  IncidentEvent,
  IncidentReportedData,
} from '../../domain/events/incident-event';
import { Incident } from '../../domain/incident';
import { Severity } from '../../domain/severity';

export const INCIDENT_REPOSITORY = Symbol('INCIDENT_REPOSITORY');

export interface IncidentFilter {
  assignmentId?: string;
  severity?: Severity;
  reportedFrom?: Date;
  reportedTo?: Date;
}

export interface IncidentPage {
  content: Incident[];
  total: number;
  /** Se calcula sobre todos los registros que cumplen los filtros, no solo sobre la página. */
  summary: { bySeverity: Record<Severity, number> };
}

/** Fila de outbox_events expuesta solo para pruebas (ver IncidentService.listEvents). */
export interface OutboxEventView {
  eventId: string;
  eventType: string;
  occurredAt: Date;
  correlationId: string;
  data: unknown;
  publishedAt: Date | null;
  messageId: string | null;
  attempts: number;
  lastError: string | null;
}

export interface IncidentRepository {
  /** Guarda el incidente y su evento de outbox en la misma transacción. */
  save(
    incident: Incident,
    event: IncidentEvent<string, IncidentReportedData>,
  ): Promise<Incident>;
  findById(id: string): Promise<Incident | null>;
  findAll(
    filter: IncidentFilter,
    page: number,
    size: number,
  ): Promise<IncidentPage>;
  /** Eventos de outbox de un incidente, en orden de ocurrencia. */
  findEventsByIncidentId(incidentId: string): Promise<OutboxEventView[]>;
}
