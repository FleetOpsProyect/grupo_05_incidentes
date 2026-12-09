import { NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventsDebugGuard } from './events-debug.guard';

describe('EventsDebugGuard', () => {
  const guard = (enabled: boolean) =>
    new EventsDebugGuard({
      get: () => enabled,
    } as unknown as ConfigService);

  it('permite el acceso cuando EVENTS_DEBUG_ENABLED es true', () => {
    expect(guard(true).canActivate()).toBe(true);
  });

  it('responde 404 (oculto) cuando está deshabilitado', () => {
    expect(() => guard(false).canActivate()).toThrow(NotFoundException);
  });
});
