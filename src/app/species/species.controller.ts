import { ApiTags, ApiOperation, ApiBearerAuth, ApiParam, ApiOkResponse } from "@nestjs/swagger";
import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from "@nestjs/common";
import { AuthGuard } from "@nestjs/passport";
import { RolesGuard } from "../core/guards/roles/roles.guard";
import { Roles } from "../core/decorators/roles.decorator";
import { SystemRole } from "../core/enums/system-role.enum";
import { ListQueryDto } from "../core/dto/list-query.dto";
import { SpeciesService } from "./species.service";
import { CreateSpeciesDto, UpdateSpeciesDto } from "./dto/create-species.dto";
import { ApiErrors, ApiErrorText } from "../core/openapi/api-errors";
import { SpeciesResponseDto } from "./dto/species-response.dto";

@Controller("species")
@ApiTags("Species")
@ApiBearerAuth("bearer")
@UseGuards(AuthGuard("jwt"), RolesGuard)
export class SpeciesController {
  constructor(private readonly service: SpeciesService) {}

  @Get()
  @ApiOkResponse({ type: SpeciesResponseDto, isArray: true, description: "Species ordered by name, then id." })
  @ApiErrors({ VALIDATION_ERROR: ApiErrorText.INVALID_INPUT })
  @ApiOperation({ summary: "List species" })
  getAll(@Query() query: ListQueryDto) { return this.service.getAll(query); }

  @Get(":id")
  @ApiOperation({ summary: "Get species" })
  @ApiParam({ name: "id", description: "UUID identifier", schema: { type: "string", format: "uuid" } })
  getById(@Param("id", ParseUUIDPipe) id: string) { return this.service.getById(id); }

  @Post()
  @ApiOperation({ summary: "Create species" })
  @Roles(SystemRole.ADMIN)
  create(@Body() dto: CreateSpeciesDto) { return this.service.create(dto); }

  @Patch(":id")
  @ApiOperation({ summary: "Update species" })
  @ApiParam({ name: "id", description: "UUID identifier", schema: { type: "string", format: "uuid" } })
  @Roles(SystemRole.ADMIN)
  updatePartial(@Param("id", ParseUUIDPipe) id: string, @Body() dto: UpdateSpeciesDto) { return this.service.update(id, dto); }

  @Delete(":id")
  @ApiOperation({ summary: "Delete species" })
  @ApiParam({ name: "id", description: "UUID identifier", schema: { type: "string", format: "uuid" } })
  @Roles(SystemRole.ADMIN)
  @HttpCode(HttpStatus.NO_CONTENT)
  delete(@Param("id", ParseUUIDPipe) id: string) { return this.service.delete(id); }
}
