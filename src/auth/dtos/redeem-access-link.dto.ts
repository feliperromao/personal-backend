import { IsString, Matches, MaxLength, MinLength } from 'class-validator';

export class RedeemAccessLinkDto {
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{43}$/)
  token: string;

  @IsString()
  @MinLength(8)
  @MaxLength(72)
  password: string;

  @IsString()
  @MinLength(8)
  @MaxLength(72)
  confirm_password: string;

  @IsString()
  @MinLength(1)
  @MaxLength(8192)
  recaptcha_token: string;
}
