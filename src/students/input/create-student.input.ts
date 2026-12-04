import { IsString, MinLength, IsEmail, IsNumber, IsBoolean, ValidateIf } from 'class-validator';

export class CreateSudentInput {
  @IsString()
  @MinLength(5)
  name: string;

  @IsEmail()
  email: string;

  @IsString()
  @MinLength(8)
  password: string;

  @IsString()
  @MinLength(8)
  confirm_password: string;

  @IsString()
  phone: string;

  @IsString()
  birthdate: string;

  @IsNumber()
  weight: number;

  @IsNumber()
  height: number;

  @IsNumber()
  monthly_value_brl: number;

  @IsBoolean()
  blocked: boolean;

  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  show_workout_timer?: boolean;
}
