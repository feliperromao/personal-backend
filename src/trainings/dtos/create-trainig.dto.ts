import { Exercise } from '@src/exercises/exercise.entity';
import {
  ArrayMaxSize, ArrayMinSize, ArrayUnique, IsString, IsOptional, IsBoolean, IsArray,
  IsInt, IsIn, Matches, Max, MaxLength, Min, ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ExerciseCategory, EXERCISE_TYPE } from '@src/exercises/enum/exercise.type';
import { ExerciseGroup } from '../training.entity';

export const maxTrainingExercises = 64;
export const maxTrainingGroups = 32;

class TrainingExerciseDto implements Exercise {
  @IsString()
  @Matches(/\S/)
  @MaxLength(64)
  id: string;

  @IsString()
  @Matches(/\S/)
  @MaxLength(120)
  name: string;

  @IsIn([...Object.values(EXERCISE_TYPE), ...Object.keys(EXERCISE_TYPE)])
  type: ExerciseCategory;

  @IsString()
  @IsOptional()
  @MaxLength(64)
  personal_id: string;

  @IsString()
  @IsOptional()
  @MaxLength(2500)
  instructions?: string;

  @IsBoolean()
  @IsOptional()
  load_progression?: boolean;

  @IsString()
  @IsOptional()
  @MaxLength(2048)
  video?: string;

  @IsInt()
  @Min(0)
  @Max(3600)
  rest: number;

  @IsInt()
  @Min(1)
  @Max(100)
  series: number;
}

class TrainingExerciseGroupDto implements ExerciseGroup {
  @IsString()
  @Matches(/\S/)
  @MaxLength(64)
  id: string;

  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(maxTrainingExercises)
  @ArrayUnique()
  @IsString({ each: true })
  @MaxLength(64, { each: true })
  exercise_ids: string[];

  @IsInt()
  @Min(1)
  @Max(100)
  series: number;

  @IsInt()
  @Min(0)
  @Max(3600)
  rest: number;
}

export class CreateTrainingDto {
  @IsString()
  @Matches(/\S/)
  @MaxLength(120)
  name: string;

  @IsString()
  @IsOptional()
  @MaxLength(2500)
  description?: string;

  @IsBoolean()
  show_to_student: boolean;

  @IsString()
  @IsOptional()
  @MaxLength(64)
  student_id?: string;

  @IsArray()
  @ArrayMaxSize(maxTrainingExercises)
  @ArrayUnique((exercise: TrainingExerciseDto) => exercise?.id)
  @ValidateNested({ each: true })
  @Type(() => TrainingExerciseDto)
  exercises?: TrainingExerciseDto[];

  @IsArray()
  @IsOptional()
  @ArrayMaxSize(maxTrainingGroups)
  @ValidateNested({ each: true })
  @Type(() => TrainingExerciseGroupDto)
  exercise_groups?: TrainingExerciseGroupDto[];
}
