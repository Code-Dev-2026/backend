import { ApiProperty } from "@nestjs/swagger";
import { IsIn, IsUUID } from "class-validator";
import { DEMO_IDS } from "@common/demo/demo-ids";

export const TRIP_DIRECTIONS = ["IDA_COLEGIO", "REGRESO_CASA"] as const;

/** Programación de una instancia de viaje (ruta + vehículo + tripulación). */
export class DispatchTripDto {
  @ApiProperty({ example: DEMO_IDS.RUTA_MANANA })
  @IsUUID("all", { message: "id_ruta debe ser un UUID válido." })
  id_ruta!: string;

  @ApiProperty({ example: DEMO_IDS.VEHICULO })
  @IsUUID("all", { message: "id_vehiculo debe ser un UUID válido." })
  id_vehiculo!: string;

  @ApiProperty({ example: "018e38d9-3f00-7200-a000-000000000050" })
  @IsUUID("all", { message: "id_conductor debe ser un UUID válido." })
  id_conductor!: string;

  @ApiProperty({ example: "018e38d9-3f00-7200-a000-000000000060" })
  @IsUUID("all", { message: "id_monitora debe ser un UUID válido." })
  id_monitora!: string;

  @ApiProperty({ enum: TRIP_DIRECTIONS, example: "IDA_COLEGIO" })
  @IsIn(TRIP_DIRECTIONS, { message: "sentido debe ser IDA_COLEGIO o REGRESO_CASA." })
  sentido!: (typeof TRIP_DIRECTIONS)[number];
}
