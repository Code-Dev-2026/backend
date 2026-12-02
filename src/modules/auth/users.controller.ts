import { Body, Controller, Header, Post } from "@nestjs/common";
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from "@nestjs/swagger";
import { Roles } from "@common/decorators/roles.decorator";
import { RoleEnum } from "@common/enums/role.enum";
import { PublicUserView } from "./domain/user.entity";
import { CreateUserDto } from "./dto/create-user.dto";
import { UsersService } from "./users.service";

/**
 * Alta de cuentas. No es un registro público: solo la administración
 * institucional (coordinadora de convivencia / superadmin, o rectoría) con
 * sesión completa (JWT + OTP) puede crear usuarios. La contraseña se guarda
 * en Argon2id y la respuesta nunca incluye el hash.
 */
@ApiTags("Usuarios")
@ApiBearerAuth()
@Roles(RoleEnum.ADMIN, RoleEnum.RECTORIA)
@Controller("users")
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Post()
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary: "Registrar un usuario (solo administración institucional)",
  })
  @ApiResponse({ status: 201, description: "Usuario creado." })
  @ApiResponse({ status: 400, description: "Datos inválidos." })
  @ApiResponse({ status: 401, description: "Sin sesión válida." })
  @ApiResponse({ status: 403, description: "Rol sin permiso o sin MFA." })
  @ApiResponse({ status: 409, description: "El correo ya está registrado." })
  create(@Body() dto: CreateUserDto): Promise<PublicUserView> {
    return this.usersService.create(dto);
  }
}
