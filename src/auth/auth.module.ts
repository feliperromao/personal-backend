import { Module } from '@nestjs/common';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { JwtModule } from '@nestjs/jwt';
import { UsersModule } from '@src/users/users.module';
import { readAppKey } from '@src/config/environment';
import { RecaptchaService } from './recaptcha.service';
import { MongooseModule } from '@nestjs/mongoose';
import { authAttemptModel, authAttemptSchema, AuthRateLimitService } from './auth-rate-limit.service';
import { AndroidAuthController } from './android-auth.controller';
import { AndroidRecaptchaService } from './android-recaptcha.service';

@Module({
  imports: [
    UsersModule,
    MongooseModule.forFeature([{ name: authAttemptModel, schema: authAttemptSchema }]),
    JwtModule.register({
      secret: readAppKey(process.env.APP_KEY),
      signOptions: { expiresIn: '15m' },
    }),
  ],
  controllers: [AuthController, AndroidAuthController],
  providers: [AuthService, RecaptchaService, AndroidRecaptchaService, AuthRateLimitService]
})
export class AuthModule {}
