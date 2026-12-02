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

// HU_FLEETOPS_INC_05: la consulta por id se resuelve solo con la base de datos.
describe('PrismaIncidentRepository.findById', () => {
  const row = {
    id: '11111111-1111-4111-8111-111111111111',
    assignmentId: '22222222-2222-4222-8222-222222222222',
    severity: 'severe',
    description: 'Falla del motor',
    status: 'reported',
    reportedAt: new Date('2026-10-27T14:29:55.000Z'),
    createdAt: new Date('2026-10-27T14:29:56.000Z'),
  };
  const findUnique = jest.fn();
  const repository = new PrismaIncidentRepository({
    incident: { findUnique },
  } as unknown as PrismaService);

  beforeEach(() => {
    findUnique.mockReset();
  });

  it('busca por id y mapea la fila al incidente', async () => {
    findUnique.mockResolvedValue(row);

    await expect(repository.findById(row.id)).resolves.toEqual({
      id: row.id,
      assignmentId: row.assignmentId,
      severity: Severity.Severe,
      description: 'Falla del motor',
      status: 'reported',
      reportedAt: row.reportedAt,
      createdAt: row.createdAt,
    });
    expect(findUnique).toHaveBeenCalledWith({ where: { id: row.id } });
  });

  // El incidente no expone vehicle_id ni driver_id (ADR-10).
  it('no incluye vehicle_id ni driver_id en el resultado', async () => {
    findUnique.mockResolvedValue(row);

    const result = await repository.findById(row.id);

    expect(result).not.toHaveProperty('vehicleId');
    expect(result).not.toHaveProperty('driverId');
  });

  it('devuelve null cuando no existe', async () => {
    findUnique.mockResolvedValue(null);

    await expect(repository.findById(row.id)).resolves.toBeNull();
  });

  it('propaga el error de la base de datos', async () => {
    findUnique.mockRejectedValue(new Error('db down'));

    await expect(repository.findById(row.id)).rejects.toThrow('db down');
  });
});

// HU_FLEETOPS_INC_06: listado filtrado y paginado, solo con la base de datos.
describe('PrismaIncidentRepository.findAll', () => {
  const row = (id: string, severity: string, reportedAt: string) => ({
    id,
    assignmentId: '22222222-2222-4222-8222-222222222222',
    severity,
    description: 'd',
    status: 'reported',
    reportedAt: new Date(reportedAt),
    createdAt: new Date('2026-10-27T14:29:56.000Z'),
  });
  const findMany = jest.fn();
  const count = jest.fn();
  const groupBy = jest.fn();
  const transaction = jest.fn();
  const repository = new PrismaIncidentRepository({
    incident: { findMany, count, groupBy },
    $transaction: transaction,
  } as unknown as PrismaService);

  beforeEach(() => {
    jest.resetAllMocks();
    findMany.mockReturnValue('findMany');
    count.mockReturnValue('count');
    groupBy.mockReturnValue('groupBy');
    transaction.mockResolvedValue([[], 0, []]);
  });

  // CA: orden reported_at descendente y paginación desde la página 0.
  it('ordena por reported_at descendente y pagina con skip y take', async () => {
    await repository.findAll({}, 3, 20);

    expect(findMany).toHaveBeenCalledWith({
      where: {},
      orderBy: [{ reportedAt: 'desc' }, { id: 'asc' }],
      skip: 60,
      take: 20,
    });
  });

  // CA: filtros assignment_id, severity y rango de fechas (ambos extremos incluidos).
  it('aplica todos los filtros al listado, al total y al resumen', async () => {
    const reportedFrom = new Date('2026-10-01T05:00:00.000Z');
    const reportedTo = new Date('2026-11-01T04:59:59.000Z');
    const filter = {
      assignmentId: '22222222-2222-4222-8222-222222222222',
      severity: Severity.Severe,
      reportedFrom,
      reportedTo,
    };

    await repository.findAll(filter, 0, 20);

    const where = {
      assignmentId: filter.assignmentId,
      severity: 'severe',
      reportedAt: { gte: reportedFrom, lte: reportedTo },
    };
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where }));
    expect(count).toHaveBeenCalledWith({ where });
    expect(groupBy).toHaveBeenCalledWith({
      by: ['severity'],
      where,
      _count: { _all: true },
    });
  });

  it.each([
    [
      'solo reported_from',
      { reportedFrom: new Date('2026-10-01T05:00:00.000Z') },
      { gte: new Date('2026-10-01T05:00:00.000Z') },
    ],
    [
      'solo reported_to',
      { reportedTo: new Date('2026-10-31T05:00:00.000Z') },
      { lte: new Date('2026-10-31T05:00:00.000Z') },
    ],
  ])('filtra por %s', async (_name, filter, reportedAt) => {
    await repository.findAll(filter, 0, 20);

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { reportedAt } }),
    );
  });

  it('ejecuta las tres consultas en una sola transacción', async () => {
    await repository.findAll({}, 0, 20);

    expect(transaction).toHaveBeenCalledWith(['findMany', 'count', 'groupBy']);
  });

  // CA: content con los campos del incidente y summary sobre todos los registros del filtro.
  it('mapea los incidentes y arma el resumen por severidad', async () => {
    transaction.mockResolvedValue([
      [row('a', 'severe', '2026-10-27T14:29:55.000Z')],
      15,
      [
        { severity: 'minor', _count: { _all: 12 } },
        { severity: 'severe', _count: { _all: 3 } },
      ],
    ]);

    const page = await repository.findAll({}, 0, 20);

    expect(page.total).toBe(15);
    expect(page.summary).toEqual({ bySeverity: { minor: 12, severe: 3 } });
    expect(page.content).toEqual([
      {
        id: 'a',
        assignmentId: '22222222-2222-4222-8222-222222222222',
        severity: Severity.Severe,
        description: 'd',
        status: 'reported',
        reportedAt: new Date('2026-10-27T14:29:55.000Z'),
        createdAt: new Date('2026-10-27T14:29:56.000Z'),
      },
    ]);
  });

  // CA: sin coincidencias → content [], total 0 y conteos en 0 (nunca 404).
  it('sin resultados devuelve contenido vacío, total 0 y conteos en 0', async () => {
    await expect(repository.findAll({}, 0, 20)).resolves.toEqual({
      content: [],
      total: 0,
      summary: { bySeverity: { minor: 0, severe: 0 } },
    });
  });

  it('pone en 0 la severidad que no aparece en el grupo', async () => {
    transaction.mockResolvedValue([
      [],
      4,
      [{ severity: 'minor', _count: { _all: 4 } }],
    ]);

    const page = await repository.findAll({}, 0, 20);

    expect(page.summary.bySeverity).toEqual({ minor: 4, severe: 0 });
  });

  it('propaga el error de la base de datos', async () => {
    transaction.mockRejectedValue(new Error('db down'));

    await expect(repository.findAll({}, 0, 20)).rejects.toThrow('db down');
  });
});
