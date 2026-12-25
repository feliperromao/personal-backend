import { Body, Controller, Get, Header, HttpCode, HttpStatus, Post, Request, UseGuards, ValidationPipe } from '@nestjs/common';
import { AuthService } from './auth.service';
import { AuthCredentialsDto } from './dtos/auth-credentials.dto';
import { AuthGuard } from '@src/guards/auth.guard';
import { ChangePasswordDto } from './dtos/change-password.dto';
import { RegisterPersonalRequestDto } from './dtos/register-personal.dto';
import { AllowPendingPayment } from '@src/guards/allow-pending-payment.decorator';
import { RecaptchaService } from './recaptcha.service';
import { AllowPendingPassword } from '@src/guards/allow-pending-password.decorator';
import { RedeemAccessLinkDto } from './dtos/redeem-access-link.dto';

@Controller('auth')
export class AuthController {
  constructor(
    private authService: AuthService,
    private recaptchaService: RecaptchaService,
  ) {}

  @Get('recaptcha')
  @Header('Cache-Control', 'no-store')
  getRecaptchaConfig() {
    return this.recaptchaService.getPublicConfig();
  }

  @HttpCode(HttpStatus.OK)
  @Post('login')
  async signIn(@Body() loginData: AuthCredentialsDto) {
    await this.recaptchaService.verify(loginData?.recaptcha_token, 'login');
    return this.authService.login(loginData.email, loginData.password);
  }

  @Post('register-personal')
  async registerPersonal(@Body(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true })) data: RegisterPersonalRequestDto) {
    const { recaptcha_token, ...account } = data;
    await this.recaptchaService.verify(recaptcha_token, 'register_personal');
    return this.authService.registerPersonal(account);
  }

  @HttpCode(HttpStatus.OK)
  @UseGuards(AuthGuard)
  @AllowPendingPayment()
  @AllowPendingPassword()
  @Post('change-password')
  async changePassword(@Request() req, @Body() data: ChangePasswordDto) {
    await this.recaptchaService.verify(data?.recaptcha_token, 'change_password');
    return this.authService.changePassword(
      req['user'].id,
      data.current_password,
      data.password,
      data.confirm_password,
    );
  }

  @Post('redeem-access-link')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  async redeemAccessLink(@Body(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true })) data: RedeemAccessLinkDto) {
    await this.recaptchaService.verify(data.recaptcha_token, 'change_password');
    return this.authService.redeemAccessLink(data.token, data.password, data.confirm_password);
  }

  @HttpCode(HttpStatus.OK)
  @UseGuards(AuthGuard)
  @AllowPendingPayment()
  @Get('profile')
  async getProfile(@Request() req) {
    return await this.authService.getProfile(req['user'].id);
  }
}
