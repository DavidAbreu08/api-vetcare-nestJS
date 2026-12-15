import { ApiProperty } from "@nestjs/swagger";

/** Documentation of CLINIC_POLICY. */
export class ClinicHoursResponseDto {
  @ApiProperty({ type: String, example: "07:00", description: "Opening time, clinic local time (HH:mm)." }) start: string;
  @ApiProperty({ type: String, example: "20:00", description: "Closing time, clinic local time (HH:mm)." }) end: string;
  @ApiProperty({
    type: "array", items: { type: "integer", minimum: 0, maximum: 6 }, example: [1, 2, 3, 4, 5],
    description: "Open weekdays: 0 = Sunday, 1 = Monday ... 6 = Saturday (Sunday is never 7). Same convention as dayOfWeek in employee schedules.",
  })
  days: number[];
  @ApiProperty({ type: "integer", example: 30, description: "Step between candidate appointment starts, in minutes." }) slotDurationMinutes: number;
  @ApiProperty({ type: String, example: "Europe/Lisbon", description: "IANA time zone of start and end." }) timeZone: string;
}
