import { StudentResponseDto } from './dtos/user-response.dto';
import { User as UserMongoModel } from "@src/@infra/models/user/mongoose/user.model";
import { USER_TYPE } from './enum/user.type';

type UserResponseSource = Pick<UserMongoModel, '_id' | 'name' | 'email' | 'blocked'>
  & Partial<Pick<UserMongoModel, Exclude<keyof StudentResponseDto, 'id'>>>;

export class StudentFactory {
  static create(model: UserResponseSource): StudentResponseDto {
    return {
      id: model._id.toString(),
      name: model.name,
      email: model.email,
      password_change_pending: model.password_change_pending === true,
      blocked: model.blocked,
      type: model.type,
      personal_id: model.personal_id ?? null,
      subscription_id: model.subscription_id ?? null,
      ...(model.type === USER_TYPE.PERSONAL && { pending_subscription_id: model.pending_subscription_id ?? null }),
      ...(model.subscription_trial && {
        subscription_trial: {
          subscription_id: model.subscription_trial.subscription_id,
          expires_at: model.subscription_trial.expires_at,
        },
      }),
      birthdate: model.birthdate,
      height: model.height,
      phone: model.phone,
      weight: model.weight,
      monthly_value_brl: model.monthly_value_brl,
      ...(model.type === USER_TYPE.STUDENT && {
        show_workout_timer: model.show_workout_timer === true,
        show_anamnesis: model.show_anamnesis === true,
        show_measurements: model.show_measurements === true,
      }),
    }
  }
}
