import { IsBoolean, IsMongoId, IsOptional } from 'class-validator';

export class CopyTrainingParams {
  @IsMongoId()
  id: string;
}

export class CopyTrainingDto {
  @IsOptional()
  @IsMongoId()
  student_id?: string;

  @IsOptional()
  @IsBoolean()
  show_to_student?: boolean;
}
