import { INestApplication, ValidationPipe } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { Test } from "@nestjs/testing";
import * as request from "supertest";
import { CryptoModule } from "@common/crypto/crypto.module";
import { MailerService } from "../mailer/mailer.service";
import { AuthModule } from "./auth.module";
import { UsersService } from "./users.service";

/**
 * POST /users: alta de cuentas restringida a la administración institucional
 * con sesión completa (JWT + OTP).
 */
describe("Users HTTP (POST /users)", () => {
  const PASSWORD = "ContrasenaSegura2026";
  let app: INestApplication;
  const sendOtpCode = jest.fn().mockResolvedValue(undefined);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          load: [
            () => ({
              JWT_SECRET: "secreto-propio-de-prueba-0123456789-abcdef",
              NODE_ENV: "test",
            }),
          ],
        }),
        CryptoModule,
        AuthModule,
      ],
    })
      .overrideProvider(MailerService)
      .useValue({ sendOtpCode })
      .compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();

    const users = moduleRef.get(UsersService);
    await users.create({
      email: "rectoria@sanbenito.edu.co",
      password: PASSWORD,
      rol: "RECTORIA",
    });
    await users.create({
      email: "conductor@transportes.co",
      password: PASSWORD,
      rol: "CONDUCTOR",
    });
  }, 30_000);

  afterAll(async () => {
    await app?.close();
  });

  async function accessTokenDe(email: string): Promise<string> {
    const login = await request(app.getHttpServer())
      .post("/auth/login")
      .send({ email, password: PASSWORD })
      .expect(200);
    const code = sendOtpCode.mock.calls.at(-1)[1];
    const verified = await request(app.getHttpServer())
      .post("/auth/verify-otp")
      .send({ mfaToken: login.body.mfaToken, code })
      .expect(200);
    return verified.body.accessToken;
  }

  const nuevo = {
    email: "monitora.nueva@sanbenito.edu.co",
    password: "OtraContrasena2026",
    rol: "MONITORA",
  };

  it("sin token responde 401", async () => {
    await request(app.getHttpServer()).post("/users").send(nuevo).expect(401);
  });

  it("un rol operativo (CONDUCTOR) recibe 403", async () => {
    const token = await accessTokenDe("conductor@transportes.co");
    await request(app.getHttpServer())
      .post("/users")
      .set("Authorization", `Bearer ${token}`)
      .send(nuevo)
      .expect(403);
  }, 20_000);

  it("RECTORIA crea el usuario (201, sin hash) y el nuevo usuario puede iniciar sesión", async () => {
    const token = await accessTokenDe("rectoria@sanbenito.edu.co");
    const res = await request(app.getHttpServer())
      .post("/users")
      .set("Authorization", `Bearer ${token}`)
      .send(nuevo)
      .expect(201);

    expect(res.body).toMatchObject({ email: nuevo.email, rol: "MONITORA" });
    expect(JSON.stringify(res.body)).not.toMatch(/password|hash/i);

    await request(app.getHttpServer())
      .post("/auth/login")
      .send({ email: nuevo.email, password: nuevo.password })
      .expect(200);
  }, 30_000);

  it("correo repetido responde 409 y datos inválidos 400", async () => {
    const token = await accessTokenDe("rectoria@sanbenito.edu.co");
    const auth = { Authorization: `Bearer ${token}` };

    await request(app.getHttpServer())
      .post("/users")
      .set(auth)
      .send({ ...nuevo, email: "rectoria@sanbenito.edu.co" })
      .expect(409);

    await request(app.getHttpServer())
      .post("/users")
      .set(auth)
      .send({ ...nuevo, email: "otro@sanbenito.edu.co", password: "corta" })
      .expect(400);

    await request(app.getHttpServer())
      .post("/users")
      .set(auth)
      .send({ ...nuevo, email: "otro2@sanbenito.edu.co", rol: "SUPERUSUARIO" })
      .expect(400);
  }, 30_000);
});
