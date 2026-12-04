import { Type } from 'class-transformer';
import { IsString, MinLength, IsEmail, IsNumber, IsBoolean, IsObject, ValidateIf, ValidateNested } from 'class-validator';
import { StudentAnamnesisInput } from './student-anamnesis.input';
import { StudentMeasurementInput } from './student-measurement.input';

export class CreateSudentInput {
  @IsString()
  @MinLength(5)
  name: string;

  @IsEmail()
  email: string;

  @IsString()
  @MinLength(8)
  password: string;

  @IsString()
  @MinLength(8)
  confirm_password: string;

  @IsString()
  phone: string;

  @IsString()
  birthdate: string;

  @IsNumber()
  weight: number;

  @IsNumber()
  height: number;

  @IsNumber()
  monthly_value_brl: number;

  @IsBoolean()
  blocked: boolean;

  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  show_workout_timer?: boolean;

  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  show_anamnesis?: boolean;

  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  show_measurements?: boolean;

  @ValidateIf((_, value) => value !== undefined)
  @IsObject()
  @ValidateNested()
  @Type(() => StudentAnamnesisInput)
  anamnesis?: StudentAnamnesisInput;

  @ValidateIf((_, value) => value !== undefined)
  @IsObject()
  @ValidateNested()
  @Type(() => StudentMeasurementInput)
  initial_measurement?: StudentMeasurementInput;
}
