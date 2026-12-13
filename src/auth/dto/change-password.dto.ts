import { IsString, MaxLength } from "class-validator";
import { ApiProperty } from "@nestjs/swagger";
import { IsPasswordPolicy, PASSWORD_POLICY } from "../password-policy";

export class ChangePasswordDto {
  @ApiProperty({ type: String, format: "password", writeOnly: true, maxLength: 1024, description: "Current account password (wrong value: 400 INVALID_VALUE)." })
  @IsString()
  @MaxLength(1024)
  oldPassword: string;

  @ApiProperty({ type: String, format: "password", writeOnly: true, minLength: PASSWORD_POLICY.minLength, maxLength: PASSWORD_POLICY.maxLength, description: "New password meeting GET /api/vetcare/auth/password-policy; must differ from oldPassword." })
  @IsString()
  @IsPasswordPolicy()
  newPassword: string;

  @ApiProperty({ type: String, format: "password", writeOnly: true, description: "Must match newPassword." })
  @IsString()
  confirmNewPassword: string;
}
