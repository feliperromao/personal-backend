import { Module } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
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

@Module({
  imports: [UsersModule, ExercisesModule, TrainingsModule],
  controllers: [BillingController, BillingPublicController],
  providers: [
    BillingService,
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
