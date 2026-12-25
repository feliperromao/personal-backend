import { applyDecorators } from '@nestjs/common';
import { IsString, MaxLength, MinLength, ValidateBy } from 'class-validator';

const maxBytes = 72;

export function IsPassword(minLength = 8) {
  return applyDecorators(IsString(), MinLength(minLength), MaxLength(maxBytes), ValidateBy({
    name: 'passwordBytes',
    validator: {
      validate: (value: unknown) => typeof value === 'string' && Buffer.byteLength(value, 'utf8') <= maxBytes,
      defaultMessage: () => 'A senha deve ter no máximo 72 bytes.',
    },
  }));
}

export function IsRecaptchaToken() {
  return applyDecorators(IsString(), MinLength(1), MaxLength(8192));
}
