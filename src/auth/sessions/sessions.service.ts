import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { Model } from 'mongoose';
import { Session } from './session.model';

@Injectable()
export class SessionsService {
  constructor(@InjectModel(Session.name) private readonly sessions: Model<Session>) {}

  async start(userId: string, userVersion?: string, android = false) {
    const id = randomUUID();
    const refresh = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60_000);
    await this.sessions.create({
      _id: id, user_id: userId, user_version: userVersion, refresh_hash: this.hash(refresh), expires_at: expiresAt,
      ...(android && { android: true }),
    });
    return { id, refresh, expiresAt };
  }

  async isActive(id: string, userId: string): Promise<boolean> {
    return Boolean(await this.sessions.exists({ _id: id, user_id: userId, expires_at: { $gt: new Date() } }));
  }

  async findByRefresh(refresh?: string, android = false) {
    if (!/^[A-Za-z0-9_-]{43}$/.test(refresh ?? '')) return null;
    return this.sessions.findOne({
      refresh_hash: this.hash(refresh), expires_at: { $gt: new Date() },
      android: android ? true : { $ne: true },
    }).lean().exec();
  }

  async end(id: string): Promise<void> {
    await this.sessions.deleteOne({ _id: id }).exec();
  }

  private hash(refresh: string): string {
    return createHash('sha256').update(refresh).digest('hex');
  }
}
