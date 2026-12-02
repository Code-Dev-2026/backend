import type { NestExpressApplication } from "@nestjs/platform-express";
import type { NextFunction, Request, Response } from "express";
import helmet from "helmet";

export interface HttpHardeningOptions {
  apiPrefix: string;
  /** Orígenes CORS permitidos (lista blanca exacta). */
  allowedOrigins: string[];
  /** Saltos de proxy de confianza (X-Forwarded-For) para IP real y rate limiting. */
  trustProxy: number;
  /** Tamaño máximo de cuerpos JSON / urlencoded. */
  bodyLimit: string;
  swaggerEnabled: boolean;
}

/** Política CSP de una API JSON: no se carga ni se incrusta nada. */
const API_CSP = {
  useDefaults: false,
  directives: {
    defaultSrc: ["'none'"],
    frameAncestors: ["'none'"],
    baseUri: ["'none'"],
    formAction: ["'none'"],
  },
};

/** Swagger UI necesita sus propios scripts y estilos (solo bajo /docs). */
const DOCS_CSP = {
  useDefaults: false,
  directives: {
    defaultSrc: ["'self'"],
    scriptSrc: ["'self'", "'unsafe-inline'"],
    styleSrc: ["'self'", "'unsafe-inline'"],
    imgSrc: ["'self'", "data:"],
    frameAncestors: ["'none'"],
    baseUri: ["'self'"],
    formAction: ["'self'"],
  },
};

const sharedHelmet = {
  hsts: { maxAge: 31_536_000, includeSubDomains: true, preload: false },
  referrerPolicy: { policy: "no-referrer" as const },
  frameguard: { action: "deny" as const },
  crossOriginResourcePolicy: { policy: "same-site" as const },
  crossOriginEmbedderPolicy: false,
  hidePoweredBy: true,
};

/**
 * Hardening HTTP (Issue #19, ASVS V14.4): cabeceras de seguridad, CORS por lista
 * blanca, sin `x-powered-by`, límites de cuerpo y proxy de confianza explícito.
 * Se aplica en `main.ts` y en las pruebas HTTP de hardening.
 */
export function applyHttpHardening(
  app: NestExpressApplication,
  options: HttpHardeningOptions,
): void {
  const express = app.getHttpAdapter().getInstance();
  express.disable("x-powered-by");
  app.set("trust proxy", options.trustProxy > 0 ? options.trustProxy : false);

  const apiHelmet = helmet({ ...sharedHelmet, contentSecurityPolicy: API_CSP });
  const docsHelmet = helmet({ ...sharedHelmet, contentSecurityPolicy: DOCS_CSP });
  const docsPath = `/${options.apiPrefix.replace(/^\/|\/$/g, "")}/docs`;
  app.use((req: Request, res: Response, next: NextFunction) =>
    options.swaggerEnabled && req.path.startsWith(docsPath)
      ? docsHelmet(req, res, next)
      : apiHelmet(req, res, next),
  );
  // Respuestas de la API con datos de menores: nunca en cachés intermedias.
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Permissions-Policy", "geolocation=(), camera=(), microphone=()");
    next();
  });

  const allowed = new Set(options.allowedOrigins);
  app.enableCors({
    // Sin cabecera Origin (apps móviles, IoT, servidor a servidor) no aplica CORS.
    // Un origen fuera de la lista no recibe cabeceras CORS: el navegador bloquea.
    origin: (origin, callback) => callback(null, !origin || allowed.has(origin)),
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    credentials: true,
    allowedHeaders: [
      "Content-Type",
      "Authorization",
      "X-Correlation-Id",
      "X-Idempotency-Key",
    ],
    maxAge: 600,
  });

  app.useBodyParser("json", { limit: options.bodyLimit });
  app.useBodyParser("urlencoded", { limit: options.bodyLimit, extended: false });
}

export function parseAllowedOrigins(raw: string): string[] {
  return raw
    .split(",")
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0 && origin !== "*");
}
