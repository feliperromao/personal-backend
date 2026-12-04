import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import mongoose, { Document } from 'mongoose';

@Schema()
export class Subscription extends Document {
  @Prop()
  _id: mongoose.Types.ObjectId;

  @Prop({ required: true })
  name: string;

  @Prop({ required: true, default: 1 })
  max_students: number;

  @Prop({ required: true, default: 1 })
  max_exercises: number;

  @Prop({ required: true, default: 1 })
  max_training: number;

  @Prop({ default: false })
  unlimited_students: boolean;

  @Prop({ default: false })
  unlimited_exercises: boolean;

  @Prop({ default: false })
  unlimited_training: boolean;

  @Prop({ required: true })
  price_brl: number;
}

export const SubscriptionSchema = SchemaFactory.createForClass(Subscription);
