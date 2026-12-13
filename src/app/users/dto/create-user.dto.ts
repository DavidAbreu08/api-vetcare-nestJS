import { DescriptiveMetadataDto } from "../../core/dto/metadata.dto";
import { ApiProperty } from "@nestjs/swagger";
import { IsString } from "class-validator";
import { AccountField } from "./account-fields";
import { IsPasswordPolicy, PASSWORD_POLICY } from "src/auth/password-policy";

/** Self-register a client account with a password; the role in CLIENT_ROLE_ID is assigned. */
export class CreateUserDto extends DescriptiveMetadataDto {
  @AccountField.name()
  @ApiProperty({ description: "Full display name.", maxLength: 150 })
  name: string;

  @AccountField.email()
  @ApiProperty({ description: "Email address used for the account (stored lowercase).", maxLength: 255 })
  email: string;

  @IsString()
  @IsPasswordPolicy()
  @ApiProperty({ description: "Account password meeting GET /api/vetcare/auth/password-policy.", format: "password", writeOnly: true, minLength: PASSWORD_POLICY.minLength, maxLength: PASSWORD_POLICY.maxLength })
  password: string;
}
