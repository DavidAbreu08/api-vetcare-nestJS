import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { AccountResponseDto } from "../../users/dto/account-response.dto";

/** Employee attached to a reservation or clinical visit (projectEmployee). */
export class RecordEmployeeDto {
  @ApiProperty({ type: String, format: "uuid", description: "Employee profile id (vc_employees.id)." }) id: string;
  @ApiProperty({ type: String }) name: string;
  @ApiProperty({ type: String, nullable: true }) profilePictureUrl: string | null;
  @ApiPropertyOptional({ type: String, format: "uuid", description: "Account id. Administrators only; absent for other callers." }) userId?: string;
  @ApiPropertyOptional({ type: AccountResponseDto, nullable: true, description: "Account. Administrators only; absent for other callers." }) user?: AccountResponseDto | null;
}
