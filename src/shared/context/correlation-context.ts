import { randomUUID } from 'node:crypto';
import type { Request } from 'express';
import { ClsServiceManager } from 'nestjs-cls';

export const CORRELATION_ID_KEY = 'correlationId';
export const CORRELATION_ID_HEADER = 'x-correlation-id';
// Token Bearer de la petición en curso: se reenvía a dependencias que pasan por el API Gateway.
export const AUTHORIZATION_KEY = 'authorization';

/** Usa la cabecera X-Correlation-Id de la petición o genera un UUID si falta o está vacía. */
export function resolveCorrelationId(req: Pick<Request, 'headers'>): string {
  const incoming = req.headers[CORRELATION_ID_HEADER];
  return typeof incoming === 'string' && incoming.trim() !== ''
    ? incoming
    : randomUUID();
}

/** Correlation id de la petición en curso, disponible en cualquier capa sin pasarlo por parámetro. */
export function getCorrelationId(): string | undefined {
  return ClsServiceManager.getClsService().get<string>(CORRELATION_ID_KEY);
}

/** Cabecera Authorization de la petición en curso (para reenviarla al llamar por el gateway). */
export function getRequestAuthorization(): string | undefined {
  return ClsServiceManager.getClsService().get<string>(AUTHORIZATION_KEY);
}
