import {
  BadRequestException,
  Controller,
  Get,
  Query,
  StreamableFile,
} from "@nestjs/common";
import {
  ApiBearerAuth,
  ApiOperation,
  ApiProduces,
  ApiResponse,
  ApiTags,
} from "@nestjs/swagger";
import { CurrentUser } from "@common/decorators/current-user.decorator";
import { Roles } from "@common/decorators/roles.decorator";
import { RoleEnum } from "@common/enums/role.enum";
import { AuditReportGenerator } from "./audit-report-generator.service";
import {
  EvidenceReportQueryDto,
  VerifyIntegrityQueryDto,
} from "./dto/audit-evidence.dto";
import { ForensicEvidenceService } from "./forensic-evidence.service";

/**
 * Constancias periciales de la bitácora forense (Issue #17, RF-16, RF-17).
 * Solo autoridades institucionales; el MFA es obligatorio para ambos roles.
 */
@ApiTags("Auditoría Forense Inmutable WORM (Issue #17)")
@ApiBearerAuth()
@Controller("admin/auditoria")
@Roles(RoleEnum.COORDINADORA_CONVIVENCIA, RoleEnum.RECTORIA)
export class AuditController {
  constructor(
    private readonly evidence: ForensicEvidenceService,
    private readonly generator: AuditReportGenerator,
  ) {}

  @Get("verificar-integridad")
  @ApiOperation({
    summary:
      "Verificar la cadena SHA-256 (motor SQL + recalculo independiente) y emitir constancia pericial firmada",
  })
  @ApiProduces("application/json", "application/pdf")
  @ApiResponse({ status: 200, description: "Constancia firmada (Ed25519)." })
  @ApiResponse({ status: 401, description: "Sin token o sin MFA." })
  @ApiResponse({ status: 403, description: "Rol no autorizado." })
  async verifyIntegrity(
    @Query() query: VerifyIntegrityQueryDto,
    @CurrentUser("id_usuario") userId: string,
  ) {
    const certificate = await this.evidence.issueIntegrityCertificate(
      query.limite ?? 5000,
      userId ?? null,
    );
    if (query.formato === "pdf") {
      return this.pdf(
        this.generator.certificateToPdf(certificate),
        `constancia-integridad-${certificate.resumen_criptografico.slice(0, 12)}.pdf`,
      );
    }
    return certificate;
  }

  @Get("reporte-probatorio")
  @ApiOperation({
    summary:
      "Reporte probatorio certificado de eslabones de la bitácora, con verificación y firma digital",
  })
  @ApiProduces("application/pdf", "application/json")
  @ApiResponse({ status: 200, description: "Reporte firmado (PDF o JSON)." })
  @ApiResponse({ status: 400, description: "Filtros inválidos." })
  async evidenceReport(
    @Query() query: EvidenceReportQueryDto,
    @CurrentUser("id_usuario") userId: string,
  ) {
    const desde = query.desde ? new Date(query.desde) : undefined;
    const hasta = query.hasta ? new Date(query.hasta) : undefined;
    if (desde && hasta && desde > hasta) {
      throw new BadRequestException("El rango de fechas es inválido (desde > hasta).");
    }
    const report = await this.evidence.issueEvidenceReport(
      {
        desde,
        hasta,
        tabla: query.tabla,
        registro_id: query.registro_id,
        limite: query.limite ?? 500,
      },
      userId ?? null,
    );
    if ((query.formato ?? "pdf") === "pdf") {
      return this.pdf(
        this.generator.reportToPdf(report),
        `reporte-probatorio-${report.resumen_criptografico.slice(0, 12)}.pdf`,
      );
    }
    return report;
  }

  private pdf(content: Buffer, filename: string): StreamableFile {
    return new StreamableFile(content, {
      type: "application/pdf",
      disposition: `attachment; filename="${filename}"`,
      length: content.length,
    });
  }
}
