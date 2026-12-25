import { IsPassword, IsRecaptchaToken } from './password-constraints';

export class ChangePasswordDto {
  @IsPassword(1)
  current_password: string;

  @IsPassword()
  password: string;

  @IsPassword()
  confirm_password: string;

  @IsRecaptchaToken()
  recaptcha_token: string;
}
