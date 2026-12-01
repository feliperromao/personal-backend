import { ExerciseCategory } from './enum/exercise.type';

export class Exercise {
  id: string;
  name: string;
  type: ExerciseCategory;
  personal_id: string;
  instructions?: string;
  video?: string;
  rest: number;
  series: number;
}
