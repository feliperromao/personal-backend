import { IsInt, IsMongoId, Min } from 'class-validator';

export class GrantPersonalTrialDto {
  @IsMongoId()
  subscription_id: string;

  @IsInt()
  @Min(1)
  duration_days: number;
}
