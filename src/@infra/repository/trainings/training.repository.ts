import { InjectModel } from "@nestjs/mongoose";
import { ObjectId } from "mongodb";
import mongoose, { Model } from "mongoose";
import {Training} from "@src/@infra/models/training/mongoose/training.model";
import CreateTrainingInput from "@src/trainings/dtos/create-training.dto";
import UpdateTrainingInput from "@src/trainings/dtos/update-training.dto";

export default class TrainingsRepository {
  constructor(@InjectModel(Training.name) private model: Model<Training>) { }

  async searchTraining(personal_id: string, search: string, student_id: string, page: number, limit: number) {
    const skip = (page - 1) * limit;
    let data;
    let total: number;

    let query = {
      personal_id: personal_id
    }

    if (search) {
      query['name'] = { $regex: search, $options: 'i' }
    }

    if (student_id ) {
      query['student_id'] = student_id
    }
    
    data = await this.model.find(query).skip(skip).limit(limit).exec();
    total = await this.model.find(query).countDocuments();

    return { total, data }
  }

  async getAllByPersonal(personal_id: string): Promise<Training[]> {
    return await this.model.find({ personal_id });
  }

  async getAllByStudent(student_id: string, personal_id: string): Promise<Training[]> {
    return await this.model.find({ student_id, personal_id, show_to_student: true });
  }

  async getAllByStudentForPersonal(student_id: string, personal_id: string): Promise<Training[]> {
    return await this.model.find({ student_id, personal_id });
  }

  async countByPersonal(personal_id: string): Promise<number> {
    return await this.model.countDocuments({ personal_id }).exec();
  }

  async create(data: CreateTrainingInput): Promise<Training> {
    const trainingCreated = new this.model({
      _id: new ObjectId(),
      ...data
    });

    return await trainingCreated.save();
  }

  async update(data: UpdateTrainingInput): Promise<Training> {
    const { id, student_id, ...fields } = data;
    return this.model.findByIdAndUpdate(new mongoose.Types.ObjectId(id), {
      $set: { ...fields, student_id: student_id ?? null },
    }, { new: true }).exec();
  }

  async delete(id: string) {
    await this.model.findByIdAndDelete(new mongoose.Types.ObjectId(id)).exec();
  }

  async findById(id: string): Promise<Training> {
    if (!mongoose.Types.ObjectId.isValid(id)) return null;
    return await this.model.findOne({_id: new mongoose.Types.ObjectId(id)}).exec();
  }
}
