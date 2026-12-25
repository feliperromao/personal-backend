import { IsString, Matches } from 'class-validator';
import { IsPassword, IsRecaptchaToken } from './password-constraints';

export class RedeemAccessLinkDto {
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{43}$/)
  token: string;

  @IsPassword()
  password: string;

  @IsPassword()
  confirm_password: string;

  @IsRecaptchaToken()
  recaptcha_token: string;
}
