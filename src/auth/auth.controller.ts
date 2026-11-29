import { Body, Controller, Get, HttpCode, HttpStatus, Post, Request, UseGuards, ValidationPipe } from '@nestjs/common';
import { AuthService } from './auth.service';
import { AuthCredentialsDto } from './dtos/auth-credentials.dto';
import { AuthGuard } from '@src/guards/auth.guard';
import { ChangePasswordDto } from './dtos/change-password.dto';
import { RegisterPersonalDto } from './dtos/register-personal.dto';
import { AllowPendingPayment } from '@src/guards/allow-pending-payment.decorator';

@Controller('auth')
export class AuthController {
  constructor(private authService: AuthService) {}

  @HttpCode(HttpStatus.OK)
  @Post('login')
  async signIn(@Body() loginData: AuthCredentialsDto) {
    return await this.authService.login(loginData.email, loginData.password);
  }

  @Post('register-personal')
  async registerPersonal(@Body(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true })) data: RegisterPersonalDto) {
    return this.authService.registerPersonal(data);
  }

  @HttpCode(HttpStatus.OK)
  @UseGuards(AuthGuard)
  @AllowPendingPayment()
  @Post('change-password')
  async changePassword(@Request() req, @Body() data: ChangePasswordDto) {
    return this.authService.changePassword(
      req['user'].id,
      data.current_password,
      data.password,
      data.confirm_password,
    );
  }

  @HttpCode(HttpStatus.OK)
  @UseGuards(AuthGuard)
  @AllowPendingPayment()
  @Get('profile')
  async getProfile(@Request() req) {
    return await this.authService.getProfile(req['user'].id);
  }
}
