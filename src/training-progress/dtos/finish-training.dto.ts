import { FINISH_STATUS } from '@src/training-progress/enum/finish-status.enum';
import { IsEnum, IsOptional, IsString } from 'class-validator';

export class FinishTrainingDto {
  @IsString()
  id: string;

  @IsEnum(FINISH_STATUS)
  status: FINISH_STATUS;

  @IsString()
  @IsOptional()
  feedback?: string;
}
