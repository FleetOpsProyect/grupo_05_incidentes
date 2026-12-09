import { Module } from '@nestjs/common';
import { MetricsModule } from '../metrics/metrics.module';
import { IncidentsController } from './api/incidents.controller';
import { EventsDebugGuard } from './api/events-debug.guard';
import { IncidentService } from './application/incident.service';
import { ASSIGNMENTS_GATEWAY } from './application/ports/assignments.gateway.port';
import { EVENT_PUBLISHER } from './application/ports/event.publisher.port';
import { INCIDENT_REPOSITORY } from './application/ports/incident.repository.port';
import { VEHICLES_GATEWAY } from './application/ports/vehicles.gateway.port';
import { AssignmentInProgressValidator } from './application/validation/assignment-in-progress.validator';
import { ReportedAtNotInFutureValidator } from './application/validation/reported-at-not-in-future.validator';
import { VehicleExistsValidator } from './application/validation/vehicle-exists.validator';
import { IncidentEventFactory } from './domain/incident-event.factory';
import { AssignmentsHttpClient } from './infrastructure/assignments-http.client';
import {
  assignmentsHttpProvider,
  vehiclesHttpProvider,
} from './infrastructure/http-clients.providers';
import { OutboxPublisher } from './infrastructure/outbox.publisher';
import { PrismaIncidentRepository } from './infrastructure/prisma-incident.repository';
import { SnsEventPublisher } from './infrastructure/sns-event.publisher';
import { VehiclesHttpClient } from './infrastructure/vehicles-http.client';

@Module({
  imports: [MetricsModule],
  controllers: [IncidentsController],
  providers: [
    IncidentService,
    IncidentEventFactory,
    EventsDebugGuard,
    ReportedAtNotInFutureValidator,
    AssignmentInProgressValidator,
    VehicleExistsValidator,
    OutboxPublisher,
    // Bulkhead: un HttpService (y un agente con maxSockets) por dependencia.
    assignmentsHttpProvider,
    vehiclesHttpProvider,
    { provide: INCIDENT_REPOSITORY, useClass: PrismaIncidentRepository },
    { provide: ASSIGNMENTS_GATEWAY, useClass: AssignmentsHttpClient },
    { provide: VEHICLES_GATEWAY, useClass: VehiclesHttpClient },
    { provide: EVENT_PUBLISHER, useClass: SnsEventPublisher },
  ],
})
export class IncidentsModule {}
