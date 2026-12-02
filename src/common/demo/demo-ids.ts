/**
 * Identificadores del escenario de demostración (datos de prueba).
 *
 * Los ejemplos de Swagger usan estos valores. Los que el sistema genera al
 * crear el dato (estudiantes, rutas, paradas, zonas, alertas...) se
 * reemplazan en el documento OpenAPI por el ID real creado al arrancar
 * (ver DemoScenario), de modo que "Try it out → Execute" funcione sin editar
 * nada. Los demás (viajes, coordinadora, dispositivo) se registran tal cual.
 */
export const DEMO_IDS = {
  // Catálogos fijos del sistema
  COLEGIO: "018e38d9-3f00-7200-a000-000000000002",
  EMPRESA: "018e38d9-3f00-7200-a000-000000000003",
  VEHICULO: "018e38d9-3f00-7200-a000-000000000010",
  ZONA_SEDE: "018e38d9-3f00-7200-a000-000000000090",

  // Estudiantes (expedientes cifrados)
  ESTUDIANTE_1: "018e38d9-3f00-7200-a000-000000001001",
  ESTUDIANTE_2: "018e38d9-3f00-7200-a000-000000001002",
  ESTUDIANTE_3: "018e38d9-3f00-7200-a000-000000001003",
  ESTUDIANTE_4: "018e38d9-3f00-7200-a000-000000001004",
  ESTUDIANTE_5: "018e38d9-3f00-7200-a000-000000001005",
  ESTUDIANTE_6: "018e38d9-3f00-7200-a000-000000001006",

  // Rutas, paradas, asignaciones y zonas
  RUTA_MANANA: "018e38d9-3f00-7200-a000-000000000201",
  RUTA_TARDE: "018e38d9-3f00-7200-a000-000000000202",
  RUTA_ELIMINABLE: "018e38d9-3f00-7200-a000-000000000299",
  PARADA_1: "018e38d9-3f00-7200-a000-000000000401",
  PARADA_2: "018e38d9-3f00-7200-a000-000000000402",
  PARADA_3: "018e38d9-3f00-7200-a000-000000000403",
  PARADA_TARDE_3: "018e38d9-3f00-7200-a000-000000000413",
  ASIGNACION: "018e38d9-3f00-7200-a000-000000000701",
  ZONA: "018e38d9-3f00-7200-a000-000000000601",
  ZONA_ELIMINABLE: "018e38d9-3f00-7200-a000-000000000602",

  // Operación (se registran con este mismo ID)
  VIAJE_MANANA: "018e38d9-3f00-7200-a000-000000000301",
  VIAJE_TARDE: "018e38d9-3f00-7200-a000-000000000501",
  VIAJE_PROGRAMADO: "018e38d9-3f00-7200-a000-000000000101",
  COORDINADORA: "018e38d9-3f00-7200-a000-000000009001",
  DISPOSITIVO_MONITORA: "018e38d9-3f00-7200-a000-0000000d0001",

  // Generados por los servicios al sembrar
  ALERTA_JUDICIAL: "018e38d9-3f00-7200-a000-000000000901",
  SOLICITUD_OCASIONAL: "018e38d9-3f00-7200-a000-000000000801",

  // Facturación (Issue #18)
  ACUDIENTE_TITULAR: "018e38d9-3f00-7200-a000-0000000a0001",
  FACTURA: "018e38d9-3f00-7200-a000-0000000b0001",
} as const;

/** Códigos QR impresos en el carné (el sistema guarda solo su SHA-256). */
export const DEMO_QR = {
  ESTUDIANTE_1: "QR-EST-2026-0001",
  ESTUDIANTE_2: "QR-EST-2026-0002",
  ESTUDIANTE_3: "QR-EST-2026-0003",
} as const;

/** Documentos de identidad del escenario. */
export const DEMO_DOCS = {
  ESTUDIANTE_1: "1088000001",
  ACUDIENTE_ESTUDIANTE_1: "1088123456",
  RESTRINGIDO_ESTUDIANTE_4: "79123456",
} as const;
