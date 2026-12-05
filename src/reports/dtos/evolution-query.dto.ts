import { IsOptional, IsString } from 'class-validator';

export class ReportSubjectQueryDto {
  @IsOptional()
  @IsString()
  student_id?: string;
}

export class EvolutionQueryDto extends ReportSubjectQueryDto {
  @IsOptional()
  @IsString()
  training_id?: string;

  @IsOptional()
  @IsString()
  exercise_id?: string;
}
