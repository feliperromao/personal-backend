import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Request } from 'express';
import { UsersService } from '@src/users/users.service';
import { Reflector } from '@nestjs/core';
import { USER_TYPE } from '@src/users/enum/user.type';
import { ALLOW_PENDING_PAYMENT } from './allow-pending-payment.decorator';
import { ALLOW_PENDING_PASSWORD } from './allow-pending-password.decorator';
import { activeSubscriptionId } from '@src/users/personal-plan-trial';
import { SessionsService } from '@src/auth/sessions/sessions.service';

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private jwtService: JwtService, private usersService: UsersService, private reflector: Reflector, private sessions: SessionsService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const token = this.extractTokenFromHeader(request);
    if (!token) {
      console.error("No token provided");
      throw new UnauthorizedException();
    }

    let session: { sub: string; sid?: string; ver?: string };
    try {
      session = await this.jwtService.verifyAsync(
        token,
        {
          secret: process.env.APP_KEY,
        }
      );

    } catch {
      throw new UnauthorizedException();
    }

    if (typeof session.sid !== 'string' || typeof session.sub !== 'string') throw new UnauthorizedException();
    const [active, user] = await Promise.all([
      this.sessions.isActive(session.sid, session.sub), this.usersService.findSessionUser(session.sub),
    ]);
    if (!active || !user || user.blocked || session.ver !== user.session_version) throw new UnauthorizedException();

    const allowPendingPassword = this.reflector.getAllAndOverride<boolean>(ALLOW_PENDING_PASSWORD, [context.getHandler(), context.getClass()]);
    if (user.password_change_pending && !allowPendingPassword) {
      throw new HttpException({
        code: 'PASSWORD_CHANGE_REQUIRED', message: 'Defina uma nova senha para acessar o aplicativo.',
      }, HttpStatus.FORBIDDEN);
    }

    const allowPending = this.reflector.getAllAndOverride<boolean>(ALLOW_PENDING_PAYMENT, [context.getHandler(), context.getClass()]);
    if (!allowPending && user.type === USER_TYPE.PERSONAL &&
      (user.pending_subscription_id || user.subscription_trial) && !activeSubscriptionId(user)) {
      throw new HttpException('Ative seu plano para acessar o aplicativo.', HttpStatus.PAYMENT_REQUIRED);
    }

    request['user'] = {
      id: user.id,
      name: user.name,
      type: user.type,
      ...(user.type === USER_TYPE.STUDENT && {
        show_workout_timer: user.show_workout_timer === true,
        show_anamnesis: user.show_anamnesis === true,
        show_measurements: user.show_measurements === true,
      }),
    };
    request.headers['user_id'] = user.id;
    return true;
  }

  private extractTokenFromHeader(request: Request): string | undefined {
    const [type, token] = request.headers.authorization?.split(' ') ?? [];
    return type === 'Bearer' ? token : undefined;
  }
}
