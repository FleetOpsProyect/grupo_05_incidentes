'use strict';
// Dobles locales de Asignaciones (G2) y Vehículos (G7) para las pruebas de seguridad.
// Solo sirven datos ficticios y GET. No dependen de paquetes: node:http.
//
//   node security/mocks/server.js
//
// Variables (todas opcionales):
//   ASSIGNMENTS_PORT (3001)  VEHICLES_PORT (3002)
//   ASSIGNMENT_STATUS_UPPERCASE=true  responde "IN_PROGRESS" en vez de "in_progress"
//                                      (para comprobar qué pasa si G2 usa mayúsculas)

const http = require('node:http');

const ASSIGNMENTS_PORT = Number(process.env.ASSIGNMENTS_PORT || 3001);
const VEHICLES_PORT = Number(process.env.VEHICLES_PORT || 3002);
const UPPERCASE = process.env.ASSIGNMENT_STATUS_UPPERCASE === 'true';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KNOWN_VEHICLE = '3451d013-5675-46ad-b25b-55dd78572976';
const KNOWN_DRIVER = '9a1f0c52-3b7e-4d6a-8c21-5e4f7a9b0c13';
const MISSING_VEHICLE = '00000000-0000-4000-8000-000000000404';

// IDs de prueba (también citados en security/strix/instruction.md).
const ASSIGNMENTS = {
  // ID de ejemplo del contrato OpenAPI: así ZAP llega con sus payloads hasta la inserción en BD.
  '3f2b8c1e-5a7d-4e0b-9c64-1d2e3f4a5b6c': {
    status: 'in_progress',
    vehicle_id: KNOWN_VEHICLE,
    driver_id: KNOWN_DRIVER,
  },
  '0b9e5d2a-7c41-4f3e-8a6d-1e2f3a4b5c6d': {
    status: 'in_progress',
    vehicle_id: KNOWN_VEHICLE,
    driver_id: KNOWN_DRIVER,
  },
  '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f': {
    status: 'finished',
    vehicle_id: KNOWN_VEHICLE,
    driver_id: KNOWN_DRIVER,
  },
  // Asignación en curso cuyo vehículo no existe en Vehículos: provoca 404 vehicle_not_found.
  '2d3e4f5a-6b7c-4d8e-9fa0-1b2c3d4e5f60': {
    status: 'in_progress',
    vehicle_id: MISSING_VEHICLE,
    driver_id: KNOWN_DRIVER,
  },
};

function send(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(payload),
  });
  res.end(payload);
}

function log(service, req, status) {
  // Sin cuerpos ni cabeceras de autorización: solo lo necesario para ver la trazabilidad.
  console.log(
    JSON.stringify({
      service,
      method: req.method,
      url: req.url,
      status,
      correlation_id: req.headers['x-correlation-id'] || null,
    }),
  );
}

const assignments = http.createServer((req, res) => {
  const match = /^\/assignment\/([^/?]+)$/.exec(req.url || '');
  let status = 404;
  if (req.method === 'GET' && match) {
    const found = ASSIGNMENTS[match[1].toLowerCase()];
    if (found) {
      status = 200;
      send(res, 200, {
        assignment_id: match[1],
        status: UPPERCASE ? found.status.toUpperCase() : found.status,
        vehicle_id: found.vehicle_id,
        driver_id: found.driver_id,
      });
      log('assignments', req, status);
      return;
    }
  }
  send(res, 404, { code: 'assignment_not_found' });
  log('assignments', req, status);
});

// Imita lo observado en el código de G7: 404 VEHICLE_NOT_FOUND para un vehículo desconocido o un id
// mal formado, y 500 INTERNAL_ERROR para una ruta que no existe (comportamiento inferido, no probado).
const vehicles = http.createServer((req, res) => {
  const match = /^\/vehicles\/([^/?]+)$/.exec(req.url || '');
  let status;
  if (req.method === 'GET' && match) {
    const id = match[1];
    if (UUID.test(id) && id.toLowerCase() === KNOWN_VEHICLE) {
      status = 200;
      send(res, 200, {
        vehicle_id: KNOWN_VEHICLE,
        plate: 'VZZ960',
        status: 'ACTIVE',
        deleted: false,
      });
    } else {
      status = 404;
      send(res, 404, {
        code: 'VEHICLE_NOT_FOUND',
        message: `No vehicle exists with id ${id}`,
      });
    }
  } else {
    status = 500;
    send(res, 500, { code: 'INTERNAL_ERROR', message: 'Unexpected error' });
  }
  log('vehicles', req, status);
});

assignments.listen(ASSIGNMENTS_PORT, '0.0.0.0', () =>
  console.log(`mock de Asignaciones en :${ASSIGNMENTS_PORT}`),
);
vehicles.listen(VEHICLES_PORT, '0.0.0.0', () =>
  console.log(`mock de Vehículos en :${VEHICLES_PORT}`),
);
