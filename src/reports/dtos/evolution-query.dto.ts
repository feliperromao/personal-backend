import { IsOptional, IsString, MaxLength } from 'class-validator';

export class ReportSubjectQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(64)
  student_id?: string;
}

export class EvolutionQueryDto extends ReportSubjectQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(64)
  training_id?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  exercise_id?: string;
}
