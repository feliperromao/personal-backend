import {
  Allow,
  IsEmail,
  IsMongoId,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

export class RegisterPersonalDto {
  @IsString()
  @MinLength(5)
  @MaxLength(120)
  name: string;

  @IsEmail()
  @MaxLength(254)
  email: string;

  @IsString()
  @MinLength(8)
  @MaxLength(72)
  password: string;

  @IsString()
  @MaxLength(24)
  @Matches(/^\+?(?=(?:\D*\d){10})[\d ()-]{10,23}$/)
  phone: string;

  @IsMongoId()
  subscription_id: string;
}

export class RegisterPersonalRequestDto extends RegisterPersonalDto {
  @Allow()
  recaptcha_token?: unknown;
}
