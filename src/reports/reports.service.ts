import { Injectable, NotFoundException } from '@nestjs/common';
import { TrainingProgress } from '@src/@infra/models/training-progress/mongoose/training-progress.model';
import TrainingProgressRepository from '@src/@infra/repository/training-progress/training-progress.repository';
import { USER_TYPE } from '@src/users/enum/user.type';
import { UsersService } from '@src/users/users.service';

const maxReportExecutions = 500;

export interface EvolutionExercise {
  id: string;
  name: string;
  executions: number;
  personal_best: number;
}

export interface EvolutionPoint {
  progress_id: string;
  training_id: string;
  training_name: string;
  executed_at: Date;
  max_load: number;
  average_load: number;
  completed_series: number;
  planned_series: number;
  loads: number[];
}

@Injectable()
export class ReportsService {
  constructor(
    private readonly repository: TrainingProgressRepository,
    private readonly usersService: UsersService,
  ) {}

  async getEvolution(
    requesterId: string,
    requesterType: USER_TYPE,
    requestedStudentId?: string,
    requestedExerciseId?: string,
    requestedTrainingId?: string,
  ) {
    const subject = await this.resolveSubject(requesterId, requesterType, requestedStudentId);
    const recentExecutions = await this.repository.findFinishedByExecutor(subject.id, subject.type as USER_TYPE, maxReportExecutions + 1);
    const historyTruncated = recentExecutions.length > maxReportExecutions;
    const executions = recentExecutions.slice(-maxReportExecutions);
    const trainingMap = new Map(executions.map((execution) => [execution.training_id, execution.name]));
    const trainings = Array.from(trainingMap, ([id, name]) => ({ id, name }))
      .sort((left, right) => left.name.localeCompare(right.name, 'pt-BR'));
    const matchingExecutions = trainingMap.has(requestedTrainingId)
      ? executions.filter((execution) => execution.training_id === requestedTrainingId)
      : executions;
    const history = matchingExecutions.map((execution) => this.toHistoryItem(execution));
    const exerciseMap = new Map<string, EvolutionExercise>();

    history.forEach((execution) => {
      execution.exercises.forEach((exercise) => {
        const current = exerciseMap.get(exercise.id);
        exerciseMap.set(exercise.id, {
          id: exercise.id,
          name: exercise.name,
          executions: (current?.executions || 0) + 1,
          personal_best: Math.max(current?.personal_best || 0, ...exercise.loads),
        });
      });
    });

    const exercises = Array.from(exerciseMap.values())
      .sort((left, right) => left.name.localeCompare(right.name, 'pt-BR'));
    const exerciseFilter = exerciseMap.has(requestedExerciseId) ? requestedExerciseId : null;
    const selectedExerciseId = exerciseFilter ?? exercises[0]?.id;
    const points: EvolutionPoint[] = selectedExerciseId
      ? history.flatMap((execution) => this.toPoint(execution, selectedExerciseId))
      : [];
    const firstLoad = points[0]?.max_load ?? null;
    const currentLoad = points.at(-1)?.max_load ?? null;
    const absoluteChange = firstLoad !== null && currentLoad !== null
      ? this.round(currentLoad - firstLoad)
      : null;
    const percentageChange = firstLoad && currentLoad !== null
      ? this.round(((currentLoad - firstLoad) / firstLoad) * 100)
      : null;

    return {
      subject: { id: subject.id, name: subject.name, type: subject.type },
      trainings,
      exercises,
      history_truncated: historyTruncated,
      history: (exerciseFilter
        ? history.filter((execution) => execution.exercises.some((exercise) => exercise.id === exerciseFilter))
        : history
      ).reverse(),
      selected_exercise_id: selectedExerciseId ?? null,
      summary: {
        initial_load: firstLoad,
        current_load: currentLoad,
        absolute_change: absoluteChange,
        percentage_change: percentageChange,
        personal_best: points.length ? Math.max(...points.map((point) => point.max_load)) : null,
        total_executions: points.length,
        total_series: points.reduce((total, point) => total + point.completed_series, 0),
      },
      points,
    };
  }

  async removeExecution(personalId: string, executionId: string, requestedStudentId?: string) {
    const subject = await this.resolveSubject(personalId, USER_TYPE.PERSONAL, requestedStudentId);
    const removed = await this.repository.deleteFinishedByExecutor(executionId, subject.id, subject.type as USER_TYPE);
    if (!removed) throw new NotFoundException('Execução de treino não encontrada');
  }

  private async resolveSubject(requesterId: string, requesterType: USER_TYPE, requestedStudentId?: string) {
    if (requesterType === USER_TYPE.STUDENT) {
      const subject = await this.findUser(requesterId);
      if (subject.type !== USER_TYPE.STUDENT) throw new NotFoundException('Usuário não encontrado');
      return subject;
    }

    if (!requestedStudentId) {
      const subject = await this.findUser(requesterId);
      if (subject.type !== USER_TYPE.PERSONAL) throw new NotFoundException('Usuário não encontrado');
      return subject;
    }

    const student = await this.findUser(requestedStudentId);
    if (student.type !== USER_TYPE.STUDENT || student.personal_id !== requesterId) {
      throw new NotFoundException('Aluno não encontrado');
    }
    return student;
  }

  private async findUser(id: string) {
    try {
      const user = await this.usersService.findById(id);
      if (!user) throw new Error('not-found');
      return user;
    } catch {
      throw new NotFoundException('Usuário não encontrado');
    }
  }

  private toHistoryItem(execution: TrainingProgress) {
    const completed = execution.completed_series ?? [];
    const loadsByExercise = new Map<string, number[]>();
    for (const series of [...completed].sort((left, right) => left.series - right.series)) {
      if (!Number.isFinite(series.load)) continue;
      const loads = loadsByExercise.get(series.exercise_id) ?? [];
      loads.push(series.load);
      loadsByExercise.set(series.exercise_id, loads);
    }

    return {
      progress_id: execution._id.toString(),
      training_id: execution.training_id,
      training_name: execution.name,
      started_at: execution.started_at ?? null,
      executed_at: execution.finished_at,
      finish_status: execution.finish_status ?? null,
      finish_feedback: execution.finish_feedback ?? null,
      completed_series: completed.length,
      exercises: (execution.exercises ?? []).flatMap((exercise) => {
        const loads = loadsByExercise.get(exercise.id);
        return loads ? [{ id: exercise.id, name: exercise.name, planned_series: exercise.series, loads }] : [];
      }),
    };
  }

  private toPoint(execution: ReturnType<ReportsService['toHistoryItem']>, exerciseId: string): EvolutionPoint[] {
    const exercise = execution.exercises.find((item) => item.id === exerciseId);
    if (!exercise) return [];

    const { loads } = exercise;
    return [{
      progress_id: execution.progress_id,
      training_id: execution.training_id,
      training_name: execution.training_name,
      executed_at: execution.executed_at,
      max_load: Math.max(...loads),
      average_load: this.round(loads.reduce((total, load) => total + load, 0) / loads.length),
      completed_series: loads.length,
      planned_series: exercise.planned_series,
      loads,
    }];
  }

  private round(value: number) {
    return Math.round(value * 10) / 10;
  }
}
