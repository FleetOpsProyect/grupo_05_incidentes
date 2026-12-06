import { NotImplementedException } from '@nestjs/common';
import { VehiclesHttpClient } from './vehicles-http.client';

// Mientras las HU no los implementen, los componentes de infraestructura responden 501.
describe('placeholder 501 — borrar al implementar la HU', () => {
  // TODO(HU_FLEETOPS_INC_03): reemplazar por pruebas reales de esta HU (consulta del vehículo).
  it('VehiclesHttpClient.findById responde 501', async () => {
    await expect(new VehiclesHttpClient().findById('v')).rejects.toBeInstanceOf(
      NotImplementedException,
    );
  });
});
