import { RoleEnum } from "@common/enums/role.enum";
import {
  CreateRouteInput,
  CreateStopInput,
} from "../routes/domain/route-definition.port";
import { RouteShift } from "../routes/domain/route.entity";

export type DevRoute = Omit<CreateRouteInput, "id_colegio" | "id_empresa"> & {
  paradas: CreateStopInput[];
};

/**
 * Datos ficticios para desarrollo y demostraciones. Nombres y documentos
 * inventados; coordenadas reales de Pereira (Risaralda) en WGS84 [lng, lat].
 */

export const DEV_SEED_ROLES: ReadonlyArray<{ rol: string; alias: string }> = [
  { rol: RoleEnum.COORDINADORA_CONVIVENCIA, alias: "coordinacion" },
  { rol: RoleEnum.RECTORIA, alias: "rectoria" },
  { rol: RoleEnum.GERENCIA_TRANSPORTE, alias: "gerencia" },
  { rol: RoleEnum.JEFE_OPERACIONES, alias: "operaciones" },
  { rol: RoleEnum.ADMINISTRADOR_CARTERA, alias: "cartera" },
  { rol: RoleEnum.MONITORA, alias: "monitora" },
  { rol: RoleEnum.CONDUCTOR, alias: "conductor" },
  { rol: RoleEnum.ACUDIENTE, alias: "acudiente" },
];

export const DEV_STUDENTS = [
  {
    codigo_institucional: "EST-2026-001",
    nombre_completo: "Mateo Gómez Restrepo",
    documento_identidad: "1088000001",
    direccion: "Calle 14 # 7-30, Pereira",
    condiciones_medicas: "Asma leve; inhalador en la maleta.",
    grado: "4A",
  },
  {
    codigo_institucional: "EST-2026-002",
    nombre_completo: "Valentina Ríos Ospina",
    documento_identidad: "1088000002",
    direccion: "Carrera 8 # 21-15, Pereira",
    grado: "5B",
  },
  {
    codigo_institucional: "EST-2026-003",
    nombre_completo: "Samuel Arango Vélez",
    documento_identidad: "1088000003",
    direccion: "Avenida 30 de Agosto # 45-60, Pereira",
    condiciones_medicas: "Alergia al maní.",
    grado: "3A",
  },
  {
    codigo_institucional: "EST-2026-004",
    nombre_completo: "Isabella Cardona Mejía",
    documento_identidad: "1088000004",
    direccion: "Calle 50 # 12-08, Dosquebradas",
    grado: "6A",
  },
  {
    codigo_institucional: "EST-2026-005",
    nombre_completo: "Martín Londoño Giraldo",
    documento_identidad: "1088000005",
    direccion: "Barrio Cuba, Manzana 5 Casa 12, Pereira",
    grado: "2B",
  },
  {
    codigo_institucional: "EST-2026-006",
    nombre_completo: "Sofía Henao Castaño",
    documento_identidad: "1088000006",
    direccion: "Carrera 15 # 4-22, Pereira",
    condiciones_medicas: "Usa lentes; diabetes tipo 1 (glucómetro en la maleta).",
    grado: "7A",
  },
];

export const DEV_ROUTES: DevRoute[] = [
  {
    codigo: "RUTA-DEV-01",
    nombre: "Ruta Centro - San Benito",
    jornada: RouteShift.MANANA,
    origen_nombre: "Plaza de Bolívar, Pereira",
    destino_nombre: "Colegio San Benito del Otún",
    polilinea_oficial: {
      type: "LineString",
      coordinates: [
        [-75.6961, 4.8143],
        [-75.6905, 4.8121],
        [-75.6842, 4.8098],
        [-75.6771, 4.8069],
      ],
    },
    paradas: [
      {
        nombre: "Plaza de Bolívar",
        orden_secuencia: 1,
        punto_geografico: { type: "Point", coordinates: [-75.6961, 4.8143] },
        horario_estimado: "06:20:00",
        radio_metros: 50,
      },
      {
        nombre: "Parque El Lago",
        orden_secuencia: 2,
        punto_geografico: { type: "Point", coordinates: [-75.6905, 4.8121] },
        horario_estimado: "06:30:00",
        radio_metros: 50,
      },
      {
        nombre: "Avenida Circunvalar",
        orden_secuencia: 3,
        punto_geografico: { type: "Point", coordinates: [-75.6842, 4.8098] },
        horario_estimado: "06:40:00",
        radio_metros: 50,
      },
    ],
  },
  {
    codigo: "RUTA-DEV-02",
    nombre: "Ruta Cuba - San Benito",
    jornada: RouteShift.TARDE,
    origen_nombre: "Colegio San Benito del Otún",
    destino_nombre: "Barrio Cuba, Pereira",
    polilinea_oficial: {
      type: "LineString",
      coordinates: [
        [-75.6771, 4.8069],
        [-75.7012, 4.7985],
        [-75.7208, 4.7921],
        [-75.7365, 4.7889],
      ],
    },
    paradas: [
      {
        nombre: "Terminal de Transportes",
        orden_secuencia: 1,
        punto_geografico: { type: "Point", coordinates: [-75.7012, 4.7985] },
        horario_estimado: "13:10:00",
        radio_metros: 60,
      },
      {
        nombre: "Avenida de las Américas",
        orden_secuencia: 2,
        punto_geografico: { type: "Point", coordinates: [-75.7208, 4.7921] },
        horario_estimado: "13:25:00",
        radio_metros: 60,
      },
      {
        nombre: "Parque de Cuba",
        orden_secuencia: 3,
        punto_geografico: { type: "Point", coordinates: [-75.7365, 4.7889] },
        horario_estimado: "13:40:00",
        radio_metros: 60,
      },
    ],
  },
];
