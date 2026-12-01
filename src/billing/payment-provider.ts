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
  state: 'paid' | 'canceled' | 'expired';
}

export type CheckoutCancellation = 'canceled' | 'inactive';

export abstract class PaymentProvider {
  abstract readonly name: string;
  abstract readonly scope: string;
  abstract createCheckout(request: CheckoutRequest): Promise<ProviderCheckout>;
  abstract cancelCheckout(id: string): Promise<CheckoutCancellation>;
  abstract readNotification(
    headers: Record<string, unknown>,
    body: unknown,
  ): CheckoutNotification | null;
}
