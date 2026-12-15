import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { MeasurementResponseDto } from "../../animal-measurements/dto/measurement-response.dto";
import { BreedSummaryDto } from "../../breeds/dto/breed-response.dto";
import { SpeciesResponseDto } from "../../species/dto/species-response.dto";
import { RelatedAccountDto } from "../../users/dto/related-account.dto";

/** Animal as embedded in a reservation or clinical visit: its own columns, without species or breed objects. */
export class AnimalRecordDto {
  @ApiProperty({ type: String, format: "uuid" }) id: string;
  @ApiProperty({ type: String }) name: string;
  @ApiProperty({ type: String, format: "uuid" }) speciesId: string;
  @ApiProperty({ type: String, format: "uuid", nullable: true }) breedId: string | null;
  @ApiProperty({ type: String, format: "date", nullable: true }) birthDate: string | null;
  @ApiProperty({ type: String }) color: string;
  @ApiProperty({ type: String, example: "Fêmea", description: "Free text (1-255 characters), returned as it was sent; there is no list of accepted values." }) sex: string;
  @ApiProperty({ type: String, nullable: true }) description: string | null;
  @ApiProperty({ type: String, nullable: true }) notes: string | null;
  @ApiProperty({ type: String, nullable: true, description: "Image URL or embedded legacy data URL." }) imageUrl: string | null;
  @ApiProperty({ type: String, nullable: true }) microchipNumber: string | null;
  @ApiProperty({ type: Boolean, nullable: true, description: "Null means unknown." }) isNeutered: boolean | null;
  @ApiProperty({ type: Boolean, description: "False until an administrator or veterinarian approves the data." }) isVerified: boolean;
  @ApiProperty({ type: String, format: "date-time" }) createdAt: string;
  @ApiProperty({ type: String, format: "date-time" }) updatedAt: string;
  @ApiProperty({ type: String, format: "date-time", nullable: true, description: "Set when the animal was deleted (only in records that keep it, such as past visits)." }) deletedAt: string | null;
}

export class AnimalTutorDto {
  @ApiProperty({ type: RelatedAccountDto }) user: RelatedAccountDto;
  @ApiProperty({ type: Boolean }) isPrimary: boolean;
  @ApiProperty({ type: String, format: "date-time" }) assignedAt: string;
}

export class AnimalBreedDto extends BreedSummaryDto {
  @ApiPropertyOptional({ type: SpeciesResponseDto, description: "Only in the answers to POST and to a PATCH that changes the breed; do not rely on it, use the animal's species." }) species?: SpeciesResponseDto;
}

/** Documentation of the animal `result` (AnimalBusinessService.serializeAnimal). */
export class AnimalResponseDto extends AnimalRecordDto {
  @ApiProperty({ type: SpeciesResponseDto }) species: SpeciesResponseDto;
  @ApiProperty({ type: AnimalBreedDto, nullable: true, description: "Breed object; null without a breed." }) breedDetails: AnimalBreedDto | null;
  @ApiProperty({ type: RelatedAccountDto, nullable: true, description: "Primary tutor; null only for legacy animals without one." }) owner: RelatedAccountDto | null;
  @ApiProperty({ type: [AnimalTutorDto], description: "Active tutors, primary first." }) tutors: AnimalTutorDto[];
  @ApiProperty({ type: Number, nullable: true, description: "Latest WEIGHT measurement." }) weight: number | null;
  @ApiProperty({ type: Number, nullable: true, description: "Latest HEIGHT measurement." }) height: number | null;
  @ApiProperty({ type: [MeasurementResponseDto], description: "Latest measurement of each type." }) latestMeasurements: MeasurementResponseDto[];
  @ApiProperty({ type: "integer", nullable: true, description: "Full years from birthDate; null when it is unknown." }) age: number | null;
  @ApiProperty({ type: String, nullable: true, description: "Breed NAME (text, not an object); see breedDetails." }) breed: string | null;
  @ApiProperty({ type: String, description: "Species name; same as species.name." }) type: string;
  @ApiProperty({ type: String, description: "Alias of sex." }) gender: string;
  @ApiProperty({ type: String, nullable: true, description: "Alias of imageUrl." }) image: string | null;
  @ApiProperty({ type: Boolean, description: "Alias of isVerified." }) confirmed: boolean;
}

/** Animal of a clinical visit. */
export class VisitAnimalDto extends AnimalRecordDto {
  @ApiPropertyOptional({ type: RelatedAccountDto, nullable: true, description: "Primary tutor. Administrators only; absent for other callers." }) owner?: RelatedAccountDto | null;
}
