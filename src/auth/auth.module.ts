import { Module } from '@nestjs/common';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { JwtModule } from '@nestjs/jwt';
import { UsersModule } from '@src/users/users.module';
import { readAppKey } from '@src/config/environment';
import { RecaptchaService } from './recaptcha.service';

@Module({
  imports: [
    UsersModule,
    JwtModule.register({
      secret: readAppKey(process.env.APP_KEY),
      signOptions: { expiresIn: '15m' },
    }),
  ],
  controllers: [AuthController],
  providers: [AuthService, RecaptchaService]
})
export class AuthModule {}
