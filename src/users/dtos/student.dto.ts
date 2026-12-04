export interface StudentDto {
  name: string;
  email: string;
  password: string;
  confirm_password: string;
  personal_id: string;
  phone: string;
  birthdate: string;
  weight: number;
  height: number;
  blocked: boolean;
  monthly_value_brl: number;
  show_workout_timer?: boolean;
}
