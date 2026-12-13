import { ApiProperty } from "@nestjs/swagger";
import { IsString, MaxLength } from "class-validator";
import { PASSWORD_POLICY } from "../password-policy";

/** Role codes of AuthUserDto.roles: the system roles, independent of the role catalog names. */
export const AUTH_ROLE_CODES = ["ADMIN", "EMPLOYEE", "CLIENT"] as const;
export type AuthRoleCode = (typeof AUTH_ROLE_CODES)[number];

export class LoginDto {
  @ApiProperty({ type: String, format: "email", maxLength: 255, example: "ana@example.com" })
  @IsString()
  @MaxLength(255)
  email: string;

  /** Not checked against the policy here (accounts may predate it); bounded to limit hashing work. */
  @ApiProperty({ type: String, format: "password", writeOnly: true, maxLength: 1024 })
  @IsString()
  @MaxLength(1024)
  password: string;
}

export class AuthUserDto {
  @ApiProperty({ type: String, format: "uuid" })
  id: string;

  @ApiProperty({ type: String })
  name: string;

  @ApiProperty({ type: String, format: "email" })
  email: string;

  @ApiProperty({
    type: String, isArray: true, enum: AUTH_ROLE_CODES, enumName: "AuthRoleCode",
    description: "Active system roles. ADMIN = administrator, EMPLOYEE = staff member with an active employee profile, CLIENT = client/tutor. Ordered ADMIN, EMPLOYEE, CLIENT; may be empty.",
    example: ["CLIENT"],
  })
  roles: AuthRoleCode[];

  @ApiProperty({ type: String, nullable: true, example: null })
  profilePictureUrl: string | null;

  @ApiProperty({ type: Boolean, description: "Always false: the API never issues temporary passwords (staff-created accounts set their first password through the emailed link).", example: false })
  mustChangePassword: boolean;
}

export class AuthSessionDto {
  @ApiProperty({ type: String, description: "Access JWT; send it as Authorization: Bearer. Keep it in memory only." })
  accessToken: string;

  @ApiProperty({ type: String, enum: ["Bearer"], example: "Bearer" })
  tokenType: "Bearer";

  @ApiProperty({ type: "integer", description: "Seconds until the access token expires.", example: 900 })
  expiresIn: number;

  @ApiProperty({ type: () => AuthUserDto })
  user: AuthUserDto;
}

export class PasswordPolicyDto {
  @ApiProperty({ type: "integer", example: PASSWORD_POLICY.minLength, description: "Minimum length in Unicode code points." })
  minLength: number;

  @ApiProperty({ type: "integer", example: PASSWORD_POLICY.maxLength, description: "Maximum length in Unicode code points." })
  maxLength: number;

  @ApiProperty({ type: "integer", example: PASSWORD_POLICY.maxBytes, description: "Maximum size in UTF-8 bytes (bcrypt limit); non-ASCII characters use 2-4 bytes." })
  maxBytes: number;

  @ApiProperty({ type: Boolean, example: PASSWORD_POLICY.requireLowercase, description: "At least one lowercase letter (Unicode Ll)." })
  requireLowercase: boolean;

  @ApiProperty({ type: Boolean, example: PASSWORD_POLICY.requireUppercase, description: "At least one uppercase letter (Unicode Lu)." })
  requireUppercase: boolean;

  @ApiProperty({ type: Boolean, example: PASSWORD_POLICY.requireDigit, description: "At least one digit 0-9." })
  requireDigit: boolean;

  @ApiProperty({ type: Boolean, example: PASSWORD_POLICY.requireSymbol, description: "At least one character that is not a letter, digit or whitespace." })
  requireSymbol: boolean;
}
