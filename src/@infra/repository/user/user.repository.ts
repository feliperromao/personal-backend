import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { InjectModel } from '@nestjs/mongoose';
import mongoose, { Model } from 'mongoose';
import { User, userEmailCollation } from '../../models/user/mongoose/user.model';
import { StudentDto } from '../../../users/dtos/student.dto';
import { USER_TYPE } from '@src/users/enum/user.type';
import { StudentAnamnesis } from '@src/students/student-anamnesis';
import { StudentMeasurement } from '@src/students/student-measurement';
import { listQueryTimeoutMs, literalSearch } from '@src/@shared/pagination/search-limits';

type StudentAnamnesisAccess = { personal_id: string } | { show_anamnesis: true; blocked: false };
type StudentMeasurementsAccess = { personal_id: string } | { show_measurements: true; blocked: false };
const activeProfile = { deletion_pending_at: { $exists: false } };

type UserUpdate = Partial<Pick<User, 'name' | 'email' | 'phone' | 'password' | 'blocked' |
  'subscription_id' | 'pending_subscription_id' | 'subscription_trial' | 'initial_plan_assigned' | 'payment_checkout'>>;

@Injectable()
export class UserRepository {

  constructor(@InjectModel(User.name) private model: Model<User>) {}
  
  async create(dto: Omit<StudentDto, 'anamnesis' | 'initial_measurement'> & {
    anamnesis?: StudentAnamnesis;
    measurements?: StudentMeasurement[];
    password_change_pending?: boolean;
  }): Promise<User> {
    await this.model.init();
    const userCreated = new this.model({
      _id: new mongoose.Types.ObjectId(),
      ...dto,
      email: dto.email.toLowerCase(),
    });
    return userCreated.save();
  }

  findByEmail(email: string, excludingId?: string): Promise<User | null> {
    return this.model.findOne({
      email,
      ...(mongoose.Types.ObjectId.isValid(excludingId) && { _id: { $ne: new mongoose.Types.ObjectId(excludingId) } }),
    }).collation(userEmailCollation).exec();
  }

  async findByEmailWithPassword(email: string): Promise<User | null> {
    const exactMatch = await this.model.findOne({ email }).select('+password').exec();
    if (exactMatch) return exactMatch;

    const matches = await this.model.find({ email }).collation(userEmailCollation)
      .select('+password').limit(2).exec();
    // Older accounts can share an address that differs only in capitalization.
    return matches.length === 1 ? matches[0] : null;
  }

  async findPasswordForChange(id: string): Promise<Pick<User, 'password' | 'password_change_pending'> | null> {
    if (!mongoose.Types.ObjectId.isValid(id)) return null;
    return this.model.findById(new mongoose.Types.ObjectId(id))
      .select('password password_change_pending')
      .lean()
      .exec();
  }

  async findAll(): Promise<User[]> {
    return await this.model.find(activeProfile).exec();
  }

  async getAllPersonals(): Promise<User[]> {
    return await this.model.find({type: USER_TYPE.PERSONAL}).exec();
  }

  async listAllByPersonal(personal_id) {
    const fieldsSelection = {id: true, name: true, email: true, blocked: true };
    return this.model.find({ personal_id, ...activeProfile }, fieldsSelection).maxTimeMS(listQueryTimeoutMs).exec();
  }

  findStudentsForFinance(personalId: string, studentId?: string) {
    return this.model.find({
      personal_id: personalId,
      type: USER_TYPE.STUDENT,
      ...activeProfile,
      ...(studentId && { _id: new mongoose.Types.ObjectId(studentId) }),
    }, { name: 1, blocked: 1, monthly_value_brl: 1 }).lean().exec();
  }

  async countStudents(personal_id: string): Promise<number> {
    return await this.model.countDocuments({ personal_id, ...activeProfile }).exec();
  }

  async countPersonalsBySubscription(subscription_id: string): Promise<number> {
    return await this.model.countDocuments({
      type: USER_TYPE.PERSONAL,
      $or: [
        { subscription_id },
        { pending_subscription_id: subscription_id },
        { 'subscription_trial.subscription_id': subscription_id, 'subscription_trial.expires_at': { $gt: new Date() } },
      ],
    }).exec();
  }

  async getByPersonal(personal_id: string, search: string, page: number, limit: number) {
    const skip = (page - 1) * limit;
    const filter = {
      personal_id,
      ...activeProfile,
      ...(search && { name: literalSearch(search) }),
    };

    const total = await this.model.countDocuments(filter).maxTimeMS(listQueryTimeoutMs).exec();
    const data = await this.model.find(filter).skip(skip).limit(limit).maxTimeMS(listQueryTimeoutMs).exec();
    return { total, data };
  }

  async findById(id: string): Promise<User> {
    if (!mongoose.Types.ObjectId.isValid(id)) return null;
    return this.model.findOne({ _id: new mongoose.Types.ObjectId(id), ...activeProfile }).exec();
  }

  async clear(): Promise<void> {
    await this.model.deleteMany({}).exec();
  }

  async save(user: User[]): Promise<void> {
    await this.model.insertMany(user)
  }

  async updateStudent(id: string, personalId: string, data: User): Promise<User | null> {
    if (!mongoose.Types.ObjectId.isValid(id)) return null;
    return this.model.findOneAndUpdate({
      _id: new mongoose.Types.ObjectId(id), type: USER_TYPE.STUDENT, personal_id: personalId, ...activeProfile,
    }, { ...data, ...(data.email && { email: data.email.toLowerCase() }) }, { returnDocument: 'after' }).exec();
  }

  findStudentAnamnesis(id: string, access: StudentAnamnesisAccess) {
    if (!mongoose.Types.ObjectId.isValid(id)) return null;
    return this.model.findOne({
      _id: new mongoose.Types.ObjectId(id), type: USER_TYPE.STUDENT, ...access, ...activeProfile,
    }, { anamnesis: 1, _id: 0 }).lean().exec();
  }

  async saveStudentAnamnesis(id: string, personalId: string, anamnesis: StudentAnamnesis): Promise<boolean> {
    if (!mongoose.Types.ObjectId.isValid(id)) return false;
    const result = await this.model.updateOne({
      _id: new mongoose.Types.ObjectId(id), type: USER_TYPE.STUDENT, personal_id: personalId, ...activeProfile,
    }, { $set: { anamnesis } }).exec();
    return result.matchedCount === 1;
  }

  findStudentMeasurements(id: string, access: StudentMeasurementsAccess) {
    if (!mongoose.Types.ObjectId.isValid(id)) return null;
    return this.model.findOne({
      _id: new mongoose.Types.ObjectId(id), type: USER_TYPE.STUDENT, ...access, ...activeProfile,
    }, { measurements: 1, _id: 0 }).lean().exec();
  }

  async saveStudentMeasurement(id: string, personalId: string, measurement: StudentMeasurement): Promise<boolean> {
    if (!mongoose.Types.ObjectId.isValid(id)) return false;
    const entry = { $literal: measurement };
    const result = await this.model.updateOne({
      _id: new mongoose.Types.ObjectId(id), type: USER_TYPE.STUDENT, personal_id: personalId, ...activeProfile,
    }, [{
      $set: {
        measurements: {
          $let: {
            vars: { history: { $ifNull: ['$measurements', []] } },
            in: {
              $cond: [
                { $in: [measurement.id, '$$history.id'] },
                {
                  $map: {
                    input: '$$history', as: 'record',
                    in: { $cond: [{ $eq: ['$$record.id', measurement.id] }, entry, '$$record'] },
                  },
                },
                { $concatArrays: ['$$history', [entry]] },
              ],
            },
          },
        },
      },
    }], { updatePipeline: true }).exec();
    return result.matchedCount === 1;
  }

  findPersonalByCheckout(provider: string, providerId: string): Promise<User | null> {
    return this.model.findOne({
      type: USER_TYPE.PERSONAL,
      'payment_checkout.provider': provider,
      'payment_checkout.providerId': providerId,
    }).exec();
  }

  findPersonalByCheckoutReference(provider: string, reference: string): Promise<User | null> {
    return this.model.findOne({
      type: USER_TYPE.PERSONAL, 'payment_checkout.provider': provider, 'payment_checkout.reference': reference,
    }).exec();
  }

  async claimCheckoutReconciliation(provider: string): Promise<User | null> {
    const now = new Date();
    return this.model.findOneAndUpdate({
      type: USER_TYPE.PERSONAL,
      pending_subscription_id: { $ne: null },
      'payment_checkout.provider': provider,
      'payment_checkout.state': 'creating',
      $or: [
        { 'payment_checkout.nextReconcileAt': { $lte: now } },
        { 'payment_checkout.nextReconcileAt': { $exists: false }, 'payment_checkout.reservedUntil': { $lte: now } },
      ],
    }, { $set: { 'payment_checkout.nextReconcileAt': new Date(now.getTime() + 5 * 60_000) } }, {
      sort: { 'payment_checkout.nextReconcileAt': 1 }, returnDocument: 'after',
    }).exec();
  }

  updatePersonalIfUnchanged(personal: User, update: UserUpdate): Promise<User | null> {
    const changes = { ...update, ...(update.email && { email: update.email.toLowerCase() }) };
    return this.model.findOneAndUpdate(this.personalBillingFilter(personal), { $set: changes }, { returnDocument: 'after' }).exec();
  }

  async deletePersonalIfUnchanged(personal: User): Promise<boolean> {
    const result = await this.model.deleteOne(this.personalBillingFilter(personal)).exec();
    return result.deletedCount === 1;
  }

  private personalBillingFilter(personal: User) {
    return {
      _id: personal._id,
      type: USER_TYPE.PERSONAL,
      subscription_id: personal.subscription_id ?? null,
      pending_subscription_id: personal.pending_subscription_id ?? null,
      'subscription_trial.subscription_id': personal.subscription_trial?.subscription_id ?? null,
      'subscription_trial.expires_at': personal.subscription_trial?.expires_at ?? null,
      'payment_checkout.reference': personal.payment_checkout?.reference ?? null,
      'payment_checkout.state': personal.payment_checkout?.state ?? null,
    };
  }

  async issueAccessLink(id: string, type: USER_TYPE, personalId: string | undefined, hash: string, expiresAt: Date): Promise<boolean> {
    if (!mongoose.Types.ObjectId.isValid(id)) return false;
    const result = await this.model.updateOne({
      _id: new mongoose.Types.ObjectId(id), type, blocked: false,
      ...(type === USER_TYPE.STUDENT && { personal_id: personalId }),
    }, { $set: { access_link_hash: hash, access_link_expires_at: expiresAt } }).exec();
    return result.matchedCount === 1;
  }

  async redeemAccessLink(hash: string, encryptedPassword: string, accountType?: USER_TYPE): Promise<boolean> {
    const result = await this.model.updateOne({
      access_link_hash: hash, access_link_expires_at: { $gt: new Date() }, blocked: false,
      ...(accountType && { type: accountType }),
    }, this.newPassword(encryptedPassword)).exec();
    return result.matchedCount === 1;
  }

  async updatePassword(id: string, currentHash: string, encryptedPassword: string): Promise<boolean> {
    if (!mongoose.Types.ObjectId.isValid(id)) return false;
    const result = await this.model.updateOne({
      _id: new mongoose.Types.ObjectId(id), password: currentHash, blocked: false,
    }, this.newPassword(encryptedPassword)).exec();
    return result.matchedCount === 1;
  }

  private newPassword(password: string) {
    return {
      $set: { password, password_change_pending: false, session_version: randomUUID() },
      $unset: { access_link_hash: 1, access_link_expires_at: 1 },
    };
  }

}
