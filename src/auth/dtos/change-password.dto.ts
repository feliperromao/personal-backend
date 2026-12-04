export class ChangePasswordDto {
  current_password: string;
  password: string;
  confirm_password: string;
  recaptcha_token?: unknown;
}
