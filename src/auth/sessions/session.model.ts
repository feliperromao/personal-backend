import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';

@Schema()
export class Session {
  @Prop({ type: String, required: true })
  _id: string;

  @Prop({ required: true, index: true })
  user_id: string;

  @Prop()
  user_version?: string;

  @Prop({ type: Boolean })
  android?: boolean;

  @Prop({ required: true, unique: true })
  refresh_hash: string;

  @Prop({ type: Date, required: true, expires: 0 })
  expires_at: Date;
}

export const SessionSchema = SchemaFactory.createForClass(Session);
