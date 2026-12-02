import { Severity } from '../../domain/severity';
import {
  VehicleSummary,
  VehiclesGateway,
} from '../ports/vehicles.gateway.port';
import { CreateIncidentContext } from './create-incident.context';
import { VehicleExistsValidator } from './vehicle-exists.validator';

// HU_FLEETOPS_INC_03: validar que el vehículo de la asignación exista en Vehículos (G7).
describe('VehicleExistsValidator', () => {
  const VEHICLE_ID = '33333333-3333-4333-8333-333333333333';
  const findById = jest.fn<
    ReturnType<VehiclesGateway['findById']>,
    Parameters<VehiclesGateway['findById']>
  >();
  const validator = new VehicleExistsValidator({ findById });

  const context = (
    overrides: Partial<CreateIncidentContext> = {},
  ): CreateIncidentContext => ({
    assignmentId: '22222222-2222-4222-8222-222222222222',
    severity: Severity.Minor,
    description: 'd',
    reportedAt: new Date(),
    vehicleId: VEHICLE_ID,
    driverId: '44444444-4444-4444-8444-444444444444',
    ...overrides,
  });

  const vehicle = (status: string): VehicleSummary => ({
    id: VEHICLE_ID,
    status,
  });

  beforeEach(() => {
    findById.mockReset();
  });

  // CA: consulta el detalle del vehículo tomado de la asignación.
  it('consulta el vehículo por el vehicle_id del contexto', async () => {
    findById.mockResolvedValue(vehicle('ACTIVE'));

    await validator.handle(context());

    expect(findById).toHaveBeenCalledTimes(1);
    expect(findById).toHaveBeenCalledWith(VEHICLE_ID);
  });

  // CA: Vehículos responde 404 → 404 vehicle_not_found.
  it('responde 404 vehicle_not_found si el vehículo no existe', async () => {
    findById.mockResolvedValue(null);

    await expect(validator.handle(context())).rejects.toMatchObject({
      status: 404,
      response: { code: 'vehicle_not_found' },
    });
  });

  // CA: solo se valida la existencia, no el estado del vehículo.
  it.each(['ACTIVE', 'BLOCKED', 'IN_MAINTENANCE', 'DELETED', 'unknown'])(
    'acepta un vehículo existente con estado %s',
    async (status) => {
      findById.mockResolvedValue(vehicle(status));

      await expect(validator.handle(context())).resolves.toBeUndefined();
    },
  );

  // CA: si Vehículos no responde el error de dependencia se propaga (503 lo arma el adaptador).
  it('propaga el error de dependencia no disponible', async () => {
    findById.mockRejectedValue(new Error('dependency_unavailable'));

    await expect(validator.handle(context())).rejects.toThrow(
      'dependency_unavailable',
    );
  });

  // El validador va después del de asignación: sin vehicle_id es un error de programación (500).
  it('falla si se ejecuta antes de resolver el vehicle_id de la asignación', async () => {
    await expect(
      validator.handle(context({ vehicleId: undefined })),
    ).rejects.toThrow('vehicle_id');
    expect(findById).not.toHaveBeenCalled();
  });

  it('sigue con el siguiente validador cuando el vehículo existe', async () => {
    findById.mockResolvedValue(vehicle('ACTIVE'));
    const seen: string[] = [];
    class Next extends VehicleExistsValidator {
      constructor() {
        super({ findById });
      }

      protected override validate(): Promise<void> {
        seen.push('next');
        return Promise.resolve();
      }
    }
    validator.setNext(new Next());

    await validator.handle(context());

    expect(seen).toEqual(['next']);
  });
});
