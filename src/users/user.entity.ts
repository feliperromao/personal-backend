import { PersonalPlanTrial } from './personal-plan-trial';

export class User {
  id: string;
  name: string;
  email: string;
  password: string;
  password_change_pending?: boolean;
  blocked: boolean;
  type: string;
  phone: string;
  personal_id?: string;
  subscription_id?: string;
  pending_subscription_id?: string;
  subscription_trial?: PersonalPlanTrial;
  show_workout_timer?: boolean;
  show_anamnesis?: boolean;
  show_measurements?: boolean;
}

export class Student extends User {
  personal_id: string;
  birthdate: string;
  weight: number;
  height: number;
  monthly_value_brl: number;
}

export class Personal extends User {
  subscription_id: string;
}
