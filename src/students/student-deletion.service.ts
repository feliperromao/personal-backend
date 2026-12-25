import { Injectable, Logger, NotFoundException, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { randomBytes, randomUUID } from 'node:crypto';
import { Model, Types } from 'mongoose';
import { User } from '@src/@infra/models/user/mongoose/user.model';
import { Training } from '@src/@infra/models/training/mongoose/training.model';
import { TrainingProgress } from '@src/@infra/models/training-progress/mongoose/training-progress.model';
import { StudentPayment } from '@src/@infra/models/student-payment/mongoose/student-payment.model';
import { Session } from '@src/auth/sessions/session.model';
import { USER_TYPE } from '@src/users/enum/user.type';

const retryDelayMs = 60_000;
const operationTimeout = { maxTimeMS: 15_000, writeConcern: { w: 'majority' as const } };
const financialRetentionMonths = 24;

@Injectable()
export class StudentDeletionService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(StudentDeletionService.name);
  private timer?: NodeJS.Timeout;
  private run?: Promise<void>;

  constructor(
    @InjectModel(User.name) private readonly users: Model<User>,
    @InjectModel(Training.name) private readonly trainings: Model<Training>,
    @InjectModel(TrainingProgress.name) private readonly progress: Model<TrainingProgress>,
    @InjectModel(StudentPayment.name) private readonly payments: Model<StudentPayment>,
    @InjectModel(Session.name) private readonly sessions: Model<Session>,
  ) {}

  onApplicationBootstrap() {
    this.timer = setInterval(() => {
      if (this.run) return;
      this.run = this.resumePending().catch(() => this.logPending())
        .finally(() => { this.run = undefined; });
    }, 30_000).unref();
  }

  async onModuleDestroy() {
    clearInterval(this.timer);
    await this.run;
  }

  async requestRemoval(id: string, personalId: string): Promise<void> {
    if (!Types.ObjectId.isValid(id)) throw new NotFoundException('Aluno não encontrado.');
    const scope = { _id: new Types.ObjectId(id), type: USER_TYPE.STUDENT, personal_id: personalId };
    // Replace the identifiable profile and keep only the fields needed to resume cleanup.
    const result = await this.users.collection.replaceOne({
      ...scope, deletion_pending_at: { $exists: false },
    }, {
      ...scope,
      blocked: true,
      email: `deletion:${randomUUID()}`,
      deletion_pending_at: new Date(Date.now() + retryDelayMs),
    }, operationTimeout);
    if (!result.matchedCount && !await this.users.exists({ ...scope, deletion_pending_at: { $exists: true } })) {
      throw new NotFoundException('Aluno não encontrado.');
    }

    await this.cleanup(scope._id.toString(), personalId).catch(() => this.logPending());
  }

  private async resumePending(): Promise<void> {
    for (let index = 0; index < 10; index++) {
      const now = new Date();
      const student = await this.users.findOneAndUpdate({
        type: USER_TYPE.STUDENT, deletion_pending_at: { $lte: now },
      }, { $set: { deletion_pending_at: new Date(now.getTime() + retryDelayMs) } }, {
        ...operationTimeout, sort: { deletion_pending_at: 1 }, returnDocument: 'after',
      }).select({ _id: 1, personal_id: 1 }).lean().exec();
      if (!student) return;
      try {
        const id = student._id.toString();
        await this.cleanup(id, student.personal_id);
        await this.users.deleteOne({
          _id: student._id, deletion_pending_at: { $exists: true },
        }, operationTimeout).exec();
      } catch {
        this.logPending();
      }
    }
  }

  private async cleanup(id: string, personalId: string): Promise<void> {
    const student = { student_id: id };
    const paymentScope = { personal_id: personalId, ...student };
    await this.sessions.deleteMany({ user_id: id }, operationTimeout).exec();
    await this.trainings.deleteMany(student, operationTimeout).exec();
    await this.progress.deleteMany({
      $or: [student, { executor_id: id }, { active_executor_id: id }],
    }, operationTimeout).exec();
    // A fresh receipt identifier avoids exposing the creation timestamp in its MongoDB _id.
    const receipts = this.payments.find(paymentScope).select({ month: 1 }).lean()
      .maxTimeMS(operationTimeout.maxTimeMS).cursor({ batchSize: 50 });
    for await (const { _id, month } of receipts) {
      await this.payments.updateOne({ ...paymentScope, _id }, {
        $set: {
          student_id: randomBytes(12).toString('hex'),
          retention_expires_at: this.paymentExpiration(month),
        },
        $unset: { student_name: 1, createdAt: 1, updatedAt: 1 },
      }, { ...operationTimeout, timestamps: false, strict: false }).exec();
    }
  }

  private paymentExpiration(month: string): Date {
    const monthStart = new Date(`${month}-01T00:00:00.000Z`);
    const expiresAt = Number.isFinite(monthStart.getTime()) ? monthStart : new Date();
    expiresAt.setUTCMonth(expiresAt.getUTCMonth() + financialRetentionMonths + 1);
    return expiresAt;
  }

  private logPending(): void {
    this.logger.warn('A exclusão de dados de aluno permanece pendente e será retomada.');
  }
}
