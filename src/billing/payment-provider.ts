import { BadGatewayException } from '@nestjs/common';

export interface CheckoutRequest {
  reference: string;
  description: string;
  value: number;
}

export interface ProviderCheckout {
  id: string;
  url: string;
}

export interface CheckoutNotification {
  id: string;
  checkoutId: string;
  state: 'created' | 'paid' | 'canceled' | 'expired';
  reference?: string;
}

export class CheckoutCreationRejected extends BadGatewayException {
  constructor() {
    super('A Asaas recusou a criação do checkout.');
  }
}

export type CheckoutCancellation = 'canceled' | 'inactive';

export abstract class PaymentProvider {
  abstract readonly name: string;
  abstract readonly scope: string;
  abstract createCheckout(request: CheckoutRequest): Promise<ProviderCheckout>;
  abstract cancelCheckout(id: string): Promise<CheckoutCancellation>;
  abstract checkoutUrl(id: string): string;
  abstract findSettledCheckout(reference: string, expectedValue: number): Promise<string | null>;
  abstract readNotification(
    headers: Record<string, unknown>,
    body: unknown,
  ): CheckoutNotification | null;
}
