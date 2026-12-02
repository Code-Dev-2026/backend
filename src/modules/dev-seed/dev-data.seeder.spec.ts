import { INestApplication } from "@nestjs/common";
import { ConfigModule, ConfigService } from "@nestjs/config";
import { Test } from "@nestjs/testing";
import { CryptoModule } from "@common/crypto/crypto.module";
import { RoleEnum } from "@common/enums/role.enum";
import { USER_REPOSITORY, IUserRepository } from "../auth/domain/user.repository";
import { RoutesService } from "../routes/routes.service";
import { StudentsService } from "../students/students.service";
import { DEV_ROUTES, DEV_SEED_ROLES, DEV_STUDENTS } from "./dev-data.fixtures";
import { DevSeedModule } from "./dev-seed.module";
import { DevDataSeeder } from "./dev-data.seeder";
import { DemoScenario } from "./demo-scenario";
import { UsersService } from "../auth/users.service";

const ADMIN = {
  id_usuario: "00000000-0000-7000-8000-000000000001",
  email: "admin@test.co",
  roles: [RoleEnum.RECTORIA],
  mfa_autenticado: true,
};

async function bootWith(env: Record<string, string>): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({
        isGlobal: true,
        ignoreEnvFile: true,
        load: [
          () => ({
            JWT_SECRET: "secreto-propio-de-prueba-0123456789-abcdef",
            ...env,
          }),
        ],
      }),
      CryptoModule,
      DevSeedModule,
    ],
  }).compile();
  const app = moduleRef.createNestApplication();
  await app.init();
  return app;
}

describe("DevDataSeeder", () => {
  const seedEnv = {
    DEV_SEED_DATA: "true",
    DEV_SEED_USER_EMAIL: "demo@gmail.com",
    DEV_SEED_USER_PASSWORD: "ContrasenaSegura2026",
  };

  it("en desarrollo carga un usuario por rol, estudiantes cifrados y rutas con paradas", async () => {
    const app = await bootWith({ ...seedEnv });
    try {
      const users = app.get<IUserRepository>(USER_REPOSITORY);
      for (const { rol, alias } of DEV_SEED_ROLES) {
        const user = await users.findByEmail(`demo+${alias}@gmail.com`);
        expect(user?.roles).toEqual([rol]);
        expect(user?.password_hash).not.toBe(seedEnv.DEV_SEED_USER_PASSWORD);
      }

      const list = await app.get(StudentsService).list(0, 50, ADMIN);
      expect(JSON.stringify(list)).toContain(DEV_STUDENTS[0].nombre_completo);

      const routes = await app.get(RoutesService).listRoutes();
      const codes = routes.map((r) => r.codigo);
      for (const route of DEV_ROUTES) expect(codes).toContain(route.codigo);

      const first = routes.find((r) => r.codigo === DEV_ROUTES[0].codigo)!;
      const stops = await app.get(RoutesService).listStopsByRoute(first.id_ruta);
      expect(stops).toHaveLength(DEV_ROUTES[0].paradas.length);
    } finally {
      await app.close();
    }
  }, 60_000);

  it.each([
    ["producción", { NODE_ENV: "production", ...seedEnv }],
    ["sin DEV_SEED_DATA", { NODE_ENV: "development", ...seedEnv, DEV_SEED_DATA: "false" }],
  ])("%s: no carga nada", async (_caso, env: Record<string, string>) => {
    const users = { create: jest.fn() };
    const students = { create: jest.fn() };
    const routes = { createRoute: jest.fn(), addStop: jest.fn() };
    await new DevDataSeeder(
      { get: (k: string) => env[k] } as unknown as ConfigService,
      users as unknown as UsersService,
      students as unknown as StudentsService,
      routes as unknown as RoutesService,
      new DemoScenario(),
    ).onApplicationBootstrap();
    expect(users.create).not.toHaveBeenCalled();
    expect(students.create).not.toHaveBeenCalled();
    expect(routes.createRoute).not.toHaveBeenCalled();
  });
});
