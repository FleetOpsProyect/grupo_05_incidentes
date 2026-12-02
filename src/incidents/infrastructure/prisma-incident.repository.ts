import { Injectable } from '@nestjs/common';
import {
  IncidentEvent,
  IncidentReportedData,
} from '../domain/events/incident-event';
import { Incident } from '../domain/incident';
import { Severity } from '../domain/severity';
import {
  IncidentFilter,
  IncidentPage,
  IncidentRepository,
} from '../application/ports/incident.repository.port';
import type {
  Incident as IncidentRow,
  Prisma,
} from '../../generated/prisma/client';
import { PrismaService } from '../../shared/prisma/prisma.service';

@Injectable()
export class PrismaIncidentRepository implements IncidentRepository {
  constructor(private readonly prisma: PrismaService) {}

  // Transactional Outbox: incidente y evento se confirman juntos o ninguno (DAS ADR-06).
  async save(
    incident: Incident,
    event: IncidentEvent<string, IncidentReportedData>,
  ): Promise<Incident> {
    const row = await this.prisma.$transaction(async (tx) => {
      const created = await tx.incident.create({
        data: {
          id: incident.id,
          assignmentId: incident.assignmentId,
          severity: incident.severity,
          description: incident.description,
          status: incident.status,
          reportedAt: incident.reportedAt,
          createdAt: incident.createdAt,
        },
      });
      await tx.outboxEvent.create({
        data: {
          eventId: event.event_id,
          incidentId: incident.id,
          eventType: event.event_type,
          occurredAt: new Date(event.occurred_at),
          source: event.source,
          correlationId: event.correlation_id,
          data: { ...event.data },
        },
      });
      return created;
    });

    return this.toIncident(row);
  }

  // HU_FLEETOPS_INC_05: se resuelve solo con la base de datos, sin llamar a otros servicios.
  async findById(id: string): Promise<Incident | null> {
    const row = await this.prisma.incident.findUnique({ where: { id } });
    return row ? this.toIncident(row) : null;
  }

  // HU_FLEETOPS_INC_06: solo la base de datos. El orden es reported_at descendente; el id desempata
  // para que la paginación sea estable. El summary cuenta todos los registros que cumplen los filtros.
  async findAll(
    filter: IncidentFilter,
    page: number,
    size: number,
  ): Promise<IncidentPage> {
    const where = this.toWhere(filter);
    const [rows, total, groups] = await this.prisma.$transaction([
      this.prisma.incident.findMany({
        where,
        orderBy: [{ reportedAt: 'desc' }, { id: 'asc' }],
        skip: page * size,
        take: size,
      }),
      this.prisma.incident.count({ where }),
      this.prisma.incident.groupBy({
        by: ['severity'],
        where,
        _count: { _all: true },
      }),
    ]);

    const bySeverity: Record<Severity, number> = {
      [Severity.Minor]: 0,
      [Severity.Severe]: 0,
    };
    for (const group of groups) {
      bySeverity[group.severity as Severity] = group._count._all;
    }

    return {
      content: rows.map((row) => this.toIncident(row)),
      total,
      summary: { bySeverity },
    };
  }

  private toWhere(filter: IncidentFilter): Prisma.IncidentWhereInput {
    const where: Prisma.IncidentWhereInput = {};
    if (filter.assignmentId) {
      where.assignmentId = filter.assignmentId;
    }
    if (filter.severity) {
      where.severity = filter.severity;
    }
    if (filter.reportedFrom || filter.reportedTo) {
      where.reportedAt = {
        ...(filter.reportedFrom && { gte: filter.reportedFrom }),
        ...(filter.reportedTo && { lte: filter.reportedTo }),
      };
    }
    return where;
  }

  // El incidente solo guarda assignment_id (ADR-10): no hay vehicle_id ni driver_id que mapear.
  private toIncident(row: IncidentRow): Incident {
    return {
      id: row.id,
      assignmentId: row.assignmentId,
      severity: row.severity as Severity,
      description: row.description,
      status: 'reported',
      reportedAt: row.reportedAt,
      createdAt: row.createdAt,
    };
  }
}
