import { Module } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { MongooseModule } from '@nestjs/mongoose';
import { ExercisesModule } from '@src/exercises/exercises.module';
import { TrainingsModule } from '@src/trainings/trainings.module';
import { UsersModule } from '@src/users/users.module';
import { AsaasPaymentProvider } from './asaas-payment.provider';
import {
  BillingController,
  BillingPublicController,
} from './billing.controller';
import { BillingService } from './billing.service';
import { PaymentProvider } from './payment-provider';
import { CheckoutInbox, checkoutInboxModel, checkoutInboxSchema } from './checkout-inbox';

@Module({
  imports: [UsersModule, ExercisesModule, TrainingsModule, MongooseModule.forFeature([{ name: checkoutInboxModel, schema: checkoutInboxSchema }])],
  controllers: [BillingController, BillingPublicController],
  providers: [
    BillingService,
    CheckoutInbox,
    JwtService,
    {
      provide: PaymentProvider,
      useFactory: () => {
        const provider = process.env.PAYMENT_PROVIDER || 'asaas';
        if (provider === 'asaas') return new AsaasPaymentProvider();
        throw new Error(`Provedor de pagamento desconhecido: ${provider}`);
      },
    },
  ],
})
export class BillingModule {}
