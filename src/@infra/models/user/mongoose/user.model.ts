import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import mongoose, { Document } from 'mongoose';
import { USER_TYPE } from '@src/users/enum/user.type';
import { PersonalCheckout } from '@src/users/personal-checkout';
import { PersonalPlanTrial } from '@src/users/personal-plan-trial';
import { StudentAnamnesis } from '@src/students/student-anamnesis';
import { StudentMeasurement } from '@src/students/student-measurement';
import { measurementBounds, measurementFields } from '@src/students/input/student-measurement.input';

const checkoutSchema = new mongoose.Schema<PersonalCheckout>({
  reference: { type: String, required: true },
  provider: { type: String, required: true },
  state: { type: String, required: true },
  value: { type: Number, required: true },
  reservedUntil: { type: Date, required: true },
  nextReconcileAt: Date,
  providerId: String,
  url: String,
  eventId: String,
}, { _id: false });

const planTrialSchema = new mongoose.Schema<PersonalPlanTrial>({
  subscription_id: { type: String, required: true },
  expires_at: { type: Date, required: true },
}, { _id: false });

const anamnesisSchema = new mongoose.Schema<StudentAnamnesis>({
  goals: String,
  exercise_history: String,
  availability: String,
  health_history: String,
  pain_and_injuries: String,
  medications_and_allergies: String,
  lifestyle: String,
  additional_notes: String,
  updated_at: { type: Date, required: true },
}, { _id: false });

const measurementSchema = new mongoose.Schema<StudentMeasurement>({
  id: { type: String, required: true },
  measured_on: { type: String, required: true },
  ...Object.fromEntries(measurementFields.map((field) => [field, { type: Number, ...measurementBounds }])),
}, { _id: false, id: false });

@Schema()
export class User extends Document {
  @Prop()
  _id: mongoose.Types.ObjectId;

  @Prop({ required: true })
  name: string;

  @Prop({ required: true, unique: true })
  email: string;

  @Prop({ required: true, select: false })
  password: string;

  @Prop({ default: false })
  password_change_pending?: boolean;

  @Prop()
  session_version?: string;

  @Prop({ select: false })
  access_link_hash?: string;

  @Prop({ select: false })
  access_link_expires_at?: Date;

  @Prop({ required: false })
  personal_id?: string;

  @Prop({ required: false })
  subscription_id?: string;

  @Prop({ type: String })
  pending_subscription_id?: string;

  @Prop({ type: planTrialSchema })
  subscription_trial?: PersonalPlanTrial;

  @Prop()
  initial_plan_assigned?: boolean;

  @Prop({ type: checkoutSchema })
  payment_checkout?: PersonalCheckout;

  @Prop({ required: true })
  type: USER_TYPE;

  @Prop({ required: true })
  blocked: boolean;

  @Prop({ type: Date, select: false })
  deletion_pending_at?: Date;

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

  @Prop({ default: false })
  show_workout_timer?: boolean;

  @Prop({ default: false })
  show_anamnesis?: boolean;

  @Prop({ type: anamnesisSchema, select: false })
  anamnesis?: StudentAnamnesis;

  @Prop({ default: false })
  show_measurements?: boolean;

  @Prop({ type: [measurementSchema], select: false, default: undefined })
  measurements?: StudentMeasurement[];
}

export const userEmailCollation = { locale: 'en', strength: 2 };

export const UserSchema = SchemaFactory.createForClass(User);
UserSchema.index({ email: 1 }, { name: 'email_case_insensitive', collation: userEmailCollation });
UserSchema.index({ access_link_hash: 1 }, { unique: true, sparse: true });
UserSchema.index({ 'payment_checkout.provider': 1, 'payment_checkout.providerId': 1 }, { sparse: true });
UserSchema.index({ 'payment_checkout.provider': 1, 'payment_checkout.reference': 1 }, { sparse: true });
UserSchema.index({ 'payment_checkout.provider': 1, 'payment_checkout.state': 1, 'payment_checkout.nextReconcileAt': 1 }, { sparse: true });
UserSchema.index({ deletion_pending_at: 1 }, { sparse: true });
