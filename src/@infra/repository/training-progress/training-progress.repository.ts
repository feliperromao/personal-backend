import { InjectModel } from "@nestjs/mongoose";
import mongoose, { Model } from "mongoose";
import { CompletedSeries, TrainingProgress } from "@src/@infra/models/training-progress/mongoose/training-progress.model";
import Training from "@src/trainings/training.entity";
import { FINISH_STATUS } from "@src/training-progress/enum/finish-status.enum";
import { USER_TYPE } from "@src/users/enum/user.type";

export default class TrainingProgressRepository {
  constructor(@InjectModel(TrainingProgress.name) private model: Model<TrainingProgress>) { }
  
  async getCurrentTraining(executor_id: string): Promise<TrainingProgress> {
    return await this.model.findOne(this.activeExecutions(executor_id)).exec();
  }

  async startTraining(
    training: Training,
    executor_id: string,
    executor_type: USER_TYPE,
    last_loads: Record<string, number> = {},
  ): Promise<TrainingProgress> {
    await this.model.init();
    const training_id = training.id
    const currentTraining = {
      _id: new mongoose.Types.ObjectId(),
      training_id: training_id,
      name: training.name,
      description: training.description ?? null,
      student_id: training.student_id,
      personal_id: training.personal_id,
      executor_id,
      active_executor_id: executor_id,
      executor_type,
      exercises: training.exercises,
      exercise_groups: training.exercise_groups,
      completed_series: [],
      last_loads,
      finish_feedback: null,
      finish_status: null,
      started_at: new Date()
    }
    return await this.model.create(currentTraining);
  }

  async findLastLoadsByExecutor(
    executor_id: string,
    executor_type: USER_TYPE,
    exercise_ids: string[],
  ): Promise<Record<string, number>> {
    if (!exercise_ids.length) return {};

    const executorFilters: Record<string, unknown>[] = [
      { executor_id, executor_type },
      { executor_id, executor_type: { $exists: false } },
    ];
    if (executor_type === USER_TYPE.STUDENT) {
      executorFilters.push({ executor_id: { $exists: false }, student_id: executor_id });
    }

    const histories = await this.model.find({
      $or: executorFilters,
      'completed_series.exercise_id': { $in: exercise_ids },
    }).select({ completed_series: 1, started_at: 1, finished_at: 1 }).exec();

    const latest = new Map<string, { load: number; completedAt: number }>();
    histories.forEach((history) => {
      (history.completed_series || []).forEach((item) => {
        if (!exercise_ids.includes(item.exercise_id) || !Number.isFinite(item.load)) return;
        const completedAt = item.completed_at?.getTime()
          ?? history.finished_at?.getTime()
          ?? history.started_at?.getTime()
          ?? 0;
        const current = latest.get(item.exercise_id);
        if (!current || completedAt >= current.completedAt) {
          latest.set(item.exercise_id, { load: item.load, completedAt });
        }
      });
    });

    return Object.fromEntries(Array.from(latest, ([exerciseId, value]) => [exerciseId, value.load]));
  }

  async finishTraining(id: string, executor_id: string, status: FINISH_STATUS, feedback: string = null): Promise<TrainingProgress> {
    const data = {
      finished_at: new Date(),
      finish_feedback: feedback,
      finish_status: status
    };
    return await this.model.findOneAndUpdate(
      { _id: new mongoose.Types.ObjectId(id), ...this.activeExecutions(executor_id) },
      { $set: data, $unset: { active_executor_id: 1 } },
      { returnDocument: 'after' },
    ).exec();
  }

  async findById(id: string): Promise<TrainingProgress> {
    return await this.model.findOne({_id: new mongoose.Types.ObjectId(id)}).exec();
  }

  async findActiveByIdForExecutor(id: string, executor_id: string): Promise<TrainingProgress> {
    if (!mongoose.Types.ObjectId.isValid(id)) return null;
    return await this.model.findOne({
      _id: new mongoose.Types.ObjectId(id),
      ...this.activeExecutions(executor_id),
    }).exec();
  }

  async findFinishedByExecutor(executor_id: string, executor_type: USER_TYPE, limit = 501): Promise<TrainingProgress[]> {
    const recent = await this.model.find({
      finished_at: { $ne: null },
      ...this.executorScope(executor_id, executor_type),
    }).select('name training_id started_at finished_at finish_status finish_feedback exercises completed_series')
      .slice('exercises', 64)
      .slice('completed_series', 6400)
      .sort({ finished_at: -1, started_at: -1, _id: -1 }).limit(limit).maxTimeMS(5_000).exec();
    return recent.reverse();
  }

  async deleteFinishedByExecutor(id: string, executor_id: string, executor_type: USER_TYPE): Promise<boolean> {
    if (!mongoose.Types.ObjectId.isValid(id)) return false;
    const result = await this.model.deleteOne({
      _id: new mongoose.Types.ObjectId(id),
      finished_at: { $ne: null },
      ...this.executorScope(executor_id, executor_type),
    }).exec();
    return result.deletedCount === 1;
  }

  async findFinishedAtByExecutorBetween(
    executor_id: string,
    executor_type: USER_TYPE,
    start: Date,
    end: Date,
  ): Promise<Date[]> {
    const executions = await this.model.find({
      finished_at: { $gte: start, $lt: end },
      'completed_series.0': { $exists: true },
      ...this.executorScope(executor_id, executor_type),
    }).select({ finished_at: 1 }).sort({ finished_at: 1 }).maxTimeMS(3_000).exec();

    return executions.map((execution) => execution.finished_at);
  }

  async recordCompletedSeries(id: string, executor_id: string, completedSeries: CompletedSeries): Promise<TrainingProgress> {
    return this.recordCompletedSeriesBatch(id, executor_id, [completedSeries]);
  }

  async recordCompletedSeriesBatch(id: string, executor_id: string, items: CompletedSeries[]): Promise<TrainingProgress> {
    if (!mongoose.Types.ObjectId.isValid(id) || !items.length) return null;
    // Merge into the current document so concurrent series and finishing cannot overwrite each other.
    const replacements = items.map(item => ({
      case: { $and: [
        { $eq: ['$$saved.exercise_id', { $literal: item.exercise_id }] },
        { $eq: ['$$saved.series', item.series] },
      ] },
      then: { $literal: item },
    }));
    const updatedHistory = { $map: {
      input: '$$history', as: 'saved',
      in: { $switch: { branches: replacements, default: '$$saved' } },
    } };
    const savedKeys = { $map: {
      input: '$$history', as: 'saved', in: ['$$saved.exercise_id', '$$saved.series'],
    } };
    const newRecords = { $filter: {
      input: { $literal: items }, as: 'incoming',
      cond: { $not: [{ $in: [['$$incoming.exercise_id', '$$incoming.series'], savedKeys] }] },
    } };
    return this.model.findOneAndUpdate({
      _id: new mongoose.Types.ObjectId(id), ...this.activeExecutions(executor_id),
    }, [{ $set: { completed_series: {
      $let: {
        vars: { history: { $ifNull: ['$completed_series', []] } },
        in: { $concatArrays: [updatedHistory, newRecords] },
      },
    } } }], { returnDocument: 'after', updatePipeline: true }).exec();
  }

  async cancelTraining(id: string, executor_id: string): Promise<boolean> {
    const progress = await this.findActiveByIdForExecutor(id, executor_id);
    if (!progress) return false;

    const result = await this.model.deleteMany({
      training_id: progress.training_id,
      ...this.activeExecutions(executor_id),
      // Legacy executions created before the unique index may have duplicate active records.
      $and: [{ $or: [
        { _id: progress._id },
        { active_executor_id: { $exists: false } },
      ] }],
    }).exec();
    return result.deletedCount > 0;
  }

  private activeExecutions(executor_id: string) {
    return {
      $or: [
        { executor_id },
        { executor_id: { $exists: false }, student_id: executor_id },
      ],
      finished_at: { $exists: false },
    };
  }

  private executorScope(executor_id: string, executor_type: USER_TYPE) {
    const executorFilters: Record<string, unknown>[] = [
      { executor_id, executor_type },
      { executor_id, executor_type: { $exists: false } },
    ];
    if (executor_type === USER_TYPE.STUDENT) {
      executorFilters.push({ executor_id: { $exists: false }, student_id: executor_id });
    }
    return { $or: executorFilters };
  }
}
