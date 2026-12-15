import { ApiProperty } from "@nestjs/swagger";
import { SpeciesResponseDto } from "../../species/dto/species-response.dto";

/** Breed without its species object (as embedded in an animal). */
export class BreedSummaryDto {
  @ApiProperty({ type: String, format: "uuid" }) id: string;
  @ApiProperty({ type: String, format: "uuid" }) speciesId: string;
  @ApiProperty({ type: String, example: "Labrador Retriever" }) name: string;
  @ApiProperty({ type: String, nullable: true }) description: string | null;
  @ApiProperty({ type: String, nullable: true }) notes: string | null;
}

export class BreedResponseDto extends BreedSummaryDto {
  @ApiProperty({ type: SpeciesResponseDto }) species: SpeciesResponseDto;
}
