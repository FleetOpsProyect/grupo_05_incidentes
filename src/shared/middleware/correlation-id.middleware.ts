import { Injectable, NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { ClsService } from 'nestjs-cls';
import {
  AUTHORIZATION_KEY,
  CORRELATION_ID_KEY,
} from '../context/correlation-context';

// El id lo genera ClsModule (idGenerator = resolveCorrelationId); aquí se guarda en el
// contexto de la petición junto con el token Bearer, y el id se devuelve en la cabecera.
@Injectable()
export class CorrelationIdMiddleware implements NestMiddleware {
  constructor(private readonly cls: ClsService) {}

  use(req: Request, res: Response, next: NextFunction): void {
    const correlationId = this.cls.getId();
    this.cls.set(CORRELATION_ID_KEY, correlationId);
    if (typeof req.headers?.authorization === 'string') {
      this.cls.set(AUTHORIZATION_KEY, req.headers.authorization);
    }
    res.setHeader('X-Correlation-Id', correlationId);
    next();
  }
}
