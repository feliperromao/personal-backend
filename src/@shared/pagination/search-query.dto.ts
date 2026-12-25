import { EXERCISE_TYPE } from '@src/exercises/enum/exercise.type';
import { Transform, TransformFnParams } from 'class-transformer';
import { IsInt, IsString, IsOptional, Max, MaxLength, Min } from 'class-validator';

const decimal = ({ value }: TransformFnParams) => typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;

export default class SearchQueryDto {
  @IsString()
  @IsOptional()
  @MaxLength(120)
  search?: string;

  @IsString()
  @IsOptional()
  @MaxLength(64)
  student_id?: string;

  @IsString()
  @IsOptional()
  @MaxLength(32)
  exercise_type?: EXERCISE_TYPE;

  @IsOptional()
  @Transform(decimal)
  @IsInt()
  @Min(1)
  @Max(1000)
  page?: number;

  @IsOptional()
  @Transform(decimal)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}
