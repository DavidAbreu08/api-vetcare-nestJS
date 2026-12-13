import { IsString, Matches } from "class-validator";
import { AuthMessages } from "../auth.messages";
import { IsPasswordPolicy, PASSWORD_POLICY } from "../password-policy";
import { ApiProperty } from "@nestjs/swagger";

/** Format of the tokens issued by generateResetToken (32 random bytes as lowercase hex). */
export const RESET_TOKEN_FORMAT = /^[0-9a-f]{64}$/;

export class ResetPasswordDto {
  @ApiProperty({ type: String, pattern: "^[0-9a-f]{64}$", minLength: 64, maxLength: 64, writeOnly: true, description: "Single-use reset token from the recovery email." })
  @IsString()
  @Matches(RESET_TOKEN_FORMAT, { message: AuthMessages.INVALID_RESET_TOKEN_FORMAT })
  resetToken: string;

  @ApiProperty({ type: String, format: "password", writeOnly: true, minLength: PASSWORD_POLICY.minLength, maxLength: PASSWORD_POLICY.maxLength, description: "New password meeting GET /api/vetcare/auth/password-policy." })
  @IsString()
  @IsPasswordPolicy()
  newPassword: string;

  @ApiProperty({ type: String, format: "password", writeOnly: true, description: "Must match newPassword." })
  @IsString()
  confirmNewPassword: string;
}
