import { ValidateIf } from 'class-validator';
import { AuthCredentialsDto } from './auth-credentials.dto';
import { ChangePasswordDto } from './change-password.dto';
import { RedeemAccessLinkDto } from './redeem-access-link.dto';
import { RegisterPersonalRequestDto } from './register-personal.dto';

export class AndroidLoginDto extends AuthCredentialsDto {
  @ValidateIf((_body, token) => token !== undefined)
  declare recaptcha_token: string;
}

export class AndroidRegisterPersonalDto extends RegisterPersonalRequestDto {
  @ValidateIf((_body, token) => token !== undefined)
  declare recaptcha_token: string;
}

export class AndroidChangePasswordDto extends ChangePasswordDto {
  @ValidateIf((_body, token) => token !== undefined)
  declare recaptcha_token: string;
}

export class AndroidRedeemAccessLinkDto extends RedeemAccessLinkDto {
  @ValidateIf((_body, token) => token !== undefined)
  declare recaptcha_token: string;
}
