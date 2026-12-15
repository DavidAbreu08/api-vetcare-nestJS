import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { ReservationStatus } from "../../core/enums/reservation-status.enum";
import { ReservationHistoryAction } from "../enums/reservation-history-action.enum";

/**
 * State before or after an event. Status changes carry the snapshot (status to cancelledAt); EMPLOYEE_ASSIGNED and
 * EMPLOYEE_CHANGED only employeeId; CLIENT_CHANGED only clientId.
 */
export class ReservationHistoryDataDto {
  @ApiPropertyOptional({ enum: ReservationStatus }) status?: ReservationStatus;
  @ApiPropertyOptional({ type: String, format: "uuid", nullable: true }) employeeId?: string | null;
  @ApiPropertyOptional({ type: String, format: "uuid", nullable: true, description: "Absent in older events." }) serviceId?: string | null;
  @ApiPropertyOptional({ type: String, format: "date-time" }) startAt?: string;
  @ApiPropertyOptional({ type: String, format: "date-time" }) endAt?: string;
  @ApiPropertyOptional({ type: String, format: "date-time", nullable: true }) confirmedAt?: string | null;
  @ApiPropertyOptional({ type: String, format: "date-time", nullable: true }) cancelledAt?: string | null;
  @ApiPropertyOptional({ type: String, format: "uuid", description: "Only in COMPLETED events." }) clinicalVisitId?: string;
  @ApiPropertyOptional({ type: String, format: "uuid", nullable: true, description: "Only in CLIENT_CHANGED events; null for non-administrators unless it is their own id." }) clientId?: string | null;
}

/** Documentation of a history event (serializeHistoryEvent). */
export class ReservationHistoryResponseDto {
  @ApiProperty({ type: String, format: "uuid" }) id: string;
  @ApiProperty({ type: String, format: "uuid" }) reservationId: string;
  @ApiProperty({ enum: ReservationHistoryAction }) action: ReservationHistoryAction;
  @ApiProperty({ type: String, format: "uuid", nullable: true, description: "Account that made the change. Non-administrators only see their own id (null otherwise); null also means a system change." }) changedBy: string | null;
  @ApiProperty({ type: Boolean, description: "True when the caller made the change." }) changedBySelf: boolean;
  @ApiProperty({ type: ReservationHistoryDataDto, nullable: true }) oldData: ReservationHistoryDataDto | null;
  @ApiProperty({ type: ReservationHistoryDataDto, nullable: true }) newData: ReservationHistoryDataDto | null;
  @ApiProperty({ type: String, nullable: true }) reason: string | null;
  @ApiProperty({ type: String, format: "date-time" }) createdAt: string;
}
