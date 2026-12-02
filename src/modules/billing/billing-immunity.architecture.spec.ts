import { Type } from "@nestjs/common";
import { MODULE_METADATA } from "@nestjs/common/constants";
import { readdirSync, readFileSync, statSync } from "fs";
import { join, relative } from "path";
import { AppModule } from "../../app.module";
import { AttendanceModule } from "../attendance/attendance.module";
import { CustodyModule } from "../custody/custody.module";
import { GeoMonitoringModule } from "../geo-monitoring/geo-monitoring.module";
import { NotificationsModule } from "../notifications/notifications.module";
import { OfflineModule } from "../offline/offline.module";
import { PassengersModule } from "../passengers/passengers.module";
import { RealtimeModule } from "../realtime/realtime.module";
import { TelemetryModule } from "../telemetry/telemetry.module";
import { TripsModule } from "../trips/trips.module";
import { BillingModule } from "./billing.module";

/**
 * Prueba de arquitectura (Issue #18, RN-01 / ISP / DIP): el subdominio logístico
 * es totalmente ignorante de la cartera. Falla si aparece cualquier acoplamiento.
 */

type ModuleRef = Type<unknown> | { module: Type<unknown> } | { forwardRef: () => Type<unknown> };

function unwrap(ref: ModuleRef): Type<unknown> | null {
  if (!ref) return null;
  if (typeof ref === "function") return ref;
  if ("forwardRef" in ref) return ref.forwardRef();
  if ("module" in ref) return ref.module;
  return null;
}

/** Cierre transitivo de `imports` del grafo de módulos de NestJS. */
function reachableModules(root: Type<unknown>): Set<Type<unknown>> {
  const seen = new Set<Type<unknown>>();
  const stack = [root];
  while (stack.length) {
    const current = stack.pop() as Type<unknown>;
    if (seen.has(current)) continue;
    seen.add(current);
    const imports: ModuleRef[] =
      Reflect.getMetadata(MODULE_METADATA.IMPORTS, current) ?? [];
    for (const ref of imports) {
      const mod = unwrap(ref);
      if (mod) stack.push(mod);
    }
  }
  return seen;
}

const OPERATIONAL_MODULES: Array<[string, Type<unknown>]> = [
  ["CustodyModule", CustodyModule],
  ["AttendanceModule (abordaje y descenso)", AttendanceModule],
  ["OfflineModule", OfflineModule],
  ["PassengersModule", PassengersModule],
  ["TripsModule", TripsModule],
  ["RealtimeModule", RealtimeModule],
  ["TelemetryModule", TelemetryModule],
  ["GeoMonitoringModule", GeoMonitoringModule],
  ["NotificationsModule", NotificationsModule],
];

const MODULES_DIR = join(__dirname, "..");
const OPERATIONAL_DIRS = [
  "custody",
  "attendance",
  "offline",
  "passengers",
  "trips",
  "realtime",
  "telemetry",
  "geo-monitoring",
  "notifications",
  "tracking",
  "routes",
];

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return name.endsWith(".ts") && !name.endsWith(".spec.ts") ? [path] : [];
  });
}

describe("Inmunidad operativa frente a la cartera (Issue #18 — grafo de dependencias)", () => {
  it.each(OPERATIONAL_MODULES)(
    "%s no alcanza BillingModule en su grafo de imports",
    (_name, mod) => {
      expect(reachableModules(mod).has(BillingModule)).toBe(false);
    },
  );

  it("BillingModule no importa módulos logísticos (solo la bitácora forense)", () => {
    const reach = reachableModules(BillingModule);
    for (const [name, mod] of OPERATIONAL_MODULES) {
      expect({ name, acoplado: reach.has(mod) }).toEqual({ name, acoplado: false });
    }
  });

  it("BillingModule está registrado en la aplicación (el detector no es trivial)", () => {
    expect(reachableModules(AppModule).has(BillingModule)).toBe(true);
  });

  it("ningún archivo del subdominio logístico importa código ni tablas de billing", () => {
    const offenders: string[] = [];
    for (const dir of OPERATIONAL_DIRS) {
      for (const file of sourceFiles(join(MODULES_DIR, dir))) {
        const text = readFileSync(file, "utf8");
        if (
          /from\s+["'][^"']*\/billing[/"']/.test(text) ||
          /\bbilling\.(cartera|factura|pago)\b/i.test(text)
        ) {
          offenders.push(relative(MODULES_DIR, file));
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it("el detector sí reconoce un acoplamiento (control positivo)", () => {
    class FakeCustody {}
    Reflect.defineMetadata(MODULE_METADATA.IMPORTS, [{ forwardRef: () => BillingModule }], FakeCustody);
    expect(reachableModules(FakeCustody).has(BillingModule)).toBe(true);
  });
});
