import { IsDateString, IsNumber, IsOptional, Matches, Max, Min } from 'class-validator';

export class StudentMeasurementInput {
  @Matches(/^(?!0000)\d{4}-\d{2}-\d{2}$/)
  @IsDateString({ strict: true })
  measured_on: string;
}

export const measurementFields = [
  'weight_kg', 'height_cm', 'chest_cm', 'waist_cm', 'abdomen_cm', 'hips_cm',
  'right_arm_cm', 'left_arm_cm', 'right_thigh_cm', 'left_thigh_cm',
] as const;

type MeasurementField = (typeof measurementFields)[number];

export interface StudentMeasurementInput extends Partial<Record<MeasurementField, number>> {}

export const measurementBounds = { min: 0.01, max: 1000 };

for (const field of measurementFields) {
  IsOptional()(StudentMeasurementInput.prototype, field);
  IsNumber()(StudentMeasurementInput.prototype, field);
  Min(measurementBounds.min)(StudentMeasurementInput.prototype, field);
  Max(measurementBounds.max)(StudentMeasurementInput.prototype, field);
}
