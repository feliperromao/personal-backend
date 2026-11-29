import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import mongoose, { Document } from 'mongoose';
import { USER_TYPE } from '@src/users/enum/user.type';
import { PersonalCheckout } from '@src/users/personal-checkout';

const checkoutSchema = new mongoose.Schema<PersonalCheckout>({
  reference: { type: String, required: true },
  provider: { type: String, required: true },
  state: { type: String, required: true },
  value: { type: Number, required: true },
  reservedUntil: { type: Date, required: true },
  providerId: String,
  url: String,
  eventId: String,
}, { _id: false });

@Schema()
export class User extends Document {
  @Prop()
  _id: mongoose.Types.ObjectId;

  @Prop({ required: true })
  name: string;

  @Prop({ required: true, unique: true })
  email: string;

  @Prop({ required: true })
  password: string;

  @Prop({ required: false })
  personal_id?: string;

  @Prop({ required: false })
  subscription_id?: string;

  @Prop({ type: String })
  pending_subscription_id?: string;

  @Prop()
  initial_plan_assigned?: boolean;

  @Prop({ type: checkoutSchema })
  payment_checkout?: PersonalCheckout;

  @Prop({ required: true })
  type: USER_TYPE;

  @Prop({ required: true })
  blocked: boolean;

  @Prop({ required: true })
  phone: string;

  @Prop({ required: false })
  birthdate: string;

  @Prop({ required: false })
  weight: number;

  @Prop({ required: false })
  height: number;

  @Prop({ required: false })
  monthly_value_brl: number;
}

export const UserSchema = SchemaFactory.createForClass(User);
UserSchema.index({ 'payment_checkout.provider': 1, 'payment_checkout.providerId': 1 }, { sparse: true });
