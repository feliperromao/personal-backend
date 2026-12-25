import { IsBoolean, IsEmail, IsMongoId, IsOptional, IsString, MinLength } from 'class-validator';

export class UpdatePersonalDto {
  @IsString()
  @MinLength(5)
  name: string;

  @IsEmail()
  email: string;

  @IsString()
  phone: string;

  @IsBoolean()
  @IsOptional()
  blocked?: boolean;

  @IsMongoId()
  subscription_id: string;
}
