import { IsEnum, IsInt, IsMongoId, Matches, Max, Min } from 'class-validator';

export enum PaymentMethod {
  PIX = 'PIX',
  CASH = 'CASH',
  CREDIT_CARD = 'CREDIT_CARD',
  DEBIT_CARD = 'DEBIT_CARD',
  BANK_TRANSFER = 'BANK_TRANSFER',
  BOLETO = 'BOLETO',
  OTHER = 'OTHER',
}

export class FinanceMonthParams {
  @Matches(/^[1-9]\d{3}-(0[1-9]|1[0-2])$/)
  month: string;
}

export class FinanceStudentParams extends FinanceMonthParams {
  @IsMongoId()
  studentId: string;
}

export class SaveStudentPaymentDto {
  @IsInt()
  @Min(1)
  @Max(999_999_999)
  amount_cents: number;

  @IsEnum(PaymentMethod)
  method: PaymentMethod;
}
