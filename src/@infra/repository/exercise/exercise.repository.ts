import { Injectable } from "@nestjs/common";
import { InjectModel } from "@nestjs/mongoose";
import mongoose, { Model } from 'mongoose';
import { ObjectId } from 'mongodb';
import { DEFAULT_EXERCISE_OWNER, Exercise } from "@src/@infra/models/exercise/mongoose/exercise.model";
import { ExerciseDto } from "@src/exercises/dtos/exercise.dto";
import { DefaultExerciseInput } from '@src/exercises/inputs/default-exercise.input';

const defaultExerciseFilter = { personal_id: { $in: [DEFAULT_EXERCISE_OWNER, ''] } };

@Injectable()
export class ExerciseRepository {
  constructor(@InjectModel(Exercise.name) private model: Model<Exercise>) { }

  async create(exerciseData: ExerciseDto | (DefaultExerciseInput & { personal_id: typeof DEFAULT_EXERCISE_OWNER; video?: string })): Promise<Exercise> {
    const exerciseCreated = new this.model({
      _id: new ObjectId(),
      ...exerciseData,
    });
    return await exerciseCreated.save();
  }

  async update(id: string, data: ExerciseDto): Promise<Exercise> {
    if (!mongoose.isObjectIdOrHexString(id)) return null;
    return this.model.findOneAndUpdate({ _id: new mongoose.Types.ObjectId(id), personal_id: data.personal_id }, data, { new: true }).exec();
  }

  async updateDefault(id: string, { name, type, instructions, active }: DefaultExerciseInput, video?: string | null): Promise<Exercise> {
    if (!mongoose.isObjectIdOrHexString(id)) return null;
    return this.model.findOneAndUpdate({ _id: new mongoose.Types.ObjectId(id), ...defaultExerciseFilter }, {
      $set: {
        name, type, personal_id: DEFAULT_EXERCISE_OWNER,
        ...(instructions ? { instructions } : {}),
        ...(video ? { video } : {}),
        ...(active !== undefined ? { active } : {}),
      },
      $unset: {
        rest: 1, series: 1,
        ...(!instructions ? { instructions: 1 } : {}),
        ...(video === null ? { video: 1 } : {}),
      },
    }, { new: true }).exec();
  }

  async hasVideo(video: string): Promise<boolean> {
    return Boolean(await this.model.exists({ video }));
  }

  async updateDefaultStatus(id: string, active: boolean): Promise<Exercise> {
    if (!mongoose.isObjectIdOrHexString(id)) return null;
    return this.model.findOneAndUpdate(
      { _id: new mongoose.Types.ObjectId(id), ...defaultExerciseFilter },
      { $set: { active } },
      { new: true },
    ).exec();
  }

  async getAllByPersonal(personal_id: string, search: string, exercise_type: string = '', page: number, limit: number) {
    const skip = (page - 1) * limit;
    let data;
    let total: number;

    let query = {
      personal_id: personal_id
    }

    if (search) {
      query['name'] = { $regex: search, $options: 'i' }
    }

    if (exercise_type) {
      query['type'] = exercise_type
    }

    data = await this.model.find(query).skip(skip).limit(limit).exec();
    total = await this.model.find(query).countDocuments();

    return { total, data }
  }

  async getDefaultExercises(onlyActive = false): Promise<Exercise[]> {
    const filter = onlyActive ? { ...defaultExerciseFilter, active: { $ne: false } } : defaultExerciseFilter;
    return this.model.find(filter).sort({ name: 1, _id: 1 }).collation({ locale: 'pt', strength: 2 }).exec();
  }

  async countByPersonal(personal_id: string): Promise<number> {
    return await this.model.countDocuments({ personal_id }).exec();
  }

  async delete(id: string, personalId: string): Promise<boolean> {
    if (!mongoose.isObjectIdOrHexString(id)) return false;
    const result = await this.model.deleteOne({ _id: new mongoose.Types.ObjectId(id), personal_id: personalId }).exec();
    return result.deletedCount === 1;
  }

  async deleteDefault(id: string): Promise<boolean> {
    if (!mongoose.isObjectIdOrHexString(id)) return false;
    const result = await this.model.deleteOne({ _id: new mongoose.Types.ObjectId(id), ...defaultExerciseFilter }).exec();
    return result.deletedCount === 1;
  }
}
