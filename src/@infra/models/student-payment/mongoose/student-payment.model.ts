import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { PaymentMethod } from '@src/finance/finance.dto';

@Schema({ timestamps: true })
export class StudentPayment {
  @Prop({ required: true })
  personal_id: string;

  @Prop({ required: true })
  student_id: string;

  @Prop({ required: true })
  student_name: string;

  @Prop({ required: true })
  month: string;

  @Prop({ required: true, min: 1, max: 999_999_999 })
  amount_cents: number;

  @Prop({ required: true, type: String, enum: PaymentMethod })
  method: PaymentMethod;
}

export const StudentPaymentSchema =
  SchemaFactory.createForClass(StudentPayment);
StudentPaymentSchema.index(
  { personal_id: 1, month: 1, student_id: 1 },
  { unique: true },
);
