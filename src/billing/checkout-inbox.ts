import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Schema } from 'mongoose';
import { CheckoutNotification } from './payment-provider';

interface CheckoutInboxEvent extends CheckoutNotification {
  _id: string;
  provider: string;
  attempts: number;
  nextAttemptAt: Date;
  lockedUntil?: Date;
  processedAt?: Date;
}

export const checkoutInboxModel = 'CheckoutInboxEvent';
export const checkoutInboxSchema = new Schema<CheckoutInboxEvent>({
  _id: String,
  id: { type: String, required: true },
  provider: { type: String, required: true },
  checkoutId: { type: String, required: true },
  reference: String,
  state: { type: String, required: true },
  attempts: { type: Number, default: 0 },
  nextAttemptAt: { type: Date, required: true },
  lockedUntil: Date,
  processedAt: Date,
}, { id: false });
checkoutInboxSchema.index({ provider: 1, processedAt: 1, nextAttemptAt: 1 });
checkoutInboxSchema.index({ provider: 1, checkoutId: 1, processedAt: 1 });

@Injectable()
export class CheckoutInbox {
  constructor(@InjectModel(checkoutInboxModel) private readonly events: Model<CheckoutInboxEvent>) {}

  async persist(provider: string, event: CheckoutNotification): Promise<string> {
    const id = `${provider}:${event.id}`;
    await this.events.updateOne({ _id: id }, {
      $setOnInsert: { ...event, provider, nextAttemptAt: new Date(), attempts: 0 },
    }, { upsert: true, writeConcern: { w: 'majority' } }).exec().catch(error => {
      if (error.code !== 11000) throw error;
    });
    return id;
  }

  async claim(provider: string, id?: string, checkoutId?: string) {
    const now = new Date();
    return this.events.findOneAndUpdate({
      provider, ...(id && { _id: id }), ...(checkoutId ? { checkoutId } : { nextAttemptAt: { $lte: now } }),
      processedAt: { $exists: false },
      $or: [{ lockedUntil: { $lte: now } }, { lockedUntil: { $exists: false } }],
    }, { $inc: { attempts: 1 }, $set: { lockedUntil: new Date(now.getTime() + 60_000) } }, {
      sort: { nextAttemptAt: 1 }, returnDocument: 'after',
    }).lean().exec();
  }

  async finish(event: CheckoutInboxEvent, complete: boolean): Promise<void> {
    const delay = Math.min(60 * 60_000, 30_000 * 2 ** Math.min(event.attempts, 8));
    await this.events.updateOne({ _id: event._id, attempts: event.attempts }, {
      $set: complete ? { processedAt: new Date() } : { nextAttemptAt: new Date(Date.now() + delay) },
      $unset: { lockedUntil: 1 },
    }).exec();
  }
}
