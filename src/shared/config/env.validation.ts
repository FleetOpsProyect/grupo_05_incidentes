import * as Joi from 'joi';

const httpUrl = Joi.string().uri({ scheme: ['http', 'https'] });

// Obligatoria solo en producción para que desarrollo y pruebas arranquen con DATABASE_URL.
const REQUIRED_IN_PRODUCTION = { is: 'production', then: Joi.required() };

export const envValidationSchema = Joi.object({
  NODE_ENV: Joi.string()
    .valid('development', 'test', 'production')
    .default('development'),
  PORT: Joi.number().port().default(3000),
  TZ: Joi.string().default('America/Bogota'),
  DATABASE_URL: Joi.string()
    .uri({ scheme: ['postgresql', 'postgres'] })
    .required(),
  SWAGGER_ENABLED: Joi.boolean().default(true),
  // Expone GET /incidents/{id}/events para inspeccionar eventos en pruebas. Off en producción.
  EVENTS_DEBUG_ENABLED: Joi.boolean().default(false),
  LOG_LEVEL: Joi.string()
    .valid('fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent')
    .default('info'),

  ASSIGNMENTS_BASE_URL: httpUrl.when('NODE_ENV', REQUIRED_IN_PRODUCTION),
  VEHICLES_BASE_URL: httpUrl.when('NODE_ENV', REQUIRED_IN_PRODUCTION),
  // Ruta pendiente de confirmar con Vehículos (HU_FLEETOPS_INC_03); configurable y no fijada.
  VEHICLES_ROUTE: Joi.string().pattern(/^\//).default('/vehicles'),
  // Timeout de las llamadas HTTP (HU_FLEETOPS_INC_07). Menor que el timeout del
  // circuit breaker, que opossum arranca con HTTP_TIMEOUT_MS + margen.
  HTTP_TIMEOUT_MS: Joi.number().integer().min(100).default(3000),
  // Bulkhead: sockets máximos del agente HTTP de cada dependencia.
  HTTP_AGENT_MAX_SOCKETS: Joi.number().integer().min(1).default(10),
  CIRCUIT_BREAKER_ERROR_THRESHOLD: Joi.number()
    .integer()
    .min(1)
    .max(100)
    .default(50),
  // Valor inicial confirmado en v1.3: 30 s para permitir la llamada de prueba.
  CIRCUIT_BREAKER_RESET_TIMEOUT_MS: Joi.number()
    .integer()
    .min(1000)
    .default(30000),
  // Bulkhead: conexiones máximas del pool de PostgreSQL (independiente de HTTP y SNS).
  DB_POOL_MAX: Joi.number().integer().min(1).default(10),

  // Tolerancia de reported_at frente a la hora actual (HU_FLEETOPS_INC_01, regla 422).
  REPORTED_AT_FUTURE_TOLERANCE_MS: Joi.number()
    .integer()
    .min(0)
    .default(300000),

  AWS_REGION: Joi.string().default('us-east-1'),
  SNS_TOPIC_ARN: Joi.string()
    .pattern(/^arn:aws:sns:[a-z0-9-]+:\d{12}:fleetops_incident_events$/)
    .when('NODE_ENV', REQUIRED_IN_PRODUCTION),
  // Solo local (LocalStack); vacío en EC2.
  AWS_ENDPOINT_URL: Joi.string().uri().allow(''),
  OUTBOX_POLL_INTERVAL_MS: Joi.number().integer().min(1000).default(5000),
});
