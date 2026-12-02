import { Module } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { MongooseModule } from '@nestjs/mongoose';
import {
  StudentPayment,
  StudentPaymentSchema,
} from '@src/@infra/models/student-payment/mongoose/student-payment.model';
import { UsersModule } from '@src/users/users.module';
import { FinanceController } from './finance.controller';
import { FinanceService } from './finance.service';

@Module({
  imports: [
    UsersModule,
    MongooseModule.forFeature([
      { name: StudentPayment.name, schema: StudentPaymentSchema },
    ]),
  ],
  controllers: [FinanceController],
  providers: [FinanceService, JwtService],
})
export class FinanceModule {}
