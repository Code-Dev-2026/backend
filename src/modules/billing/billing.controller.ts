import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Post,
  Query,
  UnprocessableEntityException,
} from "@nestjs/common";
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from "@nestjs/swagger";
import { DEMO_IDS } from "@common/demo/demo-ids";
import { Roles } from "@common/decorators/roles.decorator";
import { RoleEnum } from "@common/enums/role.enum";
import { ParseUUIDv7Pipe } from "@common/pipes/parse-uuidv7.pipe";
import { BillingService } from "./billing.service";
import { BillingDomainError } from "./domain/billing.types";
import {
  AbrirCarteraDto,
  EmitirFacturaDto,
  ListarCarterasQueryDto,
  RegistrarPagoDto,
} from "./dto/billing.dto";

/**
 * Endpoints administrativos de facturación (Issue #18). Solo `ADMINISTRADOR_CARTERA`:
 * conductores, monitoras y acudientes reciben 403 (ASVS V4.1, RNF-02).
 */
@ApiTags("Facturación, Cartera y Pagos (Issue #18)")
@ApiBearerAuth()
@Controller("billing")
@Roles(RoleEnum.ADMINISTRADOR_CARTERA)
export class BillingController {
  constructor(private readonly billing: BillingService) {}

  @Post("carteras")
  @ApiOperation({ summary: "Abrir la cartera de un estudiante" })
  @ApiResponse({ status: 201 })
  @ApiResponse({ status: 409, description: "El estudiante ya tiene cartera." })
  abrirCartera(@Body() dto: AbrirCarteraDto) {
    return this.run(() =>
      this.billing.abrirCartera(dto.id_estudiante, dto.id_acudiente_titular),
    );
  }

  @Get("carteras")
  @ApiOperation({ summary: "Listar carteras (opcionalmente por estado)" })
  listarCarteras(@Query() query: ListarCarterasQueryDto) {
    return this.billing.listarCarteras(query.estado);
  }

  @Post("carteras/recalcular")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Corte de cartera: recalcular AL_DIA / EN_MORA / SUSPENDIDO" })
  recalcular() {
    return this.billing.recalcularTodas();
  }

  @Get("estudiantes/:id_estudiante/estado-cuenta")
  @ApiOperation({ summary: "Estado de cuenta del estudiante (cartera recalculada y facturas)" })
  @ApiParam({ name: "id_estudiante", example: DEMO_IDS.ESTUDIANTE_1 })
  @ApiResponse({ status: 404, description: "Sin cartera abierta." })
  estadoCuenta(@Param("id_estudiante", ParseUUIDv7Pipe) id: string) {
    return this.run(() => this.billing.estadoCuenta(id));
  }

  @Post("facturas")
  @ApiOperation({ summary: "Emitir la factura mensual (idempotente por periodo)" })
  @ApiResponse({ status: 201, description: "`creada: false` si ya existía la del periodo." })
  emitirFactura(@Body() dto: EmitirFacturaDto) {
    if ((dto.descuento ?? 0) > dto.subtotal) {
      throw new BadRequestException("El descuento no puede superar el subtotal.");
    }
    return this.run(() => this.billing.emitirFactura(dto));
  }

  @Post("pagos")
  @ApiOperation({ summary: "Registrar un pago aprobado (idempotente por referencia)" })
  @ApiResponse({ status: 201 })
  @ApiResponse({ status: 409, description: "Referencia usada en otro pago." })
  @ApiResponse({ status: 422, description: "Factura no pagable o pago mayor al saldo." })
  registrarPago(@Body() dto: RegistrarPagoDto) {
    return this.run(() => this.billing.registrarPago(dto));
  }

  private async run<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (error) {
      if (!(error instanceof BillingDomainError)) {
        throw error;
      }
      const body = { code: error.code, message: error.message };
      switch (error.code) {
        case "CARTERA_NO_ENCONTRADA":
        case "FACTURA_NO_ENCONTRADA":
          throw new NotFoundException(body);
        case "CARTERA_DUPLICADA":
        case "REFERENCIA_DUPLICADA":
          throw new ConflictException(body);
        default:
          throw new UnprocessableEntityException(body);
      }
    }
  }
}
