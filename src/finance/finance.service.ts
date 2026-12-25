import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { StudentPayment } from '@src/@infra/models/student-payment/mongoose/student-payment.model';
import { UserRepository } from '@src/@infra/repository/user/user.repository';
import { Model, Types } from 'mongoose';
import { PaymentMethod, SaveStudentPaymentDto } from './finance.dto';

export interface FinanceRow {
  student_id: string;
  name: string;
  active: boolean;
  monthly_fee_cents: number | null;
  payment: { amount_cents: number; method: PaymentMethod } | null;
}

const enrollmentMonth = new Intl.DateTimeFormat('sv-SE', {
  year: 'numeric',
  month: '2-digit',
  timeZone: 'America/Fortaleza',
});

function wasEnrolledByMonth(id: Types.ObjectId, month: string) {
  return enrollmentMonth.format(id.getTimestamp()) <= month;
}

function monthlyFeeInCents(value: number | null | undefined) {
  const cents = Math.round((value ?? 0) * 100);
  return Number.isSafeInteger(cents) && cents >= 0 ? cents : 0;
}

@Injectable()
export class FinanceService {
  constructor(
    private readonly users: UserRepository,
    @InjectModel(StudentPayment.name)
    private readonly payments: Model<StudentPayment>,
  ) {}

  async getMonth(personalId: string, month: string) {
    const [students, payments] = await Promise.all([
      this.users.findStudentsForFinance(personalId),
      this.payments.find({
        personal_id: personalId,
        month,
        $or: [{ retention_expires_at: { $exists: false } }, { retention_expires_at: { $gt: new Date() } }],
      }).lean().exec(),
    ]);
    const rows = new Map<string, FinanceRow>();

    for (const student of students) {
      if (student.blocked || !wasEnrolledByMonth(student._id, month)) continue;
      const studentId = student._id.toString();
      rows.set(studentId, {
        student_id: studentId,
        name: student.name,
        active: true,
        monthly_fee_cents: monthlyFeeInCents(student.monthly_value_brl),
        payment: null,
      });
    }

    const studentNames = new Map(
      students.map((student) => [student._id.toString(), student.name]),
    );
    for (const payment of payments) {
      const row = rows.get(payment.student_id) ?? {
        student_id: payment.student_id,
        name: studentNames.get(payment.student_id) ?? 'Aluno removido',
        active: false,
        monthly_fee_cents: null,
        payment: null,
      };
      row.payment = {
        amount_cents: payment.amount_cents,
        method: payment.method,
      };
      rows.set(payment.student_id, row);
    }

    const data = [...rows.values()].sort((first, second) =>
      first.name.localeCompare(second.name, 'pt-BR'),
    );
    const totals = {
      expected_cents: 0,
      received_cents: 0,
      active_count: 0,
      unpaid_count: 0,
    };
    for (const row of data) {
      totals.expected_cents += row.monthly_fee_cents ?? 0;
      totals.received_cents += row.payment?.amount_cents ?? 0;
      if (row.active) {
        totals.active_count++;
        if (!row.payment) totals.unpaid_count++;
      }
    }

    return { month, totals, students: data };
  }

  async savePayment(
    personalId: string,
    month: string,
    studentId: string,
    payment: SaveStudentPaymentDto,
  ) {
    const [student] = await this.users.findStudentsForFinance(
      personalId,
      studentId,
    );
    const canCreate =
      student && !student.blocked && wasEnrolledByMonth(student._id, month);
    const filter = { personal_id: personalId, month, student_id: studentId };
    const update = {
      $set: {
        amount_cents: payment.amount_cents,
        method: payment.method,
      },
    };

    if (canCreate) await this.payments.init();
    try {
      const result = await this.payments
        .updateOne(filter, update, { upsert: Boolean(canCreate), timestamps: Boolean(student) })
        .exec();
      if (!result.matchedCount && !result.upsertedCount) {
        throw new NotFoundException(
          'Aluno disponível para este mês não encontrado.',
        );
      }
    } catch (error) {
      if (!canCreate || error?.code !== 11000) throw error;
      // Another request may have created this month's record after the first match.
      await this.payments.updateOne(filter, update, { upsert: true }).exec();
    }
  }

  async removePayment(personalId: string, month: string, studentId: string) {
    await this.payments
      .deleteOne({ personal_id: personalId, month, student_id: studentId })
      .exec();
  }
}
