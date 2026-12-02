import { Controller, Get, Param } from "@nestjs/common";
import { ApiTags, ApiOperation, ApiResponse, ApiParam } from "@nestjs/swagger";
import { DEMO_IDS } from "@common/demo/demo-ids";
import { SchoolsService } from "./schools.service";

@ApiTags("Instituciones Educativas (Sprint 1)")
@Controller("schools")
export class SchoolsController {
  constructor(private readonly schoolsService: SchoolsService) {}

  @Get("san-benito")
  @ApiOperation({
    summary:
      "Obtener información institucional del Colegio San Benito del Otún",
  })
  @ApiResponse({ status: 200, description: "Datos del colegio obtenidos." })
  async getSanBenito() {
    return this.schoolsService.getSanBenitoInfo();
  }

  @Get(":id")
  @ApiParam({ name: "id", example: DEMO_IDS.COLEGIO })
  @ApiOperation({ summary: "Consultar colegio por ID" })
  async getById(@Param("id") id: string) {
    return this.schoolsService.findById(id);
  }
}
