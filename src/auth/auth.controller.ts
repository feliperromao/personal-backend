import { Body, Controller, Get, Header, HttpCode, HttpStatus, Post, Req, Res, UseGuards, ValidationPipe } from '@nestjs/common';
import type { Request, Response } from 'express';
import { AuthService } from './auth.service';
import { AuthCredentialsDto } from './dtos/auth-credentials.dto';
import { AuthGuard } from '@src/guards/auth.guard';
import { ChangePasswordDto } from './dtos/change-password.dto';
import { RegisterPersonalRequestDto } from './dtos/register-personal.dto';
import { AllowPendingPayment } from '@src/guards/allow-pending-payment.decorator';
import { RecaptchaService } from './recaptcha.service';
import { AllowPendingPassword } from '@src/guards/allow-pending-password.decorator';
import { RedeemAccessLinkDto } from './dtos/redeem-access-link.dto';
import { clearRefreshCookie, readRefreshCookie, requireSessionOrigin, setRefreshCookie } from './sessions/refresh-cookie';
import { AuthRateLimitService } from './auth-rate-limit.service';

const credentialsValidation = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true });

@Controller('auth')
export class AuthController {
  constructor(
    private authService: AuthService,
    private recaptchaService: RecaptchaService,
    private rateLimit: AuthRateLimitService,
  ) {}

  @Get('recaptcha')
  @Header('Cache-Control', 'no-store')
  getRecaptchaConfig() {
    return this.recaptchaService.getPublicConfig();
  }

  @HttpCode(HttpStatus.OK)
  @Post('login')
  @Header('Cache-Control', 'no-store')
  async signIn(@Req() request: Request, @Res({ passthrough: true }) response: Response, @Body(credentialsValidation) loginData: AuthCredentialsDto) {
    requireSessionOrigin(request);
    await this.rateLimit.enforce('login', this.clientIp(request), loginData.email);
    await this.recaptchaService.verify(loginData?.recaptcha_token, 'login');
    const { refresh, expiresAt, ...session } = await this.authService.login(loginData.email, loginData.password);
    if (refresh) setRefreshCookie(response, refresh, expiresAt);
    return session;
  }

  @Post('register-personal')
  @Header('Cache-Control', 'no-store')
  async registerPersonal(@Req() request: Request, @Res({ passthrough: true }) response: Response, @Body(credentialsValidation) data: RegisterPersonalRequestDto) {
    requireSessionOrigin(request);
    await this.rateLimit.enforce('register', this.clientIp(request), data.email);
    const { recaptcha_token, ...account } = data;
    await this.recaptchaService.verify(recaptcha_token, 'register_personal');
    const { refresh, expiresAt, ...session } = await this.authService.registerPersonal(account);
    if (refresh) setRefreshCookie(response, refresh, expiresAt);
    return session;
  }

  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  refresh(@Req() request: Request) {
    requireSessionOrigin(request, true);
    return this.authService.refresh(readRefreshCookie(request));
  }

  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  @Header('Cache-Control', 'no-store')
  async logout(@Req() request: Request, @Res({ passthrough: true }) response: Response): Promise<void> {
    const refresh = readRefreshCookie(request);
    requireSessionOrigin(request, Boolean(refresh));
    await this.authService.logout(refresh, request.get('authorization'));
    clearRefreshCookie(response);
  }

  @HttpCode(HttpStatus.OK)
  @UseGuards(AuthGuard)
  @AllowPendingPayment()
  @AllowPendingPassword()
  @Post('change-password')
  async changePassword(@Req() req: Request, @Res({ passthrough: true }) response: Response, @Body(credentialsValidation) data: ChangePasswordDto) {
    await this.rateLimit.enforce('change', this.clientIp(req), req['user'].id);
    await this.recaptchaService.verify(data?.recaptcha_token, 'change_password');
    const result = await this.authService.changePassword(
      req['user'].id,
      data.current_password,
      data.password,
      data.confirm_password,
    );
    clearRefreshCookie(response);
    return result;
  }

  @Post('redeem-access-link')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  async redeemAccessLink(@Req() request: Request, @Body(credentialsValidation) data: RedeemAccessLinkDto) {
    await this.rateLimit.enforce('redeem', this.clientIp(request), data.token);
    await this.recaptchaService.verify(data.recaptcha_token, 'change_password');
    return this.authService.redeemAccessLink(data.token, data.password, data.confirm_password);
  }

  @HttpCode(HttpStatus.OK)
  @UseGuards(AuthGuard)
  @AllowPendingPayment()
  @Get('profile')
  async getProfile(@Req() req: Request) {
    return await this.authService.getProfile(req['user'].id);
  }

  private clientIp(request: Request): string {
    return request.ip || request.socket.remoteAddress || 'unknown';
  }
}
