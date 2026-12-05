import { Exercise as ExerciseMongoModel } from "@src/@infra/models/exercise/mongoose/exercise.model";
import { Exercise } from "@src/exercises/exercise.entity";

export default class ExerciseFactory {
  static createDefault(model: ExerciseMongoModel) {
    return {
      id: model._id.toString(),
      name: model.name,
      type: model.type,
      instructions: model.instructions,
      video: model.video,
    };
  }

  static createAdminDefault(model: ExerciseMongoModel) {
    return { ...ExerciseFactory.createDefault(model), active: model.active !== false };
  }

  static create(model: ExerciseMongoModel): Exercise {
    return {
      ...this.createDefault(model),
      personal_id: model.personal_id,
      rest: model.rest,
      series: model.series
    } as Exercise
  }
}
