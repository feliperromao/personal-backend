import { ExerciseCategory } from '@src/exercises/enum/exercise.type';

export interface ExerciseDto {
  name: string;
  personal_id: string;
  instructions?: string;
  type: ExerciseCategory;
  video?: string;
  rest: number;
  series: number;
}
