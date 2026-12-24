import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { ExerciseCategory } from '@src/exercises/enum/exercise.type';
import mongoose, { Document } from "mongoose";

export const DEFAULT_EXERCISE_OWNER = 'TEMPLATE';

@Schema()
export class Exercise extends Document {
  @Prop()
  _id: mongoose.Types.ObjectId;

  @Prop({ required: true })
  name: string;

  @Prop({ type: String, required: true })
  type: ExerciseCategory;

  @Prop({ required: true })
  personal_id: string;

  @Prop({ required: false })
  instructions: string;

  @Prop({ required: false })
  video: string;

  @Prop({ type: [String], default: undefined })
  pending_video_deletions?: string[];

  @Prop()
  deleted?: boolean;

  @Prop()
  active?: boolean;

  @Prop({ required: false })
  rest: number;

  @Prop({ required(this: Exercise) { return this.personal_id !== DEFAULT_EXERCISE_OWNER; } })
  series: number;
}

export const ExerciseSchema = SchemaFactory.createForClass(Exercise);
