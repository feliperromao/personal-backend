import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ExerciseDto } from '@src/exercises/dtos/exercise.dto';
import { ExerciseRepository } from '@src/@infra/repository/exercise/exercise.repository';
import { DEFAULT_EXERCISE_OWNER } from '@src/@infra/models/exercise/mongoose/exercise.model';
import { Exercise } from './exercise.entity';
import ExerciseFactory from '@src/exercises/exercise.factory';
import { UsersService } from '@src/users/users.service';
import { DefaultExerciseInput } from './inputs/default-exercise.input';

@Injectable()
export class ExercisesService {
  constructor(
    private readonly repository: ExerciseRepository,
    private readonly usersService: UsersService,
  ) { }

  async create(exerciseData: ExerciseDto): Promise<Exercise> {
    const subscription = await this.usersService.getSubscriptionLimits(exerciseData.personal_id);
    if (!subscription.unlimited_exercises && await this.repository.countByPersonal(exerciseData.personal_id) >= subscription.max_exercises) {
      const resource = subscription.max_exercises === 1 ? 'exercício' : 'exercícios';
      throw new BadRequestException(`Limite de ${subscription.max_exercises} ${resource} do plano ${subscription.name} atingido.`);
    }
    const exercise = await this.repository.create(exerciseData);
    return ExerciseFactory.create(exercise)
  }

  async update(id: string, exerciseData: ExerciseDto): Promise<Exercise> {
    const exercise = await this.repository.update(id, exerciseData);
    if (!exercise) throw new NotFoundException('Exercício não encontrado.');
    return ExerciseFactory.create(exercise)
  }

  async getAllByPersonal(personal_id: string, search: string = '', exercise_type: string = '', page: number = 1, limit: number = 10): Promise<{total: number, data: Exercise[]}> {
    const result = await this.repository.getAllByPersonal(personal_id, search, exercise_type, page, limit);
    result.data = result.data.map(exercise => ExerciseFactory.create(exercise))
    return result
  }

  async getDefaultExercises() {
    const exercises = await this.repository.getDefaultExercises();
    return exercises.map(ExerciseFactory.createAdminDefault);
  }

  async getActiveDefaultExercises() {
    const exercises = await this.repository.getDefaultExercises(true);
    return exercises.map(ExerciseFactory.createDefault);
  }

  async createDefault(data: DefaultExerciseInput) {
    const exercise = await this.repository.create({ ...data, active: data.active ?? true, personal_id: DEFAULT_EXERCISE_OWNER });
    return ExerciseFactory.createAdminDefault(exercise);
  }

  async updateDefault(id: string, data: DefaultExerciseInput) {
    const exercise = await this.repository.updateDefault(id, data);
    if (!exercise) throw new NotFoundException('Exercício padrão não encontrado.');
    return ExerciseFactory.createAdminDefault(exercise);
  }

  async updateDefaultStatus(id: string, active: boolean) {
    const exercise = await this.repository.updateDefaultStatus(id, active);
    if (!exercise) throw new NotFoundException('Exercício padrão não encontrado.');
    return ExerciseFactory.createAdminDefault(exercise);
  }

  async delete(id: string, personalId: string): Promise<void> {
    if (!await this.repository.delete(id, personalId)) throw new NotFoundException('Exercício não encontrado.');
  }

  async deleteDefault(id: string): Promise<void> {
    if (!await this.repository.deleteDefault(id)) throw new NotFoundException('Exercício padrão não encontrado.');
  }
}
