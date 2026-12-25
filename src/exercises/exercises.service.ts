import { BadRequestException, Injectable, Logger, NotFoundException, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { ExerciseDto } from '@src/exercises/dtos/exercise.dto';
import { ExerciseRepository } from '@src/@infra/repository/exercise/exercise.repository';
import { DEFAULT_EXERCISE_OWNER, Exercise as ExerciseModel } from '@src/@infra/models/exercise/mongoose/exercise.model';
import { Exercise } from './exercise.entity';
import ExerciseFactory from '@src/exercises/exercise.factory';
import { UsersService } from '@src/users/users.service';
import { DefaultExerciseInput, UpdateDefaultExerciseInput } from './inputs/default-exercise.input';
import { ExerciseVideoStorage } from './exercise-video-storage.service';
import { ExerciseCategory } from './enum/exercise.type';

@Injectable()
export class ExercisesService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(ExercisesService.name);
  private cleanupTimer?: NodeJS.Timeout;
  private cleanupRun?: Promise<void>;

  constructor(
    private readonly repository: ExerciseRepository,
    private readonly usersService: UsersService,
    private readonly videoStorage: ExerciseVideoStorage,
  ) { }

  onApplicationBootstrap() {
    this.cleanupTimer = setInterval(() => {
      if (this.cleanupRun) return;
      this.cleanupRun = this.retryVideoDeletions().finally(() => { this.cleanupRun = undefined; });
    }, 60_000).unref();
  }

  async onModuleDestroy() {
    clearInterval(this.cleanupTimer);
    await this.cleanupRun;
  }

  async create(exerciseData: ExerciseDto, file?: Express.Multer.File): Promise<Exercise> {
    const subscription = await this.usersService.getSubscriptionLimits(exerciseData.personal_id);
    if (!subscription.unlimited_exercises && await this.repository.countByPersonal(exerciseData.personal_id) >= subscription.max_exercises) {
      const resource = subscription.max_exercises === 1 ? 'exercício' : 'exercícios';
      throw new BadRequestException(`Limite de ${subscription.max_exercises} ${resource} do plano ${subscription.name} atingido.`);
    }
    const exercise = await this.saveWithVideo(file, (video) => this.repository.create({
      ...exerciseData, ...(video ? { video } : {}),
    }));
    return this.videoStorage.forViewer(ExerciseFactory.create(exercise));
  }

  async update(id: string, { remove_video, ...data }: ExerciseDto & { remove_video?: boolean }, file?: Express.Multer.File): Promise<Exercise> {
    const exercise = await this.updateWithVideo(file, remove_video, (video) => this.repository.update(id, data, video), 'Exercício não encontrado.');
    return this.videoStorage.forViewer(ExerciseFactory.create(exercise));
  }

  async getAllByPersonal(personal_id: string, search = '', exercise_type: ExerciseCategory | '' = '', page = 1, limit = 10): Promise<{ total: number; data: Exercise[] }> {
    const { total, data } = await this.repository.getAllByPersonal(personal_id, search, exercise_type, page, limit);
    return { total, data: data.map(exercise => this.videoStorage.forViewer(ExerciseFactory.create(exercise))) };
  }

  async getDefaultExercises() {
    const exercises = await this.repository.getDefaultExercises();
    return exercises.map(exercise => this.videoStorage.forViewer(ExerciseFactory.createAdminDefault(exercise)));
  }

  async getActiveDefaultExercises() {
    const exercises = await this.repository.getDefaultExercises(true);
    return exercises.map(exercise => this.videoStorage.forViewer(ExerciseFactory.createDefault(exercise)));
  }

  async createDefault({ name, type, active }: DefaultExerciseInput, file?: Express.Multer.File) {
    const exercise = await this.saveWithVideo(file, (video) => this.repository.create({
      name, type, video, active: active ?? true, personal_id: DEFAULT_EXERCISE_OWNER,
    }));
    return this.videoStorage.forViewer(ExerciseFactory.createAdminDefault(exercise));
  }

  async updateDefault(id: string, { remove_video, ...data }: UpdateDefaultExerciseInput, file?: Express.Multer.File) {
    const exercise = await this.updateWithVideo(file, remove_video, (video) => this.repository.updateDefault(id, data, video), 'Exercício padrão não encontrado.');
    return this.videoStorage.forViewer(ExerciseFactory.createAdminDefault(exercise));
  }

  private async updateWithVideo(
    file: Express.Multer.File | undefined,
    remove_video: boolean | undefined,
    save: (video?: string | null) => Promise<ExerciseModel>,
    notFoundMessage: string,
  ) {
    if (remove_video && file) throw new BadRequestException('Selecione um novo vídeo ou remova o atual.');

    const exercise = await this.saveWithVideo(file, async (video) => {
      const updated = await save(remove_video ? null : video);
      if (!updated) throw new NotFoundException(notFoundMessage);
      return updated;
    });
    if (file || remove_video) await this.cleanupExerciseVideos(exercise);
    return exercise;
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
    return this.videoStorage.forViewer(ExerciseFactory.createAdminDefault(exercise));
  }

  async delete(id: string, personalId: string): Promise<void> {
    const exercise = await this.repository.delete(id, personalId);
    if (!exercise) throw new NotFoundException('Exercício não encontrado.');
    await this.cleanupExerciseVideos(exercise);
  }

  async deleteDefault(id: string): Promise<void> {
    const exercise = await this.repository.deleteDefault(id);
    if (!exercise) throw new NotFoundException('Exercício padrão não encontrado.');
    await this.cleanupExerciseVideos(exercise);
  }

  private async cleanupExerciseVideos(exercise: ExerciseModel) {
    try {
      for (const video of exercise.pending_video_deletions ?? []) {
        const key = this.videoStorage.keyFromUrl(video);
        if (!key && this.videoStorage.isManagedVideo(video)) throw new Error('Origem do vídeo privado indisponível.');
        if (key && !await this.repository.hasVideo(video)) await this.videoStorage.delete(key);
        await this.repository.acknowledgeVideoDeletion(exercise._id, video);
      }
      if (exercise.deleted) await this.repository.finalizeDeletion(exercise._id);
    } catch {
      this.logger.error(`A limpeza de vídeos do exercício ${exercise._id} continua pendente.`);
    }
  }

  private async retryVideoDeletions() {
    try {
      for await (const exercise of this.repository.findExercisesPendingVideoDeletion()) {
        await this.cleanupExerciseVideos(exercise);
      }
    } catch {
      this.logger.error('Não foi possível buscar vídeos de exercícios pendentes de exclusão.');
    }
  }
}
