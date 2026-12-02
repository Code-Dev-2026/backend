import { ApiPropertyOptional } from "@nestjs/swagger";
import {
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsUUID,
  Matches,
  Max,
  Min,
} from "class-validator";

export class VerifyIntegrityQueryDto {
  @ApiPropertyOptional({
    description: "Máximo de eslabones a verificar desde el génesis.",
    default: 5000,
    minimum: 1,
    maximum: 10000000,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10_000_000)
  limite?: number;

  @ApiPropertyOptional({ enum: ["json", "pdf"], default: "json" })
  @IsOptional()
  @IsIn(["json", "pdf"])
  formato?: "json" | "pdf";
}

export class EvidenceReportQueryDto {
  @ApiPropertyOptional({ description: "Desde (ISO-8601, inclusive)." })
  @IsOptional()
  @IsISO8601({ strict: true })
  desde?: string;

  @ApiPropertyOptional({ description: "Hasta (ISO-8601, inclusive)." })
  @IsOptional()
  @IsISO8601({ strict: true })
  hasta?: string;

  @ApiPropertyOptional({
    description: "Tabla auditada (p. ej. incidente, historial_estado_custodia, evento_aplicacion).",
  })
  @IsOptional()
  @Matches(/^[a-z_]{1,60}$/)
  tabla?: string;

  @ApiPropertyOptional({ description: "UUID del registro auditado." })
  @IsOptional()
  @IsUUID()
  registro_id?: string;

  @ApiPropertyOptional({ default: 500, minimum: 1, maximum: 2000 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(2000)
  limite?: number;

  @ApiPropertyOptional({ enum: ["json", "pdf"], default: "pdf" })
  @IsOptional()
  @IsIn(["json", "pdf"])
  formato?: "json" | "pdf";
}
