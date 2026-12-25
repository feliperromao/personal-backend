import { StudentAnamnesisInput } from '@src/students/input/student-anamnesis.input';
import { StudentMeasurementInput } from '@src/students/input/student-measurement.input';

export interface StudentDto {
  name: string;
  email: string;
  password?: string;
  confirm_password?: string;
  personal_id: string;
  phone: string;
  birthdate: string;
  weight: number;
  height: number;
  blocked: boolean;
  monthly_value_brl: number;
  show_workout_timer?: boolean;
  show_anamnesis?: boolean;
  anamnesis?: StudentAnamnesisInput;
  show_measurements?: boolean;
  initial_measurement?: StudentMeasurementInput;
}
