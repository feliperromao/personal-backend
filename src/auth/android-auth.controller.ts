import { Body, Controller, Get, Header, HttpCode, HttpStatus, Post, Req, UseGuards, UsePipes, ValidationPipe } from '@nestjs/common';
import type { Request } from 'express';
import { IsString, Matches } from 'class-validator';
import { AuthGuard } from '@src/guards/auth.guard';
import { AllowPendingPayment } from '@src/guards/allow-pending-payment.decorator';
import { AllowPendingPassword } from '@src/guards/allow-pending-password.decorator';
import { Roles } from '@src/guards/roles.decorator';
import { RolesGuard } from '@src/guards/roles.guard';
import { USER_TYPE } from '@src/users/enum/user.type';
import { AndroidRecaptchaService } from './android-recaptcha.service';
import { AuthRateLimitService } from './auth-rate-limit.service';
import { AuthService } from './auth.service';
import { AndroidChangePasswordDto, AndroidLoginDto, AndroidRedeemAccessLinkDto, AndroidRegisterPersonalDto } from './dtos/android-auth.dto';

class AndroidRefreshDto {
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{43}$/)
  refresh_token: string;
}

@Controller('auth/android')
@UsePipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true }))
export class AndroidAuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly captcha: AndroidRecaptchaService,
    private readonly rateLimit: AuthRateLimitService,
  ) {}

  @Get('recaptcha')
  @Header('Cache-Control', 'no-store')
  getConfig() {
    return this.captcha.getPublicConfig();
  }

  @Post('login')
  @Header('Cache-Control', 'no-store')
  @HttpCode(HttpStatus.OK)
  async login(@Req() req: Request, @Body() body: AndroidLoginDto) {
    await this.rateLimit.enforce('login', this.clientIp(req), body.email);
    await this.captcha.verify(body.recaptcha_token, 'login');
    const { access_token, user, refresh } = await this.auth.login(body.email, body.password, true);
    return { access_token, user, refresh_token: refresh };
  }

  @Post('register-personal')
  @Header('Cache-Control', 'no-store')
  async registerPersonal(@Req() req: Request, @Body() body: AndroidRegisterPersonalDto) {
    const { recaptcha_token, ...account } = body;
    await this.rateLimit.enforce('register', this.clientIp(req), account.email);
    await this.captcha.verify(recaptcha_token, 'register_personal');
    const { access_token, user, refresh } = await this.auth.registerPersonal(account, true);
    return { access_token, user, refresh_token: refresh };
  }

  @Post('refresh')
  @Header('Cache-Control', 'no-store')
  @HttpCode(HttpStatus.OK)
  refresh(@Body() body: AndroidRefreshDto) {
    return this.auth.refresh(body.refresh_token, true);
  }

  @Post('logout')
  @Header('Cache-Control', 'no-store')
  @HttpCode(HttpStatus.NO_CONTENT)
  logout(@Body() body: AndroidRefreshDto) {
    return this.auth.logout(body.refresh_token, undefined, true);
  }

  @Post('change-password')
  @Header('Cache-Control', 'no-store')
  @HttpCode(HttpStatus.OK)
  @UseGuards(AuthGuard, RolesGuard)
  @Roles(USER_TYPE.STUDENT, USER_TYPE.PERSONAL)
  @AllowPendingPayment()
  @AllowPendingPassword()
  async changePassword(@Req() req: Request, @Body() body: AndroidChangePasswordDto) {
    const id: string = req['user'].id;
    await this.rateLimit.enforce('change', this.clientIp(req), id);
    await this.captcha.verify(body.recaptcha_token, 'change_password');
    return this.auth.changePassword(id, body.current_password, body.password, body.confirm_password);
  }

  @Post('redeem-access-link')
  @Header('Cache-Control', 'no-store')
  @HttpCode(HttpStatus.OK)
  async redeem(@Req() req: Request, @Body() body: AndroidRedeemAccessLinkDto) {
    await this.rateLimit.enforce('redeem', this.clientIp(req), body.token);
    await this.captcha.verify(body.recaptcha_token, 'change_password');
    return this.auth.redeemAccessLink(body.token, body.password, body.confirm_password, USER_TYPE.STUDENT);
  }

  private clientIp(request: Request): string {
    return request.ip || request.socket.remoteAddress || 'unknown';
  }
}
