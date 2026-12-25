import { Injectable } from "@nestjs/common";
import { InjectModel } from "@nestjs/mongoose";
import mongoose, { QueryFilter, Model } from 'mongoose';
import { listQueryTimeoutMs, literalSearch } from '@src/@shared/pagination/search-limits';
import { ExerciseCategory } from '@src/exercises/enum/exercise.type';
import { DEFAULT_EXERCISE_OWNER, Exercise } from "@src/@infra/models/exercise/mongoose/exercise.model";
import { ExerciseDto } from "@src/exercises/dtos/exercise.dto";
import { DefaultExerciseInput } from '@src/exercises/inputs/default-exercise.input';

const visibleExercise = { deleted: { $ne: true } };
const defaultExerciseOwners = [DEFAULT_EXERCISE_OWNER, ''];
const defaultExerciseFilter = { ...visibleExercise, personal_id: { $in: defaultExerciseOwners } };

@Injectable()
export class ExerciseRepository {
  constructor(@InjectModel(Exercise.name) private model: Model<Exercise>) { }

  async create(exerciseData: ExerciseDto | (DefaultExerciseInput & { personal_id: typeof DEFAULT_EXERCISE_OWNER; video?: string })): Promise<Exercise> {
    const exerciseCreated = new this.model({
      _id: new mongoose.Types.ObjectId(),
      ...exerciseData,
    });
    return await exerciseCreated.save();
  }

  async update(id: string, { video, ...data }: ExerciseDto, nextVideo?: string | null): Promise<Exercise> {
    return this.updateExercise(id, { ...visibleExercise, personal_id: data.personal_id }, data, nextVideo === undefined ? video : nextVideo);
  }

  async updateDefault(id: string, { name, type, active }: DefaultExerciseInput, video?: string | null): Promise<Exercise> {
    return this.updateExercise(id, defaultExerciseFilter, {
      name, type, personal_id: DEFAULT_EXERCISE_OWNER, active,
    }, video, ['rest', 'series', 'instructions']);
  }

  private async updateExercise(
    id: string, filter: QueryFilter<Exercise>, data: Partial<Exercise>, video?: string | null, unset: string[] = [],
  ): Promise<Exercise> {
    if (!mongoose.isObjectIdOrHexString(id)) return null;
    const fields = Object.fromEntries(Object.entries(data).filter(([, value]) => value !== undefined));
    const query = { _id: new mongoose.Types.ObjectId(id), ...filter };
    const options = { returnDocument: 'after' } as const;
    if (video === undefined) {
      return this.model.findOneAndUpdate(query, {
        $set: fields,
        $unset: Object.fromEntries(unset.map(field => [field, 1])),
      }, options).exec();
    }

    // Record the exact superseded URL in the same write that changes the exercise.
    return this.model.findOneAndUpdate(query, [{
      $set: {
        ...Object.fromEntries(Object.entries(fields).map(([field, value]) => [field, { $literal: value }])),
        ...Object.fromEntries(unset.map(field => [field, '$$REMOVE'])),
        video: video === null ? '$$REMOVE' : { $literal: video },
        pending_video_deletions: {
          $cond: [
            { $and: [{ $ne: [{ $ifNull: ['$video', null] }, null] }, { $ne: ['$video', { $literal: video }] }] },
            { $setUnion: [{ $ifNull: ['$pending_video_deletions', []] }, ['$video']] },
            '$pending_video_deletions',
          ],
        },
      },
    }], { ...options, updatePipeline: true }).exec();
  }

  async hasVideo(video: string): Promise<boolean> {
    return Boolean(await this.model.exists({ ...visibleExercise, video }));
  }

  findVideoSources(ids: string[], owners: string[]) {
    return this.model.find({
      ...visibleExercise,
      _id: { $in: ids.map(id => new mongoose.Types.ObjectId(id)) },
      personal_id: { $in: [...owners, ...defaultExerciseOwners] },
    }).select('personal_id video').lean().exec();
  }

  findExercisesPendingVideoDeletion() {
    return this.model.find({ $or: [{ 'pending_video_deletions.0': { $exists: true } }, { deleted: true }] })
      .select('pending_video_deletions deleted').cursor();
  }

  async acknowledgeVideoDeletion(id: mongoose.Types.ObjectId, video: string) {
    await this.model.updateOne({ _id: id }, { $pull: { pending_video_deletions: video } }).exec();
  }

  async finalizeDeletion(id: mongoose.Types.ObjectId) {
    await this.model.deleteOne({ _id: id, deleted: true, 'pending_video_deletions.0': { $exists: false } }).exec();
  }

  async updateDefaultStatus(id: string, active: boolean): Promise<Exercise> {
    if (!mongoose.isObjectIdOrHexString(id)) return null;
    return this.model.findOneAndUpdate(
      { _id: new mongoose.Types.ObjectId(id), ...defaultExerciseFilter },
      { $set: { active } },
      { returnDocument: 'after' },
    ).exec();
  }

  async getAllByPersonal(personal_id: string, search: string, exercise_type: ExerciseCategory | '', page: number, limit: number) {
    const skip = (page - 1) * limit;
    const query = {
      ...visibleExercise,
      personal_id,
      ...(search && { name: literalSearch(search) }),
      ...(exercise_type && { type: exercise_type }),
    };
    const data = await this.model.find(query).skip(skip).limit(limit).maxTimeMS(listQueryTimeoutMs).exec();
    const total = await this.model.countDocuments(query).maxTimeMS(listQueryTimeoutMs).exec();

    return { total, data }
  }

  async getDefaultExercises(onlyActive = false): Promise<Exercise[]> {
    const filter = onlyActive ? { ...defaultExerciseFilter, active: { $ne: false } } : defaultExerciseFilter;
    return this.model.find(filter).sort({ name: 1, _id: 1 }).collation({ locale: 'pt', strength: 2 }).exec();
  }

  async countByPersonal(personal_id: string): Promise<number> {
    return await this.model.countDocuments({ ...visibleExercise, personal_id }).exec();
  }

  async delete(id: string, personalId: string): Promise<Exercise> {
    return this.updateExercise(id, { ...visibleExercise, personal_id: personalId }, { deleted: true }, null);
  }

  async deleteDefault(id: string): Promise<Exercise> {
    return this.updateExercise(id, defaultExerciseFilter, { deleted: true }, null);
  }
}
