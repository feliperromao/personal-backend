export class PersonalCheckout {
  reference: string;
  provider: string;
  state: 'creating' | 'open' | 'paid' | 'canceled' | 'expired';
  value: number;
  reservedUntil: Date;
  nextReconcileAt?: Date;
  providerId?: string;
  url?: string;
  eventId?: string;
}

export function isCheckoutLocked(checkout?: PersonalCheckout | null): boolean {
  return (
    checkout?.state === 'open' ||
    (checkout?.state === 'creating' && checkout.reservedUntil > new Date())
  );
}
