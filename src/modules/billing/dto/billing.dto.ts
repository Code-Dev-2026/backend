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
import { DEMO_IDS } from "@common/demo/demo-ids";
import { METODOS_PAGO, MetodoPago } from "../domain/billing.types";

const CARTERA_ESTADOS = ["AL_DIA", "EN_MORA", "SUSPENDIDO", "EXONERADO", "INACTIVO"];

export class AbrirCarteraDto {
  @ApiProperty({ example: DEMO_IDS.ESTUDIANTE_2 }) @IsUUID() id_estudiante!: string;
  @ApiProperty({ example: DEMO_IDS.ACUDIENTE_TITULAR }) @IsUUID() id_acudiente_titular!: string;
}

export class ListarCarterasQueryDto {
  @ApiPropertyOptional({ enum: CARTERA_ESTADOS })
  @IsOptional()
  @IsIn(CARTERA_ESTADOS)
  estado?: "AL_DIA" | "EN_MORA" | "SUSPENDIDO" | "EXONERADO" | "INACTIVO";
}

export class EmitirFacturaDto {
  @ApiProperty({ example: DEMO_IDS.ESTUDIANTE_1 }) @IsUUID() id_estudiante!: string;

  @ApiProperty({ minimum: 1, maximum: 12, example: 2 })
  @IsInt() @Min(1) @Max(12)
  periodo_mes!: number;

  @ApiProperty({ minimum: 2026, example: 2027 })
  @IsInt() @Min(2026) @Max(2100)
  periodo_anio!: number;

  @ApiProperty({ description: "Valor del servicio en COP.", example: 350000 })
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(9_999_999_999)
  subtotal!: number;

  @ApiPropertyOptional({ default: 0 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(9_999_999_999)
  descuento?: number;

  @ApiProperty({ example: "2027-03-10" })
  @IsISO8601({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  fecha_vencimiento!: string;
}

export class RegistrarPagoDto {
  @ApiProperty({ example: DEMO_IDS.FACTURA }) @IsUUID() id_factura!: string;

  @ApiProperty({ example: 100000 })
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01) @Max(9_999_999_999)
  monto!: number;

  @ApiProperty({ enum: METODOS_PAGO })
  @IsIn(METODOS_PAGO as unknown as string[])
  metodo_pago!: MetodoPago;

  @ApiProperty({ description: "Referencia única del recaudo (idempotencia).", example: "PSE-2027-000123" })
  @Matches(/^[A-Za-z0-9._:-]{4,100}$/)
  referencia_transaccion!: string;

  @ApiPropertyOptional({ example: "https://pagos.example.com/comprobantes/PSE-2027-000123.pdf" })
  @IsOptional()
  @IsUrl({ protocols: ["https"], require_protocol: true })
  comprobante_url?: string;
}
