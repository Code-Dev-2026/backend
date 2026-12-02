import { ConfigService } from "@nestjs/config";
import { DevUserSeeder } from "./dev-user.seeder";
import { UsersService } from "./users.service";

describe("DevUserSeeder", () => {
  const env = (values: Record<string, string>) =>
    ({ get: (k: string) => values[k] }) as unknown as ConfigService;

  const seed = {
    DEV_SEED_USER_EMAIL: "prueba@sanbenito.edu.co",
    DEV_SEED_USER_PASSWORD: "ContrasenaSegura2026",
  };

  it("crea el usuario configurado fuera de producción (rol por defecto RECTORIA)", async () => {
    const users = { create: jest.fn().mockResolvedValue({}) };
    await new DevUserSeeder(
      env({ NODE_ENV: "development", ...seed }),
      users as unknown as UsersService,
    ).onApplicationBootstrap();

    expect(users.create).toHaveBeenCalledWith({
      email: seed.DEV_SEED_USER_EMAIL,
      password: seed.DEV_SEED_USER_PASSWORD,
      rol: "RECTORIA",
    });
  });

  it("nunca crea usuarios en producción", async () => {
    const users = { create: jest.fn() };
    await new DevUserSeeder(
      env({ NODE_ENV: "production", ...seed }),
      users as unknown as UsersService,
    ).onApplicationBootstrap();
    expect(users.create).not.toHaveBeenCalled();
  });

  it("no hace nada si faltan correo o contraseña", async () => {
    const users = { create: jest.fn() };
    await new DevUserSeeder(
      env({ NODE_ENV: "development" }),
      users as unknown as UsersService,
    ).onApplicationBootstrap();
    expect(users.create).not.toHaveBeenCalled();
  });

  it("si la creación falla no tumba el arranque", async () => {
    const users = { create: jest.fn().mockRejectedValue(new Error("duplicado")) };
    await expect(
      new DevUserSeeder(
        env({ NODE_ENV: "development", ...seed }),
        users as unknown as UsersService,
      ).onApplicationBootstrap(),
    ).resolves.toBeUndefined();
  });
});
