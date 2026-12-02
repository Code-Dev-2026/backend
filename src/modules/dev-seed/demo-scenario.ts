import { Injectable } from "@nestjs/common";

/**
 * Registro de los IDs reales del escenario de demostración.
 *
 * Los ejemplos de Swagger usan IDs de referencia fijos (DEMO_IDS). Cuando el
 * sistema genera el ID al crear el dato, el seeder anota aquí
 * "referencia → ID real" y `applyTo` lo sustituye en el documento OpenAPI,
 * para que cada ejemplo apunte a un dato que existe.
 */
@Injectable()
export class DemoScenario {
  private readonly ids = new Map<string, string>();

  link(referenceId: string, actualId: string | undefined | null): void {
    if (actualId && actualId !== referenceId) {
      this.ids.set(referenceId, actualId);
    }
  }

  resolve(referenceId: string): string {
    return this.ids.get(referenceId) ?? referenceId;
  }

  get size(): number {
    return this.ids.size;
  }

  /** Devuelve una copia del documento con los IDs de referencia resueltos. */
  applyTo<T extends object>(document: T): T {
    if (this.ids.size === 0) return document;
    let json = JSON.stringify(document);
    for (const [reference, actual] of this.ids) {
      json = json.split(reference).join(actual);
    }
    return JSON.parse(json) as T;
  }
}
