import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { ClinicalVisitStatus } from "../../clinical-visits/enums/clinical-visit-status.enum";

export class MeasurementTypeSummaryDto {
  @ApiProperty({ type: String, format: "uuid" }) id: string;
  @ApiProperty({ type: String, example: "WEIGHT" }) code: string;
  @ApiProperty({ type: String }) name: string;
  @ApiProperty({ type: String, example: "kg" }) unit: string;
  @ApiProperty({ type: Boolean }) isActive: boolean;
  @ApiProperty({ type: String, nullable: true }) description: string | null;
  @ApiProperty({ type: String, nullable: true }) notes: string | null;
  @ApiProperty({ type: String, format: "date-time" }) createdAt: string;
  @ApiProperty({ type: String, format: "date-time" }) updatedAt: string;
}

/** Documentation of a measurement as read (projectMeasurement). */
export class MeasurementResponseDto {
  @ApiProperty({ type: String, format: "uuid" }) id: string;
  @ApiProperty({ type: String, format: "uuid" }) animalId: string;
  @ApiProperty({ type: String, nullable: true }) name: string | null;
  @ApiProperty({ type: String, format: "uuid" }) measurementTypeId: string;
  @ApiProperty({ type: MeasurementTypeSummaryDto }) measurementType: MeasurementTypeSummaryDto;
  @ApiProperty({ type: Number, example: 12.125, description: "JSON number, at most six decimal places, in measurementType.unit." }) value: number;
  @ApiProperty({ type: String, format: "date-time", nullable: true, description: "UTC instant; null for imported observations of unknown time." }) measuredAt: string | null;
  @ApiProperty({ type: String, nullable: true }) description: string | null;
  @ApiProperty({ type: String, nullable: true }) notes: string | null;
  @ApiProperty({ type: String, format: "uuid", description: "Account that recorded it." }) recordedBy: string;
  @ApiPropertyOptional({ type: String, format: "uuid", nullable: true, description: "Last editor; null until the first update. Staff only; absent for clients." }) updatedBy?: string | null;
  @ApiProperty({ type: String, format: "uuid", nullable: true }) clinicalVisitId: string | null;
  @ApiProperty({ enum: ClinicalVisitStatus, enumName: "ClinicalVisitStatus", nullable: true, description: "Status of the linked clinical visit; null without a visit." }) clinicalVisitStatus: ClinicalVisitStatus | null;
  @ApiProperty({ type: String, format: "date-time", nullable: true, description: "Always null in reads (deleted measurements are not returned)." }) deletedAt: string | null;
  @ApiProperty({ type: String, format: "uuid", nullable: true, description: "Always null in reads." }) deletedBy: string | null;
  @ApiProperty({ type: String, nullable: true, description: "Always null in reads." }) deleteReason: string | null;
  @ApiProperty({ type: String, format: "date-time" }) createdAt: string;
  @ApiProperty({ type: String, format: "date-time" }) updatedAt: string;
}
