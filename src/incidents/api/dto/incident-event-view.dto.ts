import { ApiProperty } from '@nestjs/swagger';

// Vista de un evento de outbox para pruebas (solo-dev). Muestra que el incidente jaló los datos
// de Asignaciones (data.vehicle_id/driver_id) y que se publicó a SNS (published_at + message_id).
export class IncidentEventViewDto {
  @ApiProperty({ example: '9f1c0e2a-8b7d-4c3e-9a1f-2b3c4d5e6f70' })
  event_id: string;

  @ApiProperty({
    example: 'minor_incident_reported_event',
    description: 'minor_incident_reported_event | severe_incident_reported_event',
  })
  event_type: string;

  @ApiProperty({ example: '2026-10-28T09:30:00.000-05:00' })
  occurred_at: string;

  @ApiProperty({ example: 'a1b2c3d4-...' })
  correlation_id: string;

  @ApiProperty({
    description:
      'Payload del evento. Incluye vehicle_id y driver_id tomados de Asignaciones (G2).',
    example: {
      incident_id: '...',
      assignment_id: '...',
      vehicle_id: 'a72991b9-...',
      driver_id: '9d7852c8-...',
      severity: 'minor',
    },
  })
  data: unknown;

  @ApiProperty({
    nullable: true,
    example: '2026-10-28T09:30:02.000-05:00',
    description: 'null mientras el outbox no lo ha publicado a SNS.',
  })
  published_at: string | null;

  @ApiProperty({ nullable: true, description: 'MessageId devuelto por SNS.' })
  message_id: string | null;

  @ApiProperty({ example: 0 })
  attempts: number;

  @ApiProperty({ nullable: true })
  last_error: string | null;
}
