import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsOptional, IsString, IsUUID, MaxLength } from "class-validator";
import { DEMO_IDS } from "@common/demo/demo-ids";

export class RequestOccasionalPassengerDto {
  @ApiProperty({
    description: "UUID del estudiante para quien se solicita el cupo ocasional",
    example: DEMO_IDS.ESTUDIANTE_1,
  })
  @IsUUID()
  id_estudiante!: string;

  @ApiProperty({
    description: "UUID del viaje programado en el cual se solicita el cupo",
    example: DEMO_IDS.VIAJE_PROGRAMADO,
  })
  @IsUUID()
  id_viaje!: string;

  @ApiPropertyOptional({
    description: "Motivo académico o familiar de la solicitud ocasional",
    example: "Actividad académica extracurricular autorizada por acudiente.",
    maxLength: 500,
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  motivo?: string;
}

export class ApproveOccasionalPassengerDto {
  @ApiProperty({
    description: "UUID de la solicitud de pasajero ocasional en estado RADICADA",
    example: DEMO_IDS.SOLICITUD_OCASIONAL,
  })
  @IsUUID()
  id_pasajero_ocasional!: string;

  @ApiPropertyOptional({
    description:
      "UUID explícito del perfil coordinador (si se omite, se resuelve a partir del usuario autenticado)",
    example: DEMO_IDS.COORDINADORA,
  })
  @IsOptional()
  @IsUUID()
  id_coordinador?: string;
}
