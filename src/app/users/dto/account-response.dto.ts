import { ApiProperty } from "@nestjs/swagger";

/** Account without sensitive fields (no password hash, no password_changed_at); shape of serializeAccount. */
export class AccountResponseDto {
  @ApiProperty({ type: String, format: "uuid" }) id: string;
  @ApiProperty({ type: String }) name: string;
  @ApiProperty({ type: String, format: "email" }) email: string;
  @ApiProperty({ type: String, nullable: true, example: null }) phone: string | null;
  @ApiProperty({ type: String, format: "date", nullable: true, example: null }) birthDate: string | null;
  @ApiProperty({ type: String, nullable: true, example: null, description: "Nine digits." }) nif: string | null;
  @ApiProperty({ type: String, nullable: true, example: null }) profilePictureUrl: string | null;
  @ApiProperty({ type: Boolean }) isActive: boolean;
  @ApiProperty({ type: String, nullable: true, example: null }) description: string | null;
  @ApiProperty({ type: String, nullable: true, example: null }) notes: string | null;
  @ApiProperty({ type: String, format: "date-time" }) createdAt: Date;
  @ApiProperty({ type: String, format: "date-time" }) updatedAt: Date;
}
