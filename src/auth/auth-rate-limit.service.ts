import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { createHash } from 'node:crypto';
import { Model, Schema } from 'mongoose';

interface AuthAttempt {
  _id: string;
  count: number;
  expiresAt: Date;
}

export const authAttemptModel = 'AuthAttempt';
export const authAttemptSchema = new Schema<AuthAttempt>({
  _id: String,
  count: { type: Number, required: true },
  expiresAt: { type: Date, required: true, expires: 0 },
});

const windowMs = 15 * 60_000;
const limits = {
  login: { ip: 60, account: 8 },
  register: { ip: 40, account: 5 },
  change: { ip: 60, account: 8 },
  redeem: { ip: 60, account: 8 },
};

@Injectable()
export class AuthRateLimitService {
  constructor(@InjectModel(authAttemptModel) private readonly attempts: Model<AuthAttempt>) {}

  async enforce(action: keyof typeof limits, ip: string, account: string): Promise<void> {
    const expiresAt = new Date((Math.floor(Date.now() / windowMs) + 1) * windowMs);
    await this.consume(action, 'ip', ip, limits[action].ip, expiresAt);
    await this.consume(action, 'account', account.trim().toLowerCase(), limits[action].account, expiresAt);
  }

  private async consume(action: string, scope: string, value: string, limit: number, expiresAt: Date): Promise<void> {
    const hash = createHash('sha256').update(value).digest('hex');
    const filter = { _id: `${action}:${scope}:${expiresAt.getTime()}:${hash}` };
    const update = { $inc: { count: 1 }, $setOnInsert: { expiresAt } };
    const attempt = await this.attempts.findOneAndUpdate(filter, update, { upsert: true, returnDocument: 'after' })
      .lean().exec().catch(error => {
        if (error.code !== 11000) throw error;
        return this.attempts.findOneAndUpdate(filter, update, { returnDocument: 'after' }).lean().exec();
      });
    if (!attempt || attempt.count > limit) {
      throw new HttpException('Muitas tentativas. Tente novamente em instantes.', HttpStatus.TOO_MANY_REQUESTS);
    }
  }
}
