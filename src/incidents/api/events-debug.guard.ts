import {
  CanActivate,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

// Protege el endpoint de inspección de eventos. Está pensado solo para pruebas/demostración:
// si EVENTS_DEBUG_ENABLED no está activo responde 404, como si la ruta no existiera.
// La EC2 queda expuesta en 0.0.0.0, así que este flag es la única protección real: off en prod.
@Injectable()
export class EventsDebugGuard implements CanActivate {
  constructor(private readonly config: ConfigService) {}

  canActivate(): boolean {
    if (this.config.get<boolean>('EVENTS_DEBUG_ENABLED')) {
      return true;
    }
    throw new NotFoundException();
  }
}
