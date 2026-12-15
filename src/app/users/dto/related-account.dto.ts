import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";

const ADMIN_ONLY = "Administrators only; absent for other callers.";

/** Account related to a record (projectRelatedUser): contact data for everyone, the full account for administrators. */
export class RelatedAccountDto {
  @ApiProperty({ type: String, format: "uuid" }) id: string;
  @ApiProperty({ type: String }) name: string;
  @ApiProperty({ type: String, format: "email" }) email: string;
  @ApiProperty({ type: String, nullable: true }) phone: string | null;
  @ApiPropertyOptional({ type: String, format: "date", nullable: true, description: ADMIN_ONLY }) birthDate?: string | null;
  @ApiPropertyOptional({ type: String, nullable: true, description: `Nine digits. ${ADMIN_ONLY}` }) nif?: string | null;
  @ApiPropertyOptional({ type: String, nullable: true, description: ADMIN_ONLY }) profilePictureUrl?: string | null;
  @ApiPropertyOptional({ type: Boolean, description: ADMIN_ONLY }) isActive?: boolean;
  @ApiPropertyOptional({ type: String, nullable: true, description: ADMIN_ONLY }) description?: string | null;
  @ApiPropertyOptional({ type: String, nullable: true, description: ADMIN_ONLY }) notes?: string | null;
  @ApiPropertyOptional({ type: String, format: "date-time", description: ADMIN_ONLY }) createdAt?: string;
  @ApiPropertyOptional({ type: String, format: "date-time", description: ADMIN_ONLY }) updatedAt?: string;
}
