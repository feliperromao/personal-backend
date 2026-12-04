import { IsBoolean, IsInt, IsNumber, IsString, Min, ValidateIf } from 'class-validator';

export class CreateSubscriptionInput {
  @IsString()
  name: string;

  @ValidateIf((plan: CreateSubscriptionInput, value) => plan.unlimited_students !== true || value !== undefined)
  @IsInt()
  @Min(1)
  max_students?: number;

  @ValidateIf((plan: CreateSubscriptionInput, value) => plan.unlimited_exercises !== true || value !== undefined)
  @IsInt()
  @Min(1)
  max_exercises?: number;

  @ValidateIf((plan: CreateSubscriptionInput, value) => plan.unlimited_training !== true || value !== undefined)
  @IsInt()
  @Min(1)
  max_training?: number;

  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  unlimited_students?: boolean;

  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  unlimited_exercises?: boolean;

  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  unlimited_training?: boolean;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  price_brl: number;
}
