import { IsEmail, MaxLength } from 'class-validator';
import { IsPassword, IsRecaptchaToken } from './password-constraints';

export class AuthCredentialsDto {
  @IsEmail()
  @MaxLength(254)
  email: string;

  @IsPassword(1)
  password: string;

  @IsRecaptchaToken()
  recaptcha_token: string;
}
