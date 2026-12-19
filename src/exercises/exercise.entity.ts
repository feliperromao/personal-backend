import { ExerciseCategory } from './enum/exercise.type';

export class Exercise {
  id: string;
  name: string;
  type: ExerciseCategory;
  personal_id: string;
  instructions?: string;
  load_progression?: boolean;
  video?: string;
  rest: number;
  series: number;
}
