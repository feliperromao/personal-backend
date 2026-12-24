import { EXERCISE_TYPE } from '@src/exercises/enum/exercise.type';
import { Transform } from 'class-transformer';
import { IsBoolean, IsString, IsOptional, IsNumber, ValidateIf } from 'class-validator';

const parseNumber = ({ value }: { value: unknown }) =>
  typeof value === 'string' && value.trim() ? Number(value) : value;

export class CreateExerciseInput {

  @IsString()
  name: string;

  @IsString()
  type: EXERCISE_TYPE;

  @IsString()
  @IsOptional()
  instructions?: string;

  @Transform(parseNumber)
  @IsNumber()
  rest: number;

  @Transform(parseNumber)
  @IsNumber()
  series: number;

}

export class UpdateExerciseInput extends CreateExerciseInput {
  @Transform(({ value }) => value === 'true' ? true : value === 'false' ? false : value)
  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  remove_video?: boolean;
}
