# Datos de prueba y demostración en Swagger

Con `DEV_SEED_DATA=true` en el `.env`, el servidor arranca con un escenario completo.
Los ejemplos de Swagger ya apuntan a esos datos, así que basta con **Try it out → Execute**.
Solo funciona fuera de producción.

## Cómo entrar

1. `POST /auth/login` con `DEV_SEED_USER_EMAIL` y `DEV_SEED_USER_PASSWORD`.
2. Llega un código de 6 dígitos al correo. Envíalo a `POST /auth/verify-otp` junto con el `mfaToken`.
3. Pega el `accessToken` en **Authorize** 🔒.

## Usuarios

Se crea un usuario por rol. El correo se deriva del principal: `usuario+rol@dominio`. En Gmail todos los códigos llegan al mismo buzón.

| Alias | Rol |
|---|---|
| (principal) | `DEV_SEED_USER_ROLE`, por ejemplo `COORDINADORA_CONVIVENCIA` |
| `+coordinacion` | COORDINADORA_CONVIVENCIA |
| `+rectoria` | RECTORIA |
| `+gerencia` | GERENCIA_TRANSPORTE |
| `+operaciones` | JEFE_OPERACIONES |
| `+cartera` | ADMINISTRADOR_CARTERA |
| `+monitora` | MONITORA |
| `+conductor` | CONDUCTOR |
| `+acudiente` | ACUDIENTE |

Con la cuenta principal (coordinadora) funcionan todos los ejemplos, salvo los que exigen otro rol por diseño:

- `POST /sync/offline`: solo **MONITORA**.
- `POST /pasajeros-ocasionales/solicitar`: solo **ACUDIENTE**.
- `/billing/*` (facturación, Issue #18): solo **ADMINISTRADOR_CARTERA** (`+cartera`).

## Escenario cargado

- **6 estudiantes** con datos cifrados. El documento `1088000001` sirve para `POST /students/search`.
- **Rutas:**
  - Mañana (3 paradas).
  - Tarde (3 paradas).
  - Una ruta "eliminable" para probar `DELETE /routes/{id}`.
- **Zonas:** una sombra celular y una zona "eliminable".
- **Viaje de mañana en curso:** custodia, transiciones, telemetría y tracking.
- **Viaje de tarde en curso:**
  - Abordaje por QR (`QR-EST-2026-0001`).
  - Descenso con el acudiente de documento `1088123456`.
  - Un estudiante con entrega fallida, listo para `finalizar-sede`.
- **Viaje programado (en 7 días):**
  - 2 cupos liberados por inasistencia.
  - Una solicitud de cupo pendiente de aprobar.
- **Alerta judicial** sobre el estudiante 4. El documento restringido es `79123456`.
- **Dispositivo móvil de la monitora** para `POST /sync/offline`.
- **Cartera del estudiante 1** con la factura de enero de 2027 pendiente, lista para `POST /billing/pagos`. El estudiante 2 no tiene cartera, para probar `POST /billing/carteras`.

## Importación masiva

En `POST /students/import`, adjunta [`matriculas-ejemplo.csv`](./matriculas-ejemplo.csv).

## Notas

- Los datos viven en memoria y se vuelven a crear en cada reinicio.
- Algunos ejemplos cambian el estado:
  - Un `DELETE` elimina el dato.
  - Un cupo aprobado ya no puede aprobarse otra vez.
  - Reinicia el servidor para empezar de nuevo.
- `src/swagger-examples.spec.ts` ejecuta todos los ejemplos y falla si alguno deja de funcionar.
