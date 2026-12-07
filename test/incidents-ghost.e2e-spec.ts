import { randomUUID } from 'node:crypto';
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import request from 'supertest';

const ASSIGNMENT_ID = '3f2b8c1e-5a7d-4e0b-9c64-1d2e3f4a5b6c';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const OFFSET_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;
const BOGOTA_OFFSET_MS = 5 * 60 * 60 * 1000;

interface FieldError {
  field: string;
  code: string;
}

interface IncidentRow {
  id: string;
  assignment_id: string;
  severity: string;
  status: string;
  description: string;
  reported_at: string;
  created_at: string;
}

interface OutboxRow {
  event_id: string;
  event_type: string;
  occurred_at: string;
  source: string;
  correlation_id: string;
  data: Record<string, unknown>;
}

interface LogRow {
  incident_id: string;
  assignment_id: string;
  severity: string;
  correlation_id: string;
  sub?: string;
}

interface GhostRequest extends IncomingMessage {
  correlationId?: string;
  jwtSub?: string;
}

function bogotaIso(input: Date | number): string {
  const date = input instanceof Date ? input : new Date(input);
  return new Date(date.getTime() - BOGOTA_OFFSET_MS)
    .toISOString()
    .replace('Z', '-05:00');
}

function errorBody(
  path: string,
  code: string,
  message: string,
  errors?: FieldError[],
): Record<string, unknown> {
  return {
    code,
    message,
    timestamp: bogotaIso(new Date()),
    path,
    ...(errors ? { errors } : {}),
  };
}

function header(req: IncomingMessage, name: string): string | undefined {
  const value = req.headers[name];
  return Array.isArray(value) ? value[0] : value;
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw) {
    return {};
  }
  return JSON.parse(raw) as Record<string, unknown>;
}

function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): void {
  res.writeHead(status, { 'content-type': 'application/json', ...headers });
  res.end(JSON.stringify(body));
}

function createGhostApp() {
  const incidents: IncidentRow[] = [];
  const outbox: OutboxRow[] = [];
  const logs: LogRow[] = [];
  let toleranceMs = 300000;
  let clock = () => new Date();

  async function handleCreate(
    req: GhostRequest,
    res: ServerResponse,
  ): Promise<void> {
    if (header(req, 'x-force-error') === '1') {
      throw new Error('fallo interno con stack que no debe filtrarse');
    }

    const body = await readJson(req);
    const errors: FieldError[] = [];

    if (body.assignment_id === undefined || body.assignment_id === null) {
      errors.push({ field: 'assignment_id', code: 'required' });
    } else if (
      typeof body.assignment_id !== 'string' ||
      !UUID_RE.test(body.assignment_id)
    ) {
      errors.push({ field: 'assignment_id', code: 'invalid_format' });
    }

    if (body.severity === undefined || body.severity === null) {
      errors.push({ field: 'severity', code: 'required' });
    } else if (body.severity !== 'minor' && body.severity !== 'severe') {
      errors.push({ field: 'severity', code: 'invalid_value' });
    }

    if (body.description === undefined || body.description === null) {
      errors.push({ field: 'description', code: 'required' });
    } else if (typeof body.description !== 'string') {
      errors.push({ field: 'description', code: 'invalid_format' });
    } else if (body.description.length === 0) {
      errors.push({ field: 'description', code: 'required' });
    } else if (body.description.length > 2000) {
      errors.push({ field: 'description', code: 'too_long' });
    }

    if (body.reported_at === undefined || body.reported_at === null) {
      errors.push({ field: 'reported_at', code: 'required' });
    } else if (
      typeof body.reported_at !== 'string' ||
      !OFFSET_RE.test(body.reported_at) ||
      Number.isNaN(Date.parse(body.reported_at))
    ) {
      errors.push({ field: 'reported_at', code: 'invalid_format' });
    }

    if (errors.length > 0) {
      sendJson(
        res,
        400,
        errorBody(
          '/incidents',
          'validation_error',
          'La solicitud tiene campos inválidos.',
          errors,
        ),
      );
      return;
    }

    const reportedAtMs = Date.parse(body.reported_at as string);
    if (reportedAtMs > clock().getTime() + toleranceMs) {
      sendJson(
        res,
        422,
        errorBody(
          '/incidents',
          'reported_at_in_future',
          'reported_at no puede ser futura.',
        ),
      );
      return;
    }

    const now = clock();
    const incident: IncidentRow = {
      id: randomUUID(),
      assignment_id: body.assignment_id as string,
      severity: body.severity as string,
      status: 'reported',
      description: body.description as string,
      reported_at: bogotaIso(reportedAtMs),
      created_at: bogotaIso(now),
    };
    incidents.push(incident);

    outbox.push({
      event_id: randomUUID(),
      event_type:
        incident.severity === 'severe'
          ? 'severe_incident_reported_event'
          : 'minor_incident_reported_event',
      occurred_at: bogotaIso(now),
      source: 'incident',
      correlation_id: req.correlationId ?? '',
      data: {
        incident_id: incident.id,
        assignment_id: incident.assignment_id,
        vehicle_id: 'veh-qa-7',
        driver_id: 'drv-qa-9',
        severity: incident.severity,
        description: incident.description,
        reported_at: incident.reported_at,
      },
    });

    logs.push({
      incident_id: incident.id,
      assignment_id: incident.assignment_id,
      severity: incident.severity,
      correlation_id: req.correlationId ?? '',
      sub: req.jwtSub,
    });

    const response = {
      incident_id: incident.id,
      assignment_id: incident.assignment_id,
      severity: incident.severity,
      status: incident.status,
      description: incident.description,
      reported_at: incident.reported_at,
      created_at: incident.created_at,
    };
    sendJson(res, 201, response, {
      Location: `/incidents/${incident.id}`,
    });
  }

  const app = createServer((message, res) => {
    void (async () => {
      const req = message as GhostRequest;
      const correlationId = header(req, 'x-correlation-id') ?? randomUUID();
      req.correlationId = correlationId;
      res.setHeader('X-Correlation-Id', correlationId);

      const token = header(req, 'authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
      let sub: string | undefined;
      if (token) {
        try {
          const payload = JSON.parse(
            Buffer.from(token.split('.')[1] ?? '', 'base64url').toString(
              'utf8',
            ),
          ) as Record<string, unknown>;
          sub = typeof payload.sub === 'string' ? payload.sub : undefined;
        } catch {
          sub = undefined;
        }
      }
      req.jwtSub = sub;

      try {
        if (req.method === 'POST' && req.url === '/incidents') {
          await handleCreate(req, res);
          return;
        }
        sendJson(
          res,
          404,
          errorBody(req.url ?? '/', 'not_found', 'Not found'),
        );
      } catch {
        sendJson(
          res,
          500,
          errorBody('/incidents', 'internal_error', 'Internal server error'),
        );
      }
    })();
  });

  app.setMaxListeners(0);

  return {
    app,
    incidents,
    outbox,
    logs,
    setTolerance(value: number) {
      toleranceMs = value;
    },
    setClock(value: Date) {
      clock = () => value;
    },
  };
}

type GhostApp = ReturnType<typeof createGhostApp>;

const NOW = new Date('2026-10-27T15:00:00.000Z');
const baseBody = {
  assignment_id: ASSIGNMENT_ID,
  severity: 'minor',
  description: 'Llanta pinchada en la vía',
  reported_at: '2026-10-27T14:29:55Z',
};

describe('Batería de incidentes con doble en memoria (sin BD)', () => {
  let ghost: GhostApp;

  beforeEach(() => {
    ghost = createGhostApp();
    ghost.setClock(NOW);
  });

  describe('VALIDACIÓN', () => {
    it.each([
      [
        'VAL-01',
        {},
        [
          { field: 'assignment_id', code: 'required' },
          { field: 'severity', code: 'required' },
          { field: 'description', code: 'required' },
          { field: 'reported_at', code: 'required' },
        ],
      ],
      [
        'VAL-03',
        { ...baseBody, assignment_id: 'no-es-un-uuid' },
        [{ field: 'assignment_id', code: 'invalid_format' }],
      ],
      [
        'VAL-06',
        { ...baseBody, severity: 'urgent' },
        [{ field: 'severity', code: 'invalid_value' }],
      ],
      [
        'VAL-07',
        { ...baseBody, severity: 'MINOR' },
        [{ field: 'severity', code: 'invalid_value' }],
      ],
      [
        'VAL-10',
        { ...baseBody, description: '' },
        [{ field: 'description', code: 'required' }],
      ],
      [
        'VAL-12',
        { ...baseBody, description: 'a'.repeat(2001) },
        [{ field: 'description', code: 'too_long' }],
      ],
      [
        'VAL-13',
        { ...baseBody, description: 123 },
        [{ field: 'description', code: 'invalid_format' }],
      ],
      [
        'VAL-14',
        { ...baseBody, reported_at: '2026-10-27T14:29:55' },
        [{ field: 'reported_at', code: 'invalid_format' }],
      ],
      [
        'VAL-14b',
        { ...baseBody, reported_at: '2026-10-27' },
        [{ field: 'reported_at', code: 'invalid_format' }],
      ],
      [
        'VAL-15',
        {
          assignment_id: 'x',
          severity: 'urgent',
          description: '',
          reported_at: 'malo',
        },
        [
          { field: 'assignment_id', code: 'invalid_format' },
          { field: 'severity', code: 'invalid_value' },
          { field: 'description', code: 'required' },
          { field: 'reported_at', code: 'invalid_format' },
        ],
      ],
    ])('%s devuelve 400 con los errores esperados', async (_id, body, errors) => {
      const res = await request(ghost.app).post('/incidents').send(body).expect(400);

      expect(res.body.code).toBe('validation_error');
      expect(res.body.errors).toEqual(errors);
      expect(res.body.timestamp).toMatch(/-05:00$/);
      expect(ghost.incidents).toHaveLength(0);
      expect(ghost.outbox).toHaveLength(0);
    });

    it('VAL-11 acepta una descripción de 2000 caracteres', async () => {
      await request(ghost.app)
        .post('/incidents')
        .send({ ...baseBody, description: 'a'.repeat(2000) })
        .expect(201);
    });

    it('VAL-16 descarta campos no declarados', async () => {
      const res = await request(ghost.app)
        .post('/incidents')
        .send({ ...baseBody, vehicle_id: 'se-descarta', requires_assistance: true })
        .expect(201);

      expect(res.body).not.toHaveProperty('vehicle_id');
      expect(res.body).not.toHaveProperty('requires_assistance');
    });
  });

  describe('FECHA FUTURA', () => {
    it.each([
      ['FUT-02', 299999, 201],
      ['FUT-03', 300000, 201],
      ['FUT-04', 300001, 422],
    ])('%s aplica la tolerancia de 300000 ms', async (_id, delta, status) => {
      const res = await request(ghost.app)
        .post('/incidents')
        .send({ ...baseBody, reported_at: bogotaIso(NOW.getTime() + delta) })
        .expect(status);

      if (status === 422) {
        expect(res.body.code).toBe('reported_at_in_future');
        expect(ghost.incidents).toHaveLength(0);
        expect(ghost.outbox).toHaveLength(0);
      }
    });

    it('FUT-06 respeta una tolerancia personalizada de 0 ms', async () => {
      ghost.setTolerance(0);
      await request(ghost.app)
        .post('/incidents')
        .send({ ...baseBody, reported_at: bogotaIso(NOW.getTime() + 1) })
        .expect(422);
      await request(ghost.app)
        .post('/incidents')
        .send({ ...baseBody, reported_at: bogotaIso(NOW.getTime()) })
        .expect(201);
    });

    it('FUT-08 prioriza el 400 del DTO sobre el 422', async () => {
      const res = await request(ghost.app)
        .post('/incidents')
        .send({
          ...baseBody,
          severity: 'urgent',
          reported_at: bogotaIso(NOW.getTime() + 600000),
        })
        .expect(400);

      expect(res.body.code).toBe('validation_error');
    });
  });

  describe('CONTRATO Y EVENTOS', () => {
    it('API-01/02/03 y EVT-01/02/04: incidente minor con correlación', async () => {
      const token = Buffer.from(
        JSON.stringify({ sub: 'usr-qa-123', 'cognito:groups': [] }),
      ).toString('base64url');

      const res = await request(ghost.app)
        .post('/incidents')
        .set('X-Correlation-Id', 'corr-qa-hu01-0001')
        .set('Authorization', `Bearer x.${token}.y`)
        .send(baseBody)
        .expect(201);

      expect(res.headers.location).toBe(`/incidents/${res.body.incident_id}`);
      expect(res.headers['x-correlation-id']).toBe('corr-qa-hu01-0001');
      expect(Object.keys(res.body)).toEqual([
        'incident_id',
        'assignment_id',
        'severity',
        'status',
        'description',
        'reported_at',
        'created_at',
      ]);
      expect(res.body.assignment_id).toBe(ASSIGNMENT_ID);
      expect(res.body.status).toBe('reported');
      expect(res.body.reported_at).toBe('2026-10-27T09:29:55.000-05:00');
      expect(res.body.created_at).toMatch(/-05:00$/);
      expect(res.body.incident_id).toMatch(UUID_RE);

      expect(ghost.incidents).toHaveLength(1);
      expect(ghost.incidents[0]).not.toHaveProperty('vehicle_id');
      expect(ghost.outbox).toHaveLength(1);
      expect(ghost.outbox[0].event_type).toBe('minor_incident_reported_event');
      expect(ghost.outbox[0].correlation_id).toBe('corr-qa-hu01-0001');
      expect(ghost.outbox[0].source).toBe('incident');
      expect(ghost.outbox[0].data).toMatchObject({
        incident_id: res.body.incident_id,
        assignment_id: ASSIGNMENT_ID,
        vehicle_id: 'veh-qa-7',
        driver_id: 'drv-qa-9',
        severity: 'minor',
      });
      expect(ghost.logs[0]).toEqual({
        incident_id: res.body.incident_id,
        assignment_id: ASSIGNMENT_ID,
        severity: 'minor',
        correlation_id: 'corr-qa-hu01-0001',
        sub: 'usr-qa-123',
      });
    });

    it('API-04 y EVT-03: incidente severe publica el evento correctivo', async () => {
      const res = await request(ghost.app)
        .post('/incidents')
        .send({ ...baseBody, severity: 'severe', description: 'Colisión sin heridos' })
        .expect(201);

      expect(res.body.severity).toBe('severe');
      expect(ghost.outbox[0].event_type).toBe('severe_incident_reported_event');
      expect(ghost.outbox).toHaveLength(1);
    });

    it('API-06: no existen PUT, PATCH ni DELETE', async () => {
      await request(ghost.app).put('/incidents/' + ASSIGNMENT_ID).expect(404);
      await request(ghost.app).patch('/incidents/' + ASSIGNMENT_ID).expect(404);
      await request(ghost.app).delete('/incidents/' + ASSIGNMENT_ID).expect(404);
    });

    it('EVT-04: sin cabecera se genera un correlation_id UUID', async () => {
      const res = await request(ghost.app).post('/incidents').send(baseBody).expect(201);

      expect(res.headers['x-correlation-id']).toMatch(UUID_RE);
      expect(ghost.outbox[0].correlation_id).toBe(res.headers['x-correlation-id']);
    });
  });

  describe('SEGURIDAD Y TRAZABILIDAD', () => {
    it('SEC-01/02: token sin grupos no produce 403 y se registra el sub', async () => {
      const token = Buffer.from(JSON.stringify({ sub: 'usr-qa-123' })).toString(
        'base64url',
      );
      await request(ghost.app)
        .post('/incidents')
        .set('Authorization', `Bearer x.${token}.y`)
        .send(baseBody)
        .expect(201);
      expect(ghost.logs[0].sub).toBe('usr-qa-123');
    });

    it('SEC-03: token malformado no rompe la petición', async () => {
      await request(ghost.app)
        .post('/incidents')
        .set('Authorization', 'Bearer no-es-un-jwt')
        .send(baseBody)
        .expect(201);
      expect(ghost.logs[0].sub).toBeUndefined();
    });

    it('LOG-02: la descripción y el token no aparecen en los logs', async () => {
      const secret = 'descripcion-confidencial-unica';
      const token = Buffer.from(JSON.stringify({ sub: 'usr-qa-123' })).toString(
        'base64url',
      );
      await request(ghost.app)
        .post('/incidents')
        .set('Authorization', `Bearer x.${token}.y`)
        .send({ ...baseBody, description: secret })
        .expect(201);

      const serialized = JSON.stringify(ghost.logs);
      expect(serialized).not.toContain(secret);
      expect(serialized).not.toContain(token);
      expect(serialized).not.toContain('authorization');
    });
  });

  describe('ERRORES', () => {
    it('ERR-02: 500 sin trazas y sin persistencia parcial', async () => {
      const res = await request(ghost.app)
        .post('/incidents')
        .set('X-Force-Error', '1')
        .send(baseBody)
        .expect(500);

      expect(res.body).toEqual({
        code: 'internal_error',
        message: 'Internal server error',
        timestamp: expect.stringMatching(/-05:00$/),
        path: '/incidents',
      });
      expect(Object.keys(res.body)).toEqual([
        'code',
        'message',
        'timestamp',
        'path',
      ]);
      expect(ghost.incidents).toHaveLength(0);
      expect(ghost.outbox).toHaveLength(0);
    });
  });

  it('NF-01: p95 por debajo de 500 ms en 1000 peticiones', async () => {
    const durations: number[] = [];
    for (let batch = 0; batch < 50; batch += 1) {
      await Promise.all(
        Array.from({ length: 20 }, async () => {
          const started = performance.now();
          await request(ghost.app).post('/incidents').send(baseBody).expect(201);
          durations.push(performance.now() - started);
        }),
      );
    }

    durations.sort((a, b) => a - b);
    const p95 = durations[Math.floor(durations.length * 0.95)] ?? 0;
    expect(durations).toHaveLength(1000);
    expect(p95).toBeLessThan(500);
  });
});
