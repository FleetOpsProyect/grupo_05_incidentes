import { HttpService } from '@nestjs/axios';
import type { Provider } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import axios from 'axios';
import { Agent as HttpAgent } from 'node:http';
import { Agent as HttpsAgent } from 'node:https';

// Bulkhead (HU_FLEETOPS_INC_07): cada dependencia tiene su propio HttpService, su
// propio agente HTTP y su propio pool de sockets. Así, si Asignaciones consume
// todos sus sockets, Vehículos sigue teniendo los suyos (y viceversa).
export const ASSIGNMENTS_HTTP = Symbol('ASSIGNMENTS_HTTP');
export const VEHICLES_HTTP = Symbol('VEHICLES_HTTP');

function createDependencyHttpService(config: ConfigService): HttpService {
  const maxSockets = config.getOrThrow<number>('HTTP_AGENT_MAX_SOCKETS');
  return new HttpService(
    axios.create({
      timeout: config.getOrThrow<number>('HTTP_TIMEOUT_MS'),
      httpAgent: new HttpAgent({ maxSockets, keepAlive: true }),
      httpsAgent: new HttpsAgent({ maxSockets, keepAlive: true }),
    }),
  );
}

export const assignmentsHttpProvider: Provider = {
  provide: ASSIGNMENTS_HTTP,
  inject: [ConfigService],
  useFactory: createDependencyHttpService,
};

export const vehiclesHttpProvider: Provider = {
  provide: VEHICLES_HTTP,
  inject: [ConfigService],
  useFactory: createDependencyHttpService,
};
