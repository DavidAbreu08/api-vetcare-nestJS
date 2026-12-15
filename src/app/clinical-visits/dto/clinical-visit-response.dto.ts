import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { VisitAnimalDto } from "../../animal/dto/animal-response.dto";
import { RecordEmployeeDto } from "../../employees/dto/record-employee.dto";
import { ClinicalVisitStatus } from "../enums/clinical-visit-status.enum";

const PROFESSIONAL_ONLY = "Only with professional access to the visit; absent for the animal's tutors.";
const ADMIN_ONLY = "Administrators only; absent for other callers.";

/** Documentation of the clinical visit `result` (serializeClinicalVisit). */
export class ClinicalVisitResponseDto {
  @ApiProperty({ type: String, format: "uuid" }) id: string;
  @ApiProperty({ type: String, format: "uuid", nullable: true, description: "Null for walk-ins." }) reservationId: string | null;
  @ApiProperty({ type: String, format: "uuid" }) animalId: string;
  @ApiProperty({ type: VisitAnimalDto }) animal: VisitAnimalDto;
  @ApiProperty({ type: String, format: "uuid", description: "Responsible employee (vc_employees.id)." }) employeeId: string;
  @ApiProperty({ type: RecordEmployeeDto }) employee: RecordEmployeeDto;
  @ApiProperty({ enum: ClinicalVisitStatus, enumName: "ClinicalVisitStatus" }) status: ClinicalVisitStatus;
  @ApiProperty({ type: String, format: "date-time" }) startedAt: string;
  @ApiProperty({ type: String, format: "date-time", nullable: true }) endedAt: string | null;
  @ApiProperty({ type: String, nullable: true }) description: string | null;
  @ApiPropertyOptional({ type: String, nullable: true, description: PROFESSIONAL_ONLY }) clinicalNotes?: string | null;
  @ApiProperty({ type: String, format: "date-time", nullable: true }) voidedAt: string | null;
  @ApiPropertyOptional({ type: String, nullable: true, description: PROFESSIONAL_ONLY }) voidReason?: string | null;
  @ApiPropertyOptional({ type: String, format: "uuid", nullable: true, description: ADMIN_ONLY }) voidedBy?: string | null;
  @ApiPropertyOptional({ type: String, format: "uuid", nullable: true, description: ADMIN_ONLY }) completedBy?: string | null;
  @ApiProperty({ type: String, format: "date-time" }) createdAt: string;
  @ApiProperty({ type: String, format: "date-time" }) updatedAt: string;
}
