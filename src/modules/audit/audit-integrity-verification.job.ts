import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { runAsSystem } from "@common/database/request-context";
import {
  AuditChainVerifier,
  DualVerificationResult,
} from "./audit-chain-verifier.service";
import { AuditService } from "./audit.service";

/** Límite de eslabones por corrida diaria (toda la cadena en la práctica). */
const DEFAULT_LIMIT = 10_000_000;

/**
 * Verificador programado diario de la cadena forense (Issue #17). Sigue el patrón
 * de jobs nativos del proyecto: sondeo configurable y ejecución única por día.
 * Si la cadena está comprometida lo registra como error y como evento forense
 * `AUDIT_CHAIN_COMPROMISED` (el eslabón nuevo deja constancia del hallazgo).
 */
@Injectable()
export class AuditIntegrityVerificationJob
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(AuditIntegrityVerificationJob.name);
  private timer: NodeJS.Timeout | null = null;
  private lastExecutedDate: string | null = null;
  private lastResult: DualVerificationResult | null = null;

  constructor(
    private readonly verifier: AuditChainVerifier,
    private readonly audit: AuditService,
    @Optional() private readonly config?: ConfigService,
  ) {}

  onModuleInit(): void {
    if (this.config?.get<string>("AUDIT_VERIFY_JOB_ENABLED") !== "true") {
      return;
    }
    const intervalMs = Number(
      this.config?.get<number>("AUDIT_VERIFY_JOB_INTERVAL_MS") ?? 60000,
    );
    this.timer = setInterval(() => {
      void this.tick(new Date()).catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        this.logger.error(`Error en la verificación diaria de la bitácora: ${msg}`);
      });
    }, intervalMs);
    this.timer.unref?.();
    this.logger.log(
      `Verificación diaria de la bitácora forense activada (revisión cada ${intervalMs} ms).`,
    );
  }

  onModuleDestroy(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async tick(now: Date = new Date()): Promise<DualVerificationResult | null> {
    const hour = Number(this.config?.get<number>("AUDIT_VERIFY_JOB_HOUR") ?? 2);
    const minute = Number(
      this.config?.get<number>("AUDIT_VERIFY_JOB_MINUTE") ?? 0,
    );
    // Fecha local, coherente con la hora local programada.
    const today = [
      now.getFullYear(),
      String(now.getMonth() + 1).padStart(2, "0"),
      String(now.getDate()).padStart(2, "0"),
    ].join("-");
    if (this.lastExecutedDate === today) {
      return null;
    }
    const reached =
      now.getHours() > hour ||
      (now.getHours() === hour && now.getMinutes() >= minute);
    if (!reached) {
      return null;
    }
    const result = await this.run();
    this.lastExecutedDate = today;
    return result;
  }

  run(): Promise<DualVerificationResult> {
    return runAsSystem(async () => {
      const result = await this.verifier.verify(DEFAULT_LIMIT);
      this.lastResult = result;

      if (result.cadena_integra) {
        this.logger.log(
          `Bitácora forense íntegra: ${result.aplicacion.total_verificados} eslabones verificados.`,
        );
        return result;
      }

      const fallo = result.motor_sql?.cadena_integra === false
        ? result.motor_sql
        : result.aplicacion;
      this.logger.error(
        `ALERTA FORENSE: cadena de auditoría comprometida en la secuencia ${fallo.secuencia_fallo}: ${fallo.motivo_fallo}`,
      );
      await this.audit.logCriticalEvent({
        tipo_evento: "AUDIT_CHAIN_COMPROMISED",
        payload: {
          secuencia_fallo: fallo.secuencia_fallo,
          motivo_fallo: fallo.motivo_fallo,
          verificacion_aplicacion: result.aplicacion.cadena_integra,
          verificacion_motor_sql: result.motor_sql?.cadena_integra ?? null,
        },
      });
      return result;
    });
  }

  getLastResult(): DualVerificationResult | null {
    return this.lastResult;
  }
}
