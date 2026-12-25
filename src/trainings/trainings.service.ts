import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import Training from './training.entity';
import CreateTrainingInput from './dtos/create-training.dto';
import { CopyTrainingDto } from './dtos/copy-training.dto';
import TrainingsRepository from '@src/@infra/repository/trainings/training.repository';
import TrainingFactory from './training.factory';
import UpdateTrainingInput from './dtos/update-training.dto';
import { USER_TYPE } from '@src/users/enum/user.type';
import { UsersService } from '@src/users/users.service';
import { ExerciseVideoResolver } from '@src/exercises/exercise-video-resolver.service';
import { maxTrainingExercises, maxTrainingGroups } from './dtos/create-trainig.dto';

@Injectable()
export class TrainingsService {
  constructor(
    protected readonly repository: TrainingsRepository,
    private readonly usersService: UsersService,
    private readonly videos: ExerciseVideoResolver,
  ) {  }

  async searchTraining(personal_id: string, search: string, student_id: string, page: number, limit: number): Promise<{total: number, data: Training[]}> {
    const { total, data } = await this.repository.searchTraining(personal_id, search, student_id, page, limit);
    return { total, data: await this.videos.resolveAll(data.map(item => TrainingFactory.create(item))) };
  }

  async getAllByPersonal(personal_id: string): Promise<Training[]> {
    const items = await this.repository.getAllByPersonal(personal_id);
    return this.videos.resolveAll(items.map(item => TrainingFactory.create(item)));
  }

  async getAllByStudent(studentId: string): Promise<Training[]> {
    const personalId = await this.studentPersonalId(studentId);
    if (!personalId) return [];
    const items = await this.repository.getAllByStudent(studentId, personalId);
    return this.videos.resolveAll(items.map(item => TrainingFactory.create(item)));
  }

  async getAllByStudentForPersonal(studentId: string, personalId: string): Promise<Training[]> {
    if (await this.studentPersonalId(studentId) !== personalId) return [];
    const items = await this.repository.getAllByStudentForPersonal(studentId, personalId);
    return this.videos.resolveAll(items.map(item => TrainingFactory.create(item)));
  }

  async getById(trainingId: string): Promise<Training> {
    const document = await this.repository.findById(trainingId);
    if (!document) {
      throw new NotFoundException(`Training not found (id: ${trainingId})`);
    }
    return this.videos.resolve(TrainingFactory.create(document));
  }

  async getByIdForExecutor(trainingId: string, executorId: string, executorType: USER_TYPE): Promise<Training> {
    return this.videos.resolve(await this.getTrainingForExecution(trainingId, executorId, executorType));
  }

  async getTrainingForExecution(trainingId: string, executorId: string, executorType: USER_TYPE): Promise<Training> {
    const document = await this.repository.findById(trainingId);
    if (!document) throw new NotFoundException(`Training not found (id: ${trainingId})`);
    const ownTraining = executorType === USER_TYPE.PERSONAL && document.personal_id === executorId;
    const assignedTraining = executorType === USER_TYPE.STUDENT
      && document.student_id === executorId
      && document.show_to_student
      && await this.studentPersonalId(executorId) === document.personal_id;
    if (!ownTraining && !assignedTraining) {
      throw new ForbiddenException('Training is not available for this user');
    }
    return TrainingFactory.create(document);
  }

  async create(data: CreateTrainingInput): Promise<Training> {
    const subscription = await this.usersService.getSubscriptionLimits(data.personal_id);
    if (!subscription.unlimited_training && await this.repository.countByPersonal(data.personal_id) >= subscription.max_training) {
      const resource = subscription.max_training === 1 ? 'treino' : 'treinos';
      throw new BadRequestException(`Limite de ${subscription.max_training} ${resource} do plano ${subscription.name} atingido.`);
    }
    const training = this.normalizeStudent(data);
    await this.validateAssignment(training.student_id, training.personal_id);
    const created = await this.repository.create(training);
    return this.videos.resolve(TrainingFactory.create(created));
  }

  async copy(id: string, personalId: string, options: CopyTrainingDto = {}): Promise<Training> {
    const document = await this.repository.findById(id);
    if (!document) {
      throw new NotFoundException('Treino original não encontrado.');
    }
    if (document.personal_id !== personalId) {
      throw new ForbiddenException('Este treino pertence a outro personal.');
    }
    const original = TrainingFactory.create(document);
    const studentId = options.student_id?.trim();
    if (studentId && studentId === original.student_id) {
      throw new BadRequestException('Selecione outro aluno ou deixe a cópia sem aluno.');
    }

    return this.create({
      name: `${original.name} (cópia)`,
      description: original.description,
      personal_id: personalId,
      student_id: studentId,
      show_to_student: options.show_to_student === true,
      exercises: original.exercises,
      exercise_groups: original.exercise_groups,
    });
  }

  async update(data: UpdateTrainingInput): Promise<Training>{
    const existing = await this.repository.findById(data.id);
    if (!existing) {
      throw new NotFoundException(`Training not found (id: ${data.id})`);
    }
    if (existing.personal_id !== data.personal_id) {
      throw new ForbiddenException('Training does not belong to this personal');
    }
    const training = this.normalizeStudent(data);
    await this.validateAssignment(training.student_id, training.personal_id);
    const updated = await this.repository.update(training);
    if (!updated) throw new NotFoundException(`Training not found (id: ${data.id})`);
    return this.videos.resolve(TrainingFactory.create(updated));
  }

  async delete(id: string, personalId?: string): Promise<boolean>{
    if (personalId) {
      const existing = await this.repository.findById(id);
      if (!existing) throw new NotFoundException(`Training not found (id: ${id})`);
      if (existing.personal_id !== personalId) {
        throw new ForbiddenException('Training does not belong to this personal');
      }
    }
    await this.repository.delete(id);
    return true;
  }

  private async studentPersonalId(studentId: string): Promise<string | undefined> {
    const student = await this.usersService.findById(studentId);
    return student?.type === USER_TYPE.STUDENT ? student.personal_id ?? undefined : undefined;
  }

  private async validateAssignment(studentId: string | undefined, personalId: string): Promise<void> {
    if (studentId && await this.studentPersonalId(studentId) !== personalId) {
      throw new BadRequestException('Selecione um aluno da sua lista.');
    }
  }

  private normalizeStudent<T extends CreateTrainingInput | UpdateTrainingInput>(data: T): T {
    if ((data.exercises?.length ?? 0) > maxTrainingExercises || (data.exercise_groups?.length ?? 0) > maxTrainingGroups) {
      throw new BadRequestException('O treino excede o limite de exercícios ou combinações.');
    }
    const exercises = data.exercises?.map(exercise => ({ ...exercise }));
    this.videos.hideManagedVideos({ personal_id: data.personal_id, exercises });
    const studentId = data.student_id?.trim() || undefined;
    const exerciseIds = new Set((data.exercises || []).map(exercise => exercise.id));
    const groupedExerciseIds = new Set<string>();
    const groupIds = new Set<string>();
    const exerciseGroups = (data.exercise_groups || []).map(group => {
      const id = group.id?.trim();
      const memberIds = [...new Set(group.exercise_ids || [])];
      const isValid = id
        && !groupIds.has(id)
        && memberIds.length >= 2
        && memberIds.every(exerciseId => exerciseIds.has(exerciseId) && !groupedExerciseIds.has(exerciseId))
        && Number.isInteger(group.series)
        && group.series >= 1
        && Number.isInteger(group.rest)
        && group.rest >= 0;
      if (!isValid) throw new BadRequestException('Exercise groups must contain unique exercises, series and rest');
      groupIds.add(id);
      memberIds.forEach(exerciseId => groupedExerciseIds.add(exerciseId));
      return { id, exercise_ids: memberIds, series: group.series, rest: group.rest };
    });
    return {
      ...data,
      student_id: studentId,
      show_to_student: Boolean(studentId && data.show_to_student),
      exercises,
      exercise_groups: exerciseGroups,
    } as T;
  }
}
