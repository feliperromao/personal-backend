import { SetMetadata } from '@nestjs/common';

export const ALLOW_PENDING_PAYMENT = 'allowPendingPayment';
export const AllowPendingPayment = () =>
  SetMetadata(ALLOW_PENDING_PAYMENT, true);
