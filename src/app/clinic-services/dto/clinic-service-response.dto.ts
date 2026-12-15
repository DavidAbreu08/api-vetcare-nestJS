import { ApiProperty } from "@nestjs/swagger";

export class ClinicServiceResponseDto {
  @ApiProperty({ type: String, format: "uuid" }) id: string;
  @ApiProperty({ type: String, example: "CONSULTA_GERAL" }) code: string;
  @ApiProperty({ type: String, example: "Consulta geral" }) name: string;
  @ApiProperty({ type: String, nullable: true }) description: string | null;
  @ApiProperty({ type: "integer", example: 30 }) durationMinutes: number;
  @ApiProperty({ type: Boolean, description: "Always true for non-administrators, who only get active services." }) isActive: boolean;
  @ApiProperty({ type: String, format: "date-time" }) createdAt: string;
  @ApiProperty({ type: String, format: "date-time" }) updatedAt: string;
}
