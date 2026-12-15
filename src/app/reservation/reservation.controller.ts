import { ApiTags, ApiOperation, ApiBearerAuth, ApiParam, ApiOkResponse, ApiCreatedResponse } from "@nestjs/swagger";
import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from "@nestjs/common";
import { AuthGuard } from "@nestjs/passport";
import { Actor } from "../core/authorization";
import { CurrentUser } from "../core/decorators/current-user.decorator";
import { Roles } from "../core/decorators/roles.decorator";
import { ListQueryDto } from "../core/dto/list-query.dto";
import { SystemRole } from "../core/enums/system-role.enum";
import { RolesGuard } from "../core/guards/roles/roles.guard";
import { CreateReservationDto } from "./dto/create-reservation.dto";
import { ListReservationsQueryDto } from "./dto/list-reservations-query.dto";
import { ReservationResponseDto } from "./dto/reservation-response.dto";
import { AssignReservationEmployeeDto, ReservationReasonDto, RescheduleReservationDto } from "./dto/reservation-actions.dto";
import { ReservationService } from "./reservation.service";
import { ApiErrors, ApiErrorText } from "../core/openapi/api-errors";
import { ReservationHistoryResponseDto } from "../reservation-history/dto/reservation-history-response.dto";

/**
 * One route per operation. Reads are scoped by the business service (administrator: all; active employee:
 * assigned to them; client: own). Scheduling decisions (assign, confirm, reschedule, no-show) are administrative;
 * clients may cancel their own reservations. Completion happens only through /api/vetcare/clinical-visits/:id/complete.
 */
@Controller("reservations")
@ApiTags("Reservations")
@ApiBearerAuth("bearer")
@UseGuards(AuthGuard("jwt"), RolesGuard)
export class ReservationController {
  constructor(private readonly service: ReservationService) {}

  @Get()
  @ApiErrors({ VALIDATION_ERROR: ApiErrorText.INVALID_INPUT, INVALID_VALUE: "from or to is not a valid instant." })
  @ApiOperation({ summary: "List reservations", description: "Reads are scoped to the client or assigned employee; administrators can read all reservations. Actions enforce reservation state and user permissions. The createdBy filter only narrows that scope (non-administrators: their own id only); creating a reservation for a client grants no read access. The order is fixed (startAt ascending): use from/to to read recent or upcoming reservations without paging through the older ones." })
  @ApiOkResponse({ description: "Reservations visible to the caller, projected per caller, ordered by startAt, then id, ascending (oldest first).", type: ReservationResponseDto, isArray: true })
  @Roles(SystemRole.ADMIN, SystemRole.EMPLOYEE, SystemRole.CLIENT)
  list(@Query() query: ListReservationsQueryDto, @CurrentUser() actor: Actor) { return this.service.list(query, actor); }

  @Get(":id")
  @ApiErrors({ INVALID_VALUE: ApiErrorText.INVALID_ID, FORBIDDEN: "The caller cannot read this reservation.", NOT_FOUND: "Reservation not found." })
  @ApiOperation({ summary: "Get reservation", description: "Reads are scoped to the client or assigned employee; administrators can read all reservations. Actions enforce reservation state and user permissions." })
  @ApiOkResponse({ description: "Reservation projected for the caller (createdBy/createdBySelf included).", type: ReservationResponseDto })
  @ApiParam({ name: "id", description: "UUID identifier", schema: { type: "string", format: "uuid" } })
  @Roles(SystemRole.ADMIN, SystemRole.EMPLOYEE, SystemRole.CLIENT)
  getById(@Param("id", ParseUUIDPipe) id: string, @CurrentUser() actor: Actor) { return this.service.getById(id, actor); }

  @Get(":id/history")
  @ApiOkResponse({ type: ReservationHistoryResponseDto, isArray: true, description: "Events in chronological order (oldest first)." })
  @ApiErrors({ VALIDATION_ERROR: ApiErrorText.INVALID_INPUT, INVALID_VALUE: ApiErrorText.INVALID_ID, FORBIDDEN: "The caller cannot read this reservation.", NOT_FOUND: "Reservation not found." })
  @ApiOperation({ summary: "Get reservation history", description: "Reads are scoped to the client or assigned employee; administrators can read all reservations. Actions enforce reservation state and user permissions." })
  @ApiParam({ name: "id", description: "UUID identifier", schema: { type: "string", format: "uuid" } })
  @Roles(SystemRole.ADMIN, SystemRole.EMPLOYEE, SystemRole.CLIENT)
  getHistory(@Param("id", ParseUUIDPipe) id: string, @Query() query: ListQueryDto, @CurrentUser() actor: Actor) {
    return this.service.getHistory(id, query, actor);
  }

  @Post()
  @ApiErrors({ VALIDATION_ERROR: ApiErrorText.INVALID_INPUT, INVALID_VALUE: "Start in the past, outside clinic hours, endAt that does not match the service duration, client who is not a tutor of the animal, or (administrators) an employee who is invalid or not qualified.", FORBIDDEN: "Only administrators may send employeeId.", NOT_FOUND: "Animal, client or service not found (inactive services are not found for non-administrators).", CONFLICT: `The clinic is closed in that period, the animal, client or tutorship is no longer available, or (administrators) the service is inactive or the employee sent in employeeId is busy or outside their schedule. A time already taken by another booking is NOT a conflict without employeeId: the reservation is created as PENDING. ${ApiErrorText.RETRY}`, SERVICE_UNAVAILABLE: "The scheduling lock could not be obtained; retry (administrators, with employeeId)." })
  @ApiOperation({ summary: "Create reservation", description: "Reads are scoped to the client or assigned employee; administrators can read all reservations. Actions enforce reservation state and user permissions. The author (createdBy) is always the caller and cannot be sent in the body (400). serviceId is required (existing, active service); endAt = startAt + the service duration, which only administrators may override." })
  @ApiCreatedResponse({ description: "Reservation created (PENDING), projected for the caller.", type: ReservationResponseDto })
  @Roles(SystemRole.ADMIN, SystemRole.EMPLOYEE, SystemRole.CLIENT)
  create(@Body() dto: CreateReservationDto, @CurrentUser() actor: Actor) { return this.service.create(dto, actor); }

  @Patch(":id/employee")
  @ApiErrors({ VALIDATION_ERROR: ApiErrorText.INVALID_INPUT, INVALID_VALUE: "Invalid path id, or an employee who is invalid or not qualified for the service.", FORBIDDEN: "Administrators only.", NOT_FOUND: "Reservation not found.", ALREADY_EXISTS: "That employee is already assigned.", CONFLICT: `The reservation is not PENDING, or the employee is busy or outside their schedule. ${ApiErrorText.RETRY}`, SERVICE_UNAVAILABLE: "The scheduling lock could not be obtained; retry." })
  @ApiOperation({ summary: "Assign an employee to a reservation", description: "Reads are scoped to the client or assigned employee; administrators can read all reservations. Actions enforce reservation state and user permissions." })
  @ApiOkResponse({ description: "Reservation projected for the caller (createdBy/createdBySelf included).", type: ReservationResponseDto })
  @ApiParam({ name: "id", description: "UUID identifier", schema: { type: "string", format: "uuid" } })
  @Roles(SystemRole.ADMIN)
  assignEmployee(@Param("id", ParseUUIDPipe) id: string, @Body() dto: AssignReservationEmployeeDto, @CurrentUser() actor: Actor) {
    return this.service.assignEmployee(id, dto, actor);
  }

  @Post(":id/confirm")
  @ApiErrors({ VALIDATION_ERROR: ApiErrorText.INVALID_INPUT, INVALID_VALUE: "Invalid path id, start in the past, or an employee who is no longer valid or qualified.", FORBIDDEN: "Administrators only.", NOT_FOUND: "Reservation not found.", CONFLICT: `The state does not allow it, no employee is assigned, the employee is busy, or a clinical visit exists. ${ApiErrorText.RETRY}`, SERVICE_UNAVAILABLE: "The scheduling lock could not be obtained; retry." })
  @ApiOperation({ summary: "Confirm a reservation", description: "Reads are scoped to the client or assigned employee; administrators can read all reservations. Actions enforce reservation state and user permissions. 409 when the reservation already has a clinical visit (voided included)." })
  @ApiOkResponse({ description: "Reservation projected for the caller (createdBy/createdBySelf included).", type: ReservationResponseDto })
  @ApiParam({ name: "id", description: "UUID identifier", schema: { type: "string", format: "uuid" } })
  @HttpCode(HttpStatus.OK)
  @Roles(SystemRole.ADMIN)
  confirm(@Param("id", ParseUUIDPipe) id: string, @Body() dto: ReservationReasonDto, @CurrentUser() actor: Actor) {
    return this.service.confirm(id, dto, actor);
  }

  @Post(":id/reschedule")
  @ApiErrors({ VALIDATION_ERROR: ApiErrorText.INVALID_INPUT, INVALID_VALUE: "Invalid path id, unchanged or invalid period, or an employee who is not qualified.", FORBIDDEN: "Administrators only.", NOT_FOUND: "Reservation not found.", CONFLICT: `The state does not allow it, the new time is not available, or a clinical visit exists. ${ApiErrorText.RETRY}`, SERVICE_UNAVAILABLE: "The scheduling lock could not be obtained; retry." })
  @ApiOperation({ summary: "Reschedule a reservation", description: "Reads are scoped to the client or assigned employee; administrators can read all reservations. Actions enforce reservation state and user permissions. Without endAt the reservation keeps its current duration; an assigned employee must still be qualified for its service. 409 when the reservation already has a clinical visit (voided included)." })
  @ApiOkResponse({ description: "Reservation projected for the caller (createdBy/createdBySelf included).", type: ReservationResponseDto })
  @ApiParam({ name: "id", description: "UUID identifier", schema: { type: "string", format: "uuid" } })
  @HttpCode(HttpStatus.OK)
  @Roles(SystemRole.ADMIN)
  reschedule(@Param("id", ParseUUIDPipe) id: string, @Body() dto: RescheduleReservationDto, @CurrentUser() actor: Actor) {
    return this.service.reschedule(id, dto, actor);
  }

  @Post(":id/cancel")
  @ApiErrors({ VALIDATION_ERROR: ApiErrorText.INVALID_INPUT, INVALID_VALUE: ApiErrorText.INVALID_ID, FORBIDDEN: "The caller is neither an administrator nor the client of the reservation.", NOT_FOUND: "Reservation not found.", CONFLICT: `The reservation is already COMPLETED, CANCELLED or NO_SHOW, has already started (non-administrators), or has an active clinical visit. ${ApiErrorText.RETRY}` })
  @ApiOperation({ summary: "Cancel a reservation", description: "Reads are scoped to the client or assigned employee; administrators can read all reservations. Actions enforce reservation state and user permissions." })
  @ApiOkResponse({ description: "Reservation projected for the caller (createdBy/createdBySelf included).", type: ReservationResponseDto })
  @ApiParam({ name: "id", description: "UUID identifier", schema: { type: "string", format: "uuid" } })
  @HttpCode(HttpStatus.OK)
  @Roles(SystemRole.ADMIN, SystemRole.EMPLOYEE, SystemRole.CLIENT)
  cancel(@Param("id", ParseUUIDPipe) id: string, @Body() dto: ReservationReasonDto, @CurrentUser() actor: Actor) {
    return this.service.cancel(id, dto, actor);
  }

  @Post(":id/no-show")
  @ApiErrors({ VALIDATION_ERROR: ApiErrorText.INVALID_INPUT, INVALID_VALUE: ApiErrorText.INVALID_ID, FORBIDDEN: "Administrators only.", NOT_FOUND: "Reservation not found.", CONFLICT: `The reservation is not CONFIRMED, it is too early, or it has an active clinical visit. ${ApiErrorText.RETRY}` })
  @ApiOperation({ summary: "Mark a reservation as no-show", description: "Reads are scoped to the client or assigned employee; administrators can read all reservations. Actions enforce reservation state and user permissions." })
  @ApiOkResponse({ description: "Reservation projected for the caller (createdBy/createdBySelf included).", type: ReservationResponseDto })
  @ApiParam({ name: "id", description: "UUID identifier", schema: { type: "string", format: "uuid" } })
  @HttpCode(HttpStatus.OK)
  @Roles(SystemRole.ADMIN)
  markNoShow(@Param("id", ParseUUIDPipe) id: string, @Body() dto: ReservationReasonDto, @CurrentUser() actor: Actor) {
    return this.service.markNoShow(id, dto, actor);
  }
}
