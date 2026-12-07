import { envValidationSchema } from './env.validation';

const DATABASE_URL = 'postgresql://u:p@localhost:5432/db?schema=public';

describe('envValidationSchema', () => {
  it('aplica valores por defecto', () => {
    const { error, value } = envValidationSchema.validate({
      DATABASE_URL,
    });

    expect(error).toBeUndefined();
    expect(value).toMatchObject({
      NODE_ENV: 'development',
      PORT: 3000,
      TZ: 'America/Bogota',
      SWAGGER_ENABLED: true,
      LOG_LEVEL: 'info',
      HTTP_TIMEOUT_MS: 3000,
      HTTP_AGENT_MAX_SOCKETS: 10,
      CIRCUIT_BREAKER_ERROR_THRESHOLD: 50,
      CIRCUIT_BREAKER_RESET_TIMEOUT_MS: 30000,
      VEHICLES_ROUTE: '/vehicles',
      DB_POOL_MAX: 10,
      AWS_REGION: 'us-east-1',
      OUTBOX_POLL_INTERVAL_MS: 5000,
      REPORTED_AT_FUTURE_TOLERANCE_MS: 300000,
    });
  });

  it('valida la configuración de resiliencia (timeout, umbral, reset y bulkhead)', () => {
    const ok = envValidationSchema.validate({
      DATABASE_URL,
      HTTP_TIMEOUT_MS: '3000',
      HTTP_AGENT_MAX_SOCKETS: '15',
      CIRCUIT_BREAKER_ERROR_THRESHOLD: '60',
      CIRCUIT_BREAKER_RESET_TIMEOUT_MS: '30000',
      DB_POOL_MAX: '20',
    });
    expect(ok.error).toBeUndefined();
    expect(ok.value).toMatchObject({
      HTTP_TIMEOUT_MS: 3000,
      HTTP_AGENT_MAX_SOCKETS: 15,
      CIRCUIT_BREAKER_ERROR_THRESHOLD: 60,
      CIRCUIT_BREAKER_RESET_TIMEOUT_MS: 30000,
      DB_POOL_MAX: 20,
    });

    for (const bad of [
      { HTTP_AGENT_MAX_SOCKETS: '0' },
      { CIRCUIT_BREAKER_ERROR_THRESHOLD: '101' },
      { CIRCUIT_BREAKER_RESET_TIMEOUT_MS: '999' },
      { DB_POOL_MAX: '0' },
    ]) {
      const { error } = envValidationSchema.validate({
        DATABASE_URL,
        ...bad,
      });
      expect(error).toBeDefined();
    }
  });

  it('acepta una tolerancia de reported_at configurada y rechaza valores inválidos', () => {
    const ok = envValidationSchema.validate({
      DATABASE_URL,
      REPORTED_AT_FUTURE_TOLERANCE_MS: '60000',
    });
    expect(ok.value).toMatchObject({ REPORTED_AT_FUTURE_TOLERANCE_MS: 60000 });

    for (const bad of ['-1', 'abc', '1.5']) {
      const { error } = envValidationSchema.validate({
        DATABASE_URL,
        REPORTED_AT_FUTURE_TOLERANCE_MS: bad,
      });
      expect(error).toBeDefined();
    }
  });

  it('convierte PORT y SWAGGER_ENABLED desde texto', () => {
    const { value } = envValidationSchema.validate({
      DATABASE_URL,
      PORT: '4000',
      SWAGGER_ENABLED: 'false',
    });

    expect(value).toMatchObject({ PORT: 4000, SWAGGER_ENABLED: false });
  });

  it('exige DATABASE_URL', () => {
    const { error } = envValidationSchema.validate({});

    expect(error?.message).toContain('"DATABASE_URL" is required');
  });

  it('rechaza una DATABASE_URL que no es PostgreSQL', () => {
    const { error } = envValidationSchema.validate({
      DATABASE_URL: 'mysql://u:p@localhost/db',
    });

    expect(error).toBeDefined();
  });

  it('rechaza un NODE_ENV desconocido', () => {
    const { error } = envValidationSchema.validate({
      DATABASE_URL,
      NODE_ENV: 'staging',
    });

    expect(error).toBeDefined();
  });

  it('rechaza un SNS_TOPIC_ARN que no es el topic fleetops_incident_events', () => {
    const { error } = envValidationSchema.validate({
      DATABASE_URL,
      SNS_TOPIC_ARN: 'arn:aws:sns:us-east-1:000000000000:incident-events',
    });

    expect(error).toBeDefined();
  });

  it('exige URLs de dependencias y SNS_TOPIC_ARN solo en producción', () => {
    const { error } = envValidationSchema.validate(
      { DATABASE_URL, NODE_ENV: 'production' },
      { abortEarly: false },
    );

    expect(error?.details.map((d) => d.path[0])).toEqual([
      'ASSIGNMENTS_BASE_URL',
      'VEHICLES_BASE_URL',
      'SNS_TOPIC_ARN',
    ]);
  });

  it('acepta AWS_ENDPOINT_URL vacío y una configuración completa de producción', () => {
    const { error } = envValidationSchema.validate({
      DATABASE_URL,
      NODE_ENV: 'production',
      ASSIGNMENTS_BASE_URL: 'http://assignments:3001',
      VEHICLES_BASE_URL: 'http://vehicles:3002',
      SNS_TOPIC_ARN:
        'arn:aws:sns:us-east-1:123456789012:fleetops_incident_events',
      AWS_ENDPOINT_URL: '',
    });

    expect(error).toBeUndefined();
  });
});
