import { IsOptional, IsString, MaxLength } from 'class-validator';

export class StudentAnamnesisInput {
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  goals?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  exercise_history?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  availability?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  health_history?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  pain_and_injuries?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  medications_and_allergies?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  lifestyle?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  additional_notes?: string;
}
