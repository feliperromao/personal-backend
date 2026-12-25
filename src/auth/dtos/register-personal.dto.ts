import {
  IsEmail,
  IsMongoId,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { IsPassword, IsRecaptchaToken } from './password-constraints';

export class RegisterPersonalDto {
  @IsString()
  @MinLength(5)
  @MaxLength(120)
  name: string;

  @IsEmail()
  @MaxLength(254)
  email: string;

  @IsPassword()
  password: string;

  @IsString()
  @MaxLength(24)
  @Matches(/^\+?(?=(?:\D*\d){10})[\d ()-]{10,23}$/)
  phone: string;

  @IsMongoId()
  subscription_id: string;
}

export class RegisterPersonalRequestDto extends RegisterPersonalDto {
  @IsRecaptchaToken()
  recaptcha_token: string;
}
