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
  OutboxEventView,
} from '../application/ports/incident.repository.port';
import { PrismaService } from '../../shared/prisma/prisma.service';
import { Prisma } from '../../generated/prisma/client';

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

  async findById(id: string): Promise<Incident | null> {
    const row = await this.prisma.incident.findUnique({ where: { id } });
    if (!row) {
      return null;
    }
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

  async findEventsByIncidentId(
    incidentId: string,
  ): Promise<OutboxEventView[]> {
    const rows = await this.prisma.outboxEvent.findMany({
      where: { incidentId },
      orderBy: { occurredAt: 'asc' },
    });
    return rows.map((row) => ({
      eventId: row.eventId,
      eventType: row.eventType,
      occurredAt: row.occurredAt,
      correlationId: row.correlationId,
      data: row.data,
      publishedAt: row.publishedAt,
      messageId: row.messageId,
      attempts: row.attempts,
      lastError: row.lastError,
    }));
  }

  async findAll(
    filter: IncidentFilter,
    page: number,
    size: number,
  ): Promise<IncidentPage> {
    const where: Prisma.IncidentWhereInput = {};
    if (filter.assignmentId) {
      where.assignmentId = filter.assignmentId;
    }
    if (filter.severity) {
      where.severity = filter.severity;
    }
    if (filter.reportedFrom || filter.reportedTo) {
      where.reportedAt = {
        ...(filter.reportedFrom ? { gte: filter.reportedFrom } : {}),
        ...(filter.reportedTo ? { lte: filter.reportedTo } : {}),
      };
    }

    // El summary cuenta todos los registros filtrados, no solo la página (puerto IncidentPage).
    const [rows, total, grouped] = await Promise.all([
      this.prisma.incident.findMany({
        where,
        orderBy: { reportedAt: 'desc' },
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
    for (const group of grouped) {
      bySeverity[group.severity as Severity] = group._count._all;
    }

    return {
      content: rows.map((row) => ({
        id: row.id,
        assignmentId: row.assignmentId,
        severity: row.severity as Severity,
        description: row.description,
        status: 'reported',
        reportedAt: row.reportedAt,
        createdAt: row.createdAt,
      })),
      total,
      summary: { bySeverity },
    };
  }
}
