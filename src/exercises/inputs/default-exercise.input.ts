import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsString, MinLength, ValidateIf } from 'class-validator';
import { EXERCISE_TYPE } from '../enum/exercise.type';

export class DefaultExerciseInput {
  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsString()
  @MinLength(3)
  name: string;

  @IsIn(Object.keys(EXERCISE_TYPE))
  type: keyof typeof EXERCISE_TYPE;

  @Transform(({ value }) => value === 'true' ? true : value === 'false' ? false : value)
  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  active?: boolean;
}

export class UpdateDefaultExerciseInput extends DefaultExerciseInput {
  @Transform(({ value }) => value === 'true' ? true : value === 'false' ? false : value)
  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  remove_video?: boolean;
}

export class UpdateDefaultExerciseStatusInput {
  @IsBoolean()
  active: boolean;
}
