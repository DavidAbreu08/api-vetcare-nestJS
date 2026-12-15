import { ApiTags, ApiOperation, ApiBearerAuth, ApiParam, ApiOkResponse, ApiCreatedResponse } from "@nestjs/swagger";
import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Put, Query, UseGuards } from "@nestjs/common";
import { AuthGuard } from "@nestjs/passport";
import { Actor } from "../core/authorization";
import { CurrentUser } from "../core/decorators/current-user.decorator";
import { RolesGuard } from "../core/guards/roles/roles.guard";
import { Roles } from "../core/decorators/roles.decorator";
import { SystemRole } from "../core/enums/system-role.enum";
import { AnimalService } from "./animal.service";
import { CreateAnimalDto } from "./dto/create-animal.dto";
import { UpdateAnimalDto } from "./dto/update-animal.dto";
import { ConfirmAnimalDto } from "./dto/confirm-animal.dto";
import { ListAnimalsQueryDto } from "./dto/list-animals-query.dto";
import { ResponseMessage } from "../core/decorators/response-message.decorator";
import { AnimalMessage } from "./animal.messages";
import { ApiErrors, ApiErrorText } from "../core/openapi/api-errors";
import { AnimalResponseDto } from "./dto/animal-response.dto";

@Controller("animal")
@ApiTags("Animals")
@ApiBearerAuth("bearer")
@UseGuards(AuthGuard("jwt"), RolesGuard)
export class AnimalController {
  constructor(private readonly service: AnimalService) {}

  @Get()
  @ApiOkResponse({ type: AnimalResponseDto, isArray: true, description: "Animals visible to the caller, ordered by name, then id." })
  @ApiErrors({ VALIDATION_ERROR: ApiErrorText.INVALID_INPUT, FORBIDDEN: "A client asked for the animals of another ownerId." })
  @ApiOperation({ summary: "List animals", description: "Access is restricted by active animal ownership and employee or administrator permissions checked by the domain service." })
  getAll(@Query() query: ListAnimalsQueryDto, @CurrentUser() actor: Actor) { return this.service.getAll(query, actor); }

  @Post()
  @ApiCreatedResponse({ type: AnimalResponseDto, description: "Animal created." })
  @ApiErrors({ VALIDATION_ERROR: ApiErrorText.INVALID_INPUT, INVALID_VALUE: "Unknown species or breed, breed of another species, conflicting aliases, future birth date, or an owner that is not an active client.", FORBIDDEN: "A client tried to register an animal for another owner.", CONFLICT: ApiErrorText.RETRY })
  @ApiOperation({ summary: "Create animal", description: "Access is restricted by active animal ownership and employee or administrator permissions checked by the domain service." })
  create(@Body() dto: CreateAnimalDto, @CurrentUser() actor: Actor) { return this.service.create(dto, actor); }

  @Get("all")
  @ApiOkResponse({ type: AnimalResponseDto, isArray: true, description: "Every animal, not paginated and in no guaranteed order." })
  @ApiErrors({ FORBIDDEN: "Administrators only." })
  @ApiOperation({ summary: "List animals", description: "Access is restricted by active animal ownership and employee or administrator permissions checked by the domain service." })
  @Roles(SystemRole.ADMIN)
  findAll(@CurrentUser() actor: Actor) { return this.service.findAll(actor); }

  @Get("owner/:ownerId")
  @ApiOkResponse({ type: AnimalResponseDto, isArray: true, description: "Animals of which the account is an active tutor, ordered by name, then id. Not paginated." })
  @ApiErrors({ INVALID_VALUE: "The id is not a UUID or is not an active client account.", FORBIDDEN: "The caller is neither staff nor that account." })
  @ApiOperation({ summary: "List animals belonging to an owner", description: "Access is restricted by active animal ownership and employee or administrator permissions checked by the domain service." })
  @ApiParam({ name: "ownerId", description: "UUID identifier", schema: { type: "string", format: "uuid" } })
  findByOwner(@Param("ownerId", ParseUUIDPipe) ownerId: string, @CurrentUser() actor: Actor) {
    return this.service.findByOwner(ownerId, actor);
  }

  /**
   * ADMIN or a veterinarian (active employee with the VETERINARIAN job title, checked in the business service). The
   * body is optional: expectedSpeciesId/expectedBreedId make the approval conditional on the reviewed values (409).
   */
  @Put("confirm/:id")
  @ApiOkResponse({ type: AnimalResponseDto, description: "Animal approved." })
  @ApiErrors({ VALIDATION_ERROR: ApiErrorText.INVALID_INPUT, INVALID_VALUE: ApiErrorText.INVALID_ID, FORBIDDEN: "The caller is neither an administrator nor a veterinarian who may approve this animal.", NOT_FOUND: "Animal not found.", CONFLICT: `The species or breed is no longer the reviewed one. ${ApiErrorText.RETRY}` })
  @ApiOperation({ summary: "Approve animal details", description: "Access is restricted by active animal ownership and employee or administrator permissions checked by the domain service." })
  @ApiParam({ name: "id", description: "UUID identifier", schema: { type: "string", format: "uuid" } })
  @Roles(SystemRole.ADMIN, SystemRole.EMPLOYEE)
  confirm(@Param("id", ParseUUIDPipe) id: string, @Body() dto: ConfirmAnimalDto, @CurrentUser() actor: Actor) {
    return this.service.confirm(id, actor, dto);
  }

  @Get(":id")
  @ApiOkResponse({ type: AnimalResponseDto, description: "Animal." })
  @ApiErrors({ INVALID_VALUE: ApiErrorText.INVALID_ID, FORBIDDEN: "The caller cannot access this animal.", NOT_FOUND: "Animal not found." })
  @ApiOperation({ summary: "Get animal", description: "Access is restricted by active animal ownership and employee or administrator permissions checked by the domain service." })
  @ApiParam({ name: "id", description: "UUID identifier", schema: { type: "string", format: "uuid" } })
  getById(@Param("id", ParseUUIDPipe) id: string, @CurrentUser() actor: Actor) { return this.service.getById(id, actor); }

  @Patch(":id")
  @ApiOkResponse({ type: AnimalResponseDto, description: "Animal updated." })
  @ApiErrors({ VALIDATION_ERROR: ApiErrorText.INVALID_INPUT, INVALID_VALUE: "Invalid path id, unknown species or breed, conflicting aliases, null in a required field, future birth date or invalid owner.", FORBIDDEN: "The caller cannot edit this animal, or is not an administrator and tried to change the owner.", NOT_FOUND: "Animal not found.", IN_USE: "The primary tutor cannot change while the animal has open reservations.", CONFLICT: `The tutors changed meanwhile. ${ApiErrorText.RETRY}` })
  @ApiOperation({ summary: "Partially update an animal", description: "Partially updates the animal. Omitted fields remain unchanged; the service checks editing permissions." })
  @ApiParam({ name: "id", description: "UUID identifier", schema: { type: "string", format: "uuid" } })
  updatePartial(@Param("id", ParseUUIDPipe) id: string, @Body() dto: UpdateAnimalDto, @CurrentUser() actor: Actor) {
    return this.service.update(id, dto, actor);
  }

  @Delete(":id")
  @ApiErrors({ INVALID_VALUE: ApiErrorText.INVALID_ID, FORBIDDEN: "Administrators only.", NOT_FOUND: "Animal not found.", IN_USE: "The animal has open reservations or clinical visits.", CONFLICT: ApiErrorText.RETRY })
  @ApiOperation({ summary: "Delete animal", description: "Access is restricted by active animal ownership and employee or administrator permissions checked by the domain service." })
  @ApiParam({ name: "id", description: "UUID identifier", schema: { type: "string", format: "uuid" } })
  @ResponseMessage(AnimalMessage.Deleted)
  @Roles(SystemRole.ADMIN)
  delete(@Param("id", ParseUUIDPipe) id: string) { return this.service.delete(id); }
}
