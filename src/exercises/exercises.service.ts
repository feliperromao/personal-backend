import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ExerciseDto } from '@src/exercises/dtos/exercise.dto';
import { ExerciseRepository } from '@src/@infra/repository/exercise/exercise.repository';
import { DEFAULT_EXERCISE_OWNER } from '@src/@infra/models/exercise/mongoose/exercise.model';
import { Exercise } from './exercise.entity';
import ExerciseFactory from '@src/exercises/exercise.factory';
import { UsersService } from '@src/users/users.service';
import { DefaultExerciseInput, UpdateDefaultExerciseInput } from './inputs/default-exercise.input';
import { ExerciseVideoStorage } from './exercise-video-storage.service';

@Injectable()
export class ExercisesService {
  private readonly logger = new Logger(ExercisesService.name);

  constructor(
    private readonly repository: ExerciseRepository,
    private readonly usersService: UsersService,
    private readonly videoStorage: ExerciseVideoStorage,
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

  async createDefault({ name, type, active }: DefaultExerciseInput, file?: Express.Multer.File) {
    const exercise = await this.saveWithVideo(file, (video) => this.repository.create({
      name, type, video, active: active ?? true, personal_id: DEFAULT_EXERCISE_OWNER,
    }));
    return ExerciseFactory.createAdminDefault(exercise);
  }

  async updateDefault(id: string, { remove_video, ...data }: UpdateDefaultExerciseInput, file?: Express.Multer.File) {
    if (remove_video && file) throw new BadRequestException('Selecione um novo vídeo ou remova o atual.');

    const exercise = await this.saveWithVideo(file, async (video) => {
      const updated = await this.repository.updateDefault(id, data, remove_video ? null : video);
      if (!updated) throw new NotFoundException('Exercício padrão não encontrado.');
      return updated;
    });
    return ExerciseFactory.createAdminDefault(exercise);
  }

  private async saveWithVideo<T>(file: Express.Multer.File | undefined, save: (video?: string) => Promise<T>): Promise<T> {
    if (!file) return save();

    const { key, url } = await this.videoStorage.upload(file);
    try {
      return await save(url);
    } catch (error) {
      try {
        if (!await this.repository.hasVideo(url)) await this.videoStorage.delete(key);
      } catch {
        this.logger.error('Não foi possível verificar ou apagar um vídeo após uma falha ao salvar o exercício.');
      }
      throw error;
    }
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
