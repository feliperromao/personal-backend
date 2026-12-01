import {
  Body,
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
  Redirect,
  Req,
  ServiceUnavailableException,
  UseGuards,
  ValidationPipe,
} from '@nestjs/common';
import { IsMongoId } from 'class-validator';
import { Request } from 'express';
import { AllowPendingPayment } from '@src/guards/allow-pending-payment.decorator';
import { AuthGuard } from '@src/guards/auth.guard';
import { Roles } from '@src/guards/roles.decorator';
import { RolesGuard } from '@src/guards/roles.guard';
import { USER_TYPE } from '@src/users/enum/user.type';
import { BillingService } from './billing.service';

type PersonalRequest = Request & { user: { id: string } };

class SelectPlanDto {
  @IsMongoId()
  subscription_id: string;
}

@Controller('billing')
@AllowPendingPayment()
@Roles(USER_TYPE.PERSONAL)
@UseGuards(AuthGuard, RolesGuard)
export class BillingController {
  constructor(private readonly billing: BillingService) {}

  @Get('me')
  getStatus(@Req() request: PersonalRequest) {
    return this.billing.getStatus(request.user.id);
  }

  @Put('plan')
  selectPlan(
    @Req() request: PersonalRequest,
    @Body(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true }))
    body: SelectPlanDto,
  ) {
    return this.billing.selectPlan(request.user.id, body.subscription_id);
  }

  @Post('checkout')
  @HttpCode(200)
  startCheckout(
    @Req() request: PersonalRequest,
    @Body(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true }))
    body: SelectPlanDto,
  ) {
    return this.billing.startCheckout(request.user.id, body.subscription_id);
  }

  @Post('checkout/cancel')
  @HttpCode(200)
  cancelCheckout(@Req() request: PersonalRequest) {
    return this.billing.cancelCheckout(request.user.id);
  }
}

@Controller('billing')
export class BillingPublicController {
  constructor(private readonly billing: BillingService) {}

  @Get('plans')
  @Header('Cache-Control', 'no-store')
  listPlans() {
    return this.billing.listPlans();
  }

  @Get('return')
  @Header('Cache-Control', 'no-store')
  @Redirect(undefined, 302)
  returnToFrontend(
    @Query('checkout') checkout: unknown,
    @Query('ref') ref: unknown,
  ) {
    let destination: URL;
    try {
      destination = new URL('/assinatura', process.env.FRONTEND_APP_URL);
      if (
        !['http:', 'https:'].includes(destination.protocol) ||
        destination.username ||
        destination.password
      ) {
        throw new Error('Invalid frontend URL');
      }
    } catch {
      throw new ServiceUnavailableException(
        'O endereço do aplicativo não está configurado.',
      );
    }

    if (
      typeof checkout === 'string' &&
      ['retorno', 'cancelado', 'expirado'].includes(checkout)
    ) {
      destination.searchParams.set('checkout', checkout);
    }
    if (typeof ref === 'string' && /^[a-z0-9-]{1,200}$/i.test(ref)) {
      destination.searchParams.set('ref', ref);
    }
    return { url: destination.href };
  }

  @Post('webhooks/:provider')
  @HttpCode(200)
  async processWebhook(
    @Param('provider') provider: string,
    @Headers() headers: Record<string, unknown>,
    @Body() body: unknown,
  ) {
    await this.billing.processWebhook(provider, headers, body);
    return { received: true };
  }
}
