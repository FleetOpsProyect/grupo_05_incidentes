import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import type { Agent as HttpAgent } from 'node:http';
import {
  assignmentsHttpProvider,
  vehiclesHttpProvider,
} from './http-clients.providers';

interface HttpServiceFactoryProvider {
  useFactory: (config: ConfigService) => HttpService;
}

describe('http-clients.providers (bulkhead HU_FLEETOPS_INC_07)', () => {
  const config = {
    getOrThrow: jest.fn((key: string) => {
      if (key === 'HTTP_AGENT_MAX_SOCKETS') return 10;
      if (key === 'HTTP_TIMEOUT_MS') return 3000;
      throw new Error(`config inesperada: ${key}`);
    }),
  } as unknown as ConfigService;

  function build(provider: unknown): HttpService {
    return (provider as HttpServiceFactoryProvider).useFactory(config);
  }

  it('crea un HttpService independiente por dependencia', () => {
    const assignments = build(assignmentsHttpProvider);
    const vehicles = build(vehiclesHttpProvider);

    expect(assignments).toBeInstanceOf(HttpService);
    expect(vehicles).toBeInstanceOf(HttpService);
    expect(assignments).not.toBe(vehicles);
  });

  it('cada dependencia tiene su propio agente HTTP con el maxSockets configurado', () => {
    const assignments = build(assignmentsHttpProvider).axiosRef.defaults;
    const vehicles = build(vehiclesHttpProvider).axiosRef.defaults;

    expect(assignments.timeout).toBe(3000);
    expect(vehicles.timeout).toBe(3000);
    expect(assignments.httpAgent).not.toBe(vehicles.httpAgent);
    expect((assignments.httpAgent as HttpAgent).maxSockets).toBe(10);
    expect((vehicles.httpAgent as HttpAgent).maxSockets).toBe(10);
  });
});
