import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import {
  IsIn,
  IsInt,
  IsISO8601,
  IsNumber,
  IsOptional,
  IsUUID,
  IsUrl,
  Matches,
  Max,
  Min,
} from "class-validator";
import { METODOS_PAGO, MetodoPago } from "../domain/billing.types";

const CARTERA_ESTADOS = ["AL_DIA", "EN_MORA", "SUSPENDIDO", "EXONERADO", "INACTIVO"];

export class AbrirCarteraDto {
  @ApiProperty() @IsUUID() id_estudiante!: string;
  @ApiProperty() @IsUUID() id_acudiente_titular!: string;
}

export class ListarCarterasQueryDto {
  @ApiPropertyOptional({ enum: CARTERA_ESTADOS })
  @IsOptional()
  @IsIn(CARTERA_ESTADOS)
  estado?: "AL_DIA" | "EN_MORA" | "SUSPENDIDO" | "EXONERADO" | "INACTIVO";
}

export class EmitirFacturaDto {
  @ApiProperty() @IsUUID() id_estudiante!: string;

  @ApiProperty({ minimum: 1, maximum: 12 })
  @IsInt() @Min(1) @Max(12)
  periodo_mes!: number;

  @ApiProperty({ minimum: 2026 })
  @IsInt() @Min(2026) @Max(2100)
  periodo_anio!: number;

  @ApiProperty({ description: "Valor del servicio en COP." })
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(9_999_999_999)
  subtotal!: number;

  @ApiPropertyOptional({ default: 0 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(9_999_999_999)
  descuento?: number;

  @ApiProperty({ example: "2027-02-10" })
  @IsISO8601({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  fecha_vencimiento!: string;
}

export class RegistrarPagoDto {
  @ApiProperty() @IsUUID() id_factura!: string;

  @ApiProperty()
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01) @Max(9_999_999_999)
  monto!: number;

  @ApiProperty({ enum: METODOS_PAGO })
  @IsIn(METODOS_PAGO as unknown as string[])
  metodo_pago!: MetodoPago;

  @ApiProperty({ description: "Referencia única del recaudo (idempotencia)." })
  @Matches(/^[A-Za-z0-9._:-]{4,100}$/)
  referencia_transaccion!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUrl({ protocols: ["https"], require_protocol: true })
  comprobante_url?: string;
}
