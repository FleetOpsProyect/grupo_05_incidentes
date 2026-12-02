// ISO 8601 con hora y offset obligatorio (Z o ±hh:mm). `@IsISO8601` solo acepta también fechas sin offset,
// que se interpretarían en la zona del servidor y darían resultados ambiguos.
export const ISO_8601_WITH_OFFSET =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;
