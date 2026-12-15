import { ApiProperty } from "@nestjs/swagger";

export class SpeciesResponseDto {
  @ApiProperty({ type: String, format: "uuid" }) id: string;
  @ApiProperty({ type: String, example: "Cão" }) name: string;
  @ApiProperty({ type: String, nullable: true }) description: string | null;
  @ApiProperty({ type: String, nullable: true }) notes: string | null;
}
