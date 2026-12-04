export interface SubscriptionDto {
  name: string;
  max_students?: number;
  max_exercises?: number;
  max_training?: number;
  unlimited_students?: boolean;
  unlimited_exercises?: boolean;
  unlimited_training?: boolean;
  price_brl: number;
}
