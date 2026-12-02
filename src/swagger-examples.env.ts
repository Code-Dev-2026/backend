/**
 * Entorno de `swagger-examples.spec.ts`. Se importa ANTES que `AppModule`:
 * `ConfigModule.forRoot` valida `process.env` al importarse el módulo, así que
 * fijar estas variables dentro de `beforeAll` llega tarde.
 */
process.env.DEV_SEED_DATA = "true";
process.env.DEV_SEED_USER_EMAIL ||= "demo@sanbenito.edu.co";
process.env.DEV_SEED_USER_PASSWORD ||= "ContrasenaSegura2026";
process.env.DEV_SEED_USER_ROLE ||= "COORDINADORA_CONVIVENCIA";
// La prueba inicia sesión con 9 cuentas y ejecuta todos los endpoints desde la
// misma IP: se sube el rate limiting (#19) solo para esta prueba.
process.env.AUTH_RATE_LIMIT_MAX = "1000";
process.env.RATE_LIMIT_MAX = "10000";
