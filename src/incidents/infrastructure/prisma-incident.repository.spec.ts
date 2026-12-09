import { PrismaService } from '../../shared/prisma/prisma.service';
import { Incident } from '../domain/incident';
import { IncidentEventFactory } from '../domain/incident-event.factory';
import { Severity } from '../domain/severity';
import { PrismaIncidentRepository } from './prisma-incident.repository';

// HU_FLEETOPS_INC_01: el incidente y su fila de outbox_events se guardan en la misma transacción.
describe('PrismaIncidentRepository.save', () => {
  const incident: Incident = {
    id: '11111111-1111-4111-8111-111111111111',
    assignmentId: '22222222-2222-4222-8222-222222222222',
    severity: Severity.Severe,
    description: 'Falla del motor',
    status: 'reported',
    reportedAt: new Date('2026-10-27T14:29:55.000Z'),
    createdAt: new Date('2026-10-27T14:29:56.000Z'),
  };
  const event = new IncidentEventFactory().create(
    incident,
    {
      vehicleId: '33333333-3333-4333-8333-333333333333',
      driverId: '44444444-4444-4444-8444-444444444444',
    },
    'corr-1',
    new Date('2026-10-27T14:29:56.000Z'),
    '55555555-5555-4555-8555-555555555555',
  );

  const tx = {
    incident: { create: jest.fn() },
    outboxEvent: { create: jest.fn() },
  };
  const prisma = { $transaction: jest.fn() };
  let repository: PrismaIncidentRepository;

  beforeEach(() => {
    jest.resetAllMocks();
    prisma.$transaction.mockImplementation((work: (t: typeof tx) => unknown) =>
      work(tx),
    );
    tx.incident.create.mockResolvedValue({ ...incident });
    tx.outboxEvent.create.mockResolvedValue({});
    repository = new PrismaIncidentRepository(
      prisma as unknown as PrismaService,
    );
  });

  it('inserta incidente y outbox dentro de una sola $transaction', async () => {
    await repository.save(incident, event);

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(tx.incident.create).toHaveBeenCalledTimes(1);
    expect(tx.outboxEvent.create).toHaveBeenCalledTimes(1);
  });

  it('guarda solo assignment_id en el incidente (sin vehicle_id ni driver_id)', async () => {
    await repository.save(incident, event);

    expect(tx.incident.create).toHaveBeenCalledWith({
      data: {
        id: incident.id,
        assignmentId: incident.assignmentId,
        severity: 'severe',
        description: 'Falla del motor',
        status: 'reported',
        reportedAt: incident.reportedAt,
        createdAt: incident.createdAt,
      },
    });
  });

  it('mapea el sobre del evento a las columnas de outbox_events y deja en data solo el payload', async () => {
    await repository.save(incident, event);

    expect(tx.outboxEvent.create).toHaveBeenCalledWith({
      data: {
        eventId: '55555555-5555-4555-8555-555555555555',
        incidentId: incident.id,
        eventType: 'severe_incident_reported_event',
        occurredAt: new Date('2026-10-27T14:29:56.000Z'),
        source: 'incident',
        correlationId: 'corr-1',
        data: event.data,
      },
    });
  });

  it('devuelve el incidente guardado', async () => {
    await expect(repository.save(incident, event)).resolves.toEqual(incident);
  });

  it('propaga el error de la transacción (el incidente no queda a medias)', async () => {
    prisma.$transaction.mockRejectedValue(new Error('tx rolled back'));

    await expect(repository.save(incident, event)).rejects.toThrow(
      'tx rolled back',
    );
  });
});

// HU_FLEETOPS_INC_05: consulta de un incidente por id.
describe('PrismaIncidentRepository.findById', () => {
  const id = '11111111-1111-4111-8111-111111111111';
  const prisma = { incident: { findUnique: jest.fn() } };
  let repository: PrismaIncidentRepository;

  beforeEach(() => {
    jest.resetAllMocks();
    repository = new PrismaIncidentRepository(
      prisma as unknown as PrismaService,
    );
  });

  it('mapea la fila de la BD al incidente de dominio', async () => {
    prisma.incident.findUnique.mockResolvedValue({
      id,
      assignmentId: '22222222-2222-4222-8222-222222222222',
      severity: 'minor',
      description: 'Llanta pinchada',
      status: 'reported',
      reportedAt: new Date('2026-10-27T14:29:55.000Z'),
      createdAt: new Date('2026-10-27T14:29:56.000Z'),
    });

    await expect(repository.findById(id)).resolves.toEqual<Incident>({
      id,
      assignmentId: '22222222-2222-4222-8222-222222222222',
      severity: Severity.Minor,
      description: 'Llanta pinchada',
      status: 'reported',
      reportedAt: new Date('2026-10-27T14:29:55.000Z'),
      createdAt: new Date('2026-10-27T14:29:56.000Z'),
    });
    expect(prisma.incident.findUnique).toHaveBeenCalledWith({ where: { id } });
  });

  it('devuelve null cuando no existe la fila', async () => {
    prisma.incident.findUnique.mockResolvedValue(null);

    await expect(repository.findById(id)).resolves.toBeNull();
  });
});

// HU_FLEETOPS_INC_06: listado filtrado, paginado y con summary por severidad.
describe('PrismaIncidentRepository.findAll', () => {
  const prisma = {
    incident: {
      findMany: jest.fn(),
      count: jest.fn(),
      groupBy: jest.fn(),
    },
  };
  let repository: PrismaIncidentRepository;

  beforeEach(() => {
    jest.resetAllMocks();
    prisma.incident.findMany.mockResolvedValue([]);
    prisma.incident.count.mockResolvedValue(0);
    prisma.incident.groupBy.mockResolvedValue([]);
    repository = new PrismaIncidentRepository(
      prisma as unknown as PrismaService,
    );
  });

  it('arma el where solo con los filtros presentes y pagina con orden descendente', async () => {
    const reportedFrom = new Date('2026-10-01T00:00:00.000Z');
    const reportedTo = new Date('2026-10-31T23:59:59.000Z');

    await repository.findAll(
      {
        assignmentId: '22222222-2222-4222-8222-222222222222',
        severity: Severity.Minor,
        reportedFrom,
        reportedTo,
      },
      2,
      10,
    );

    const where = {
      assignmentId: '22222222-2222-4222-8222-222222222222',
      severity: 'minor',
      reportedAt: { gte: reportedFrom, lte: reportedTo },
    };
    expect(prisma.incident.findMany).toHaveBeenCalledWith({
      where,
      orderBy: { reportedAt: 'desc' },
      skip: 20,
      take: 10,
    });
    expect(prisma.incident.count).toHaveBeenCalledWith({ where });
    expect(prisma.incident.groupBy).toHaveBeenCalledWith({
      by: ['severity'],
      where,
      _count: { _all: true },
    });
  });

  it('omite el where cuando no hay filtros', async () => {
    await repository.findAll({}, 0, 20);

    expect(prisma.incident.findMany).toHaveBeenCalledWith({
      where: {},
      orderBy: { reportedAt: 'desc' },
      skip: 0,
      take: 20,
    });
  });

  it('calcula el summary sobre todos los filtrados y mapea el contenido', async () => {
    prisma.incident.findMany.mockResolvedValue([
      {
        id: '11111111-1111-4111-8111-111111111111',
        assignmentId: '22222222-2222-4222-8222-222222222222',
        severity: 'severe',
        description: 'Colisión',
        status: 'reported',
        reportedAt: new Date('2026-10-28T14:30:00.000Z'),
        createdAt: new Date('2026-10-28T14:30:01.000Z'),
      },
    ]);
    prisma.incident.count.mockResolvedValue(5);
    prisma.incident.groupBy.mockResolvedValue([
      { severity: 'severe', _count: { _all: 1 } },
    ]);

    const result = await repository.findAll({}, 0, 20);

    expect(result.total).toBe(5);
    // 'minor' no aparece en el groupBy y debe quedar en 0.
    expect(result.summary.bySeverity).toEqual({ minor: 0, severe: 1 });
    expect(result.content).toEqual<Incident[]>([
      {
        id: '11111111-1111-4111-8111-111111111111',
        assignmentId: '22222222-2222-4222-8222-222222222222',
        severity: Severity.Severe,
        description: 'Colisión',
        status: 'reported',
        reportedAt: new Date('2026-10-28T14:30:00.000Z'),
        createdAt: new Date('2026-10-28T14:30:01.000Z'),
      },
    ]);
  });

  it('devuelve página vacía y summary en cero sin resultados', async () => {
    const result = await repository.findAll({}, 0, 20);

    expect(result).toEqual({
      content: [],
      total: 0,
      summary: { bySeverity: { minor: 0, severe: 0 } },
    });
  });
});

// Solo-dev: eventos de outbox de un incidente, en orden de ocurrencia.
describe('PrismaIncidentRepository.findEventsByIncidentId', () => {
  const incidentId = '11111111-1111-4111-8111-111111111111';
  const prisma = { outboxEvent: { findMany: jest.fn() } };
  let repository: PrismaIncidentRepository;

  beforeEach(() => {
    jest.resetAllMocks();
    repository = new PrismaIncidentRepository(
      prisma as unknown as PrismaService,
    );
  });

  it('consulta outbox_events por incidentId ordenado por occurredAt', async () => {
    const occurredAt = new Date('2026-10-27T14:29:55.000Z');
    const publishedAt = new Date('2026-10-27T14:29:57.000Z');
    prisma.outboxEvent.findMany.mockResolvedValue([
      {
        eventId: 'e1',
        eventType: 'minor_incident_reported_event',
        occurredAt,
        correlationId: 'corr-1',
        data: { vehicle_id: 'v', driver_id: 'd' },
        publishedAt,
        messageId: 'msg-1',
        attempts: 0,
        lastError: null,
      },
    ]);

    await expect(
      repository.findEventsByIncidentId(incidentId),
    ).resolves.toEqual([
      {
        eventId: 'e1',
        eventType: 'minor_incident_reported_event',
        occurredAt,
        correlationId: 'corr-1',
        data: { vehicle_id: 'v', driver_id: 'd' },
        publishedAt,
        messageId: 'msg-1',
        attempts: 0,
        lastError: null,
      },
    ]);
    expect(prisma.outboxEvent.findMany).toHaveBeenCalledWith({
      where: { incidentId },
      orderBy: { occurredAt: 'asc' },
    });
  });
});
