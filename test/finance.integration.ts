import { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { SessionsService } from '@src/auth/sessions/sessions.service';
import { JwtService } from '@nestjs/jwt';
import { getModelToken } from '@nestjs/mongoose';
import { User } from '@src/@infra/models/user/mongoose/user.model';
import { Training } from '@src/@infra/models/training/mongoose/training.model';
import { TrainingProgress } from '@src/@infra/models/training-progress/mongoose/training-progress.model';
import { StudentPayment } from '@src/@infra/models/student-payment/mongoose/student-payment.model';
import { Session } from '@src/auth/sessions/session.model';
import { StudentDeletionService } from '@src/students/student-deletion.service';
import { USER_TYPE } from '@src/users/enum/user.type';
import { Model, Types } from 'mongoose';
import { strict as assert } from 'node:assert';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import request = require('supertest');
import { startAuthenticatedMongo } from './authenticated-mongo';

test('isola o financeiro por personal, aluno e mês e preserva o valor recebido no histórico', async (t) => {
  const personalId = new Types.ObjectId();
  const otherPersonalId = new Types.ObjectId();
  const studentId = Types.ObjectId.createFromTime(
    Date.parse('2026-03-01T02:59:00Z') / 1000,
  );
  const blockedStudentId = Types.ObjectId.createFromTime(
    Date.parse('2026-02-10T18:00:00Z') / 1000,
  );
  const otherStudentId = Types.ObjectId.createFromTime(
    Date.parse('2026-02-12T18:00:00Z') / 1000,
  );
  const lateStudentId = Types.ObjectId.createFromTime(
    Date.parse('2026-03-01T03:00:00Z') / 1000,
  );
  const monthUrl = '/finance/2026-02';
  const paymentUrl = `${monthUrl}/students/${studentId}`;
  const payment = { amount_cents: 17555, method: 'PIX' };
  const secret = randomBytes(32).toString('hex');
  const token = async (id: Types.ObjectId) => {
    const sub = id.toString();
    const session = await app.get(SessionsService).start(sub);
    return new JwtService().sign({ sub, sid: session.id }, { secret });
  };
  const { mongo, uri } = await startAuthenticatedMongo();
  let app: INestApplication;

  t.after(async () => {
    try {
      await app?.close();
    } finally {
      await mongo.stop();
    }
  });
  Object.assign(process.env, {
    APP_KEY: secret,
    MONGODB_URI: uri,
    MONGODB_NAME: 'finance-integration',
  });
  const { AppModule } = await import('../src/app.module');
  app = await NestFactory.create(AppModule, {
    logger: false,
    abortOnError: false,
  });
  await app.init();
  const users = app.get<Model<User>>(getModelToken(User.name));
  const defaults = {
    blocked: false,
    password: 'unused',
    phone: '85999999999',
  };
  const personal = (id: Types.ObjectId) => ({
    ...defaults,
    _id: id,
    email: `${id}@example.test`,
    name: 'Personal',
    type: USER_TYPE.PERSONAL,
  });
  const student = (
    id: Types.ObjectId,
    trainer: Types.ObjectId,
    name: string,
    blocked = false,
  ) => ({
    ...defaults,
    _id: id,
    email: `${id}@example.test`,
    name,
    blocked,
    type: USER_TYPE.STUDENT,
    personal_id: trainer.toString(),
    monthly_value_brl: 199.99,
  });
  await users.create([
    personal(personalId),
    personal(otherPersonalId),
    student(studentId, personalId, 'Camila Ribeiro'),
    student(blockedStudentId, personalId, 'Bruno Paiva', true),
    student(otherStudentId, otherPersonalId, 'Ana Leite'),
    student(lateStudentId, personalId, 'Daniel Lima'),
  ]);
  const api = request(app.getHttpServer());
  const auth = { type: 'bearer' } as const;
  const trainer = await token(personalId);
  const other = await token(otherPersonalId);
  const previousSession = new JwtService().sign(
    { sub: personalId.toString() },
    { secret: randomBytes(32).toString('hex') },
  );

  await api.get(monthUrl).auth(previousSession, auth).expect(401);
  await api.get(monthUrl).auth(await token(studentId), auth).expect(403);
  await api.get('/finance/2026-13').auth(trainer, auth).expect(400);
  const initial = await api
    .get(monthUrl)
    .auth(trainer, auth)
    .set('user_id', otherPersonalId.toString())
    .expect(200);
  assert.equal(initial.headers['cache-control'], 'no-store');
  assert.deepEqual(initial.body, {
    month: '2026-02',
    totals: {
      expected_cents: 19999,
      received_cents: 0,
      active_count: 1,
      unpaid_count: 1,
    },
    students: [
      {
        student_id: studentId.toString(),
        name: 'Camila Ribeiro',
        active: true,
        monthly_fee_cents: 19999,
        payment: null,
      },
    ],
  });

  await api
    .put(paymentUrl)
    .auth(trainer, auth)
    .send({ ...payment, amount_cents: 0.5 })
    .expect(400);
  await api
    .put(paymentUrl)
    .auth(trainer, auth)
    .send({ ...payment, method: 'INVALID' })
    .expect(400);
  await api.put(paymentUrl).auth(other, auth).send(payment).expect(404);
  await api
    .put(`${monthUrl}/students/${blockedStudentId}`)
    .auth(trainer, auth)
    .send(payment)
    .expect(404);
  await api
    .put(`${monthUrl}/students/${lateStudentId}`)
    .auth(trainer, auth)
    .send(payment)
    .expect(404);

  await Promise.all(
    Array.from({ length: 4 }, () =>
      api.put(paymentUrl).auth(trainer, auth).send(payment).expect(204),
    ),
  );
  await api.delete(paymentUrl).auth(other, auth).expect(204);
  const recorded = await api.get(monthUrl).auth(trainer, auth).expect(200);
  assert.deepEqual(recorded.body.totals, {
    expected_cents: 19999,
    received_cents: 17555,
    active_count: 1,
    unpaid_count: 0,
  });
  assert.deepEqual(recorded.body.students[0].payment, payment);
  const nextMonth = await api
    .get('/finance/2026-03')
    .auth(trainer, auth)
    .expect(200);
  assert.deepEqual(nextMonth.body.totals, {
    expected_cents: 39998,
    received_cents: 0,
    active_count: 2,
    unpaid_count: 2,
  });

  await users.updateOne({ _id: studentId }, { blocked: true });
  const edited = { amount_cents: 15050, method: 'CASH' };
  await api.put(paymentUrl).auth(trainer, auth).send(edited).expect(204);
  const studentsUrl = `/students/${studentId}`;
  const trainings = app.get<Model<Training>>(getModelToken(Training.name));
  const progress = app.get<Model<TrainingProgress>>(getModelToken(TrainingProgress.name));
  const payments = app.get<Model<StudentPayment>>(getModelToken(StudentPayment.name));
  const sessions = app.get<Model<Session>>(getModelToken(Session.name));
  const workout = { personal_id: personalId.toString(), name: 'Treino com dados do aluno', show_to_student: true };
  const [assigned, unrelated] = await trainings.create([
    { ...workout, _id: new Types.ObjectId(), student_id: studentId.toString() },
    { ...workout, _id: new Types.ObjectId(), student_id: blockedStudentId.toString() },
  ]);
  const progressData = { personal_id: personalId.toString(), name: assigned.name };
  await payments.updateOne({ student_id: studentId.toString() }, { $set: { student_name: 'Camila Ribeiro' } });
  const rowBeforeDeletion = await payments.findOne({ student_id: studentId.toString() }).lean();
  assert.equal(rowBeforeDeletion.student_name, 'Camila Ribeiro');
  await progress.create([
    { ...progressData, _id: new Types.ObjectId(), training_id: assigned.id, student_id: studentId.toString() },
    { ...progressData, _id: new Types.ObjectId(), training_id: assigned.id, executor_id: studentId.toString() },
    { ...progressData, _id: new Types.ObjectId(), training_id: unrelated.id, executor_id: blockedStudentId.toString() },
  ]);
  const studentToken = await token(studentId);

  await api.delete(studentsUrl).auth(other, auth).expect(404);
  assert.equal(await trainings.countDocuments({ _id: assigned._id }), 1);
  t.mock.method(payments, 'updateOne', () => { throw new Error('Falha após excluir o progresso'); }, { times: 1 });
  await api.delete(studentsUrl).auth(trainer, auth).expect(204);
  const pending = await users.findById(studentId).select('+deletion_pending_at +password').lean();
  assert.ok(pending.deletion_pending_at);
  assert.equal(pending.name, undefined);
  assert.equal(pending.password, undefined);
  assert.notEqual(pending.email, `${studentId}@example.test`);
  await api.get('/students/me/anamnesis/access').auth(studentToken, auth).expect(401);
  const listed = await api.get('/students/list-all').auth(trainer, auth).expect(200);
  assert.equal(listed.body.some(student => student.id === studentId.toString()), false);
  assert.equal(await sessions.countDocuments({ user_id: studentId.toString() }), 0);
  assert.equal(await trainings.countDocuments({ _id: assigned._id }), 0);
  assert.equal(await trainings.countDocuments({ _id: unrelated._id }), 1);
  assert.equal(await progress.countDocuments({ training_id: assigned.id }), 0);
  assert.equal(await progress.countDocuments({ training_id: unrelated.id }), 1);
  assert.equal(await payments.countDocuments({ student_id: studentId.toString() }), 1);
  assert.equal((await api.get(monthUrl).auth(trainer, auth).expect(200)).body.students[0].name, 'Aluno removido');

  // Represent an execution that started before the account was removed.
  await progress.create({ ...progressData, _id: new Types.ObjectId(), training_id: assigned.id, executor_id: studentId.toString() });
  await users.updateOne({ _id: studentId }, { $set: { deletion_pending_at: new Date(0) } });
  const removal = app.get(StudentDeletionService);
  await removal['resumePending']();
  await removal['resumePending']();
  assert.equal(await users.findById(studentId), null);
  assert.equal(await progress.countDocuments({ training_id: assigned.id }), 0);
  assert.equal(await payments.countDocuments({ student_id: studentId.toString() }), 0);
  const receipt = await payments.findById(rowBeforeDeletion._id).lean();
  assert.notEqual(receipt.student_id, studentId.toString());
  assert.notEqual(receipt.student_id, receipt._id.toString());
  assert.equal(receipt.student_name, undefined);
  assert.equal(Object.hasOwn(receipt, 'createdAt'), false);
  assert.equal(Object.hasOwn(receipt, 'updatedAt'), false);
  assert.equal(receipt.retention_expires_at.toISOString(), '2028-03-01T00:00:00.000Z');
  const history = await api.get(monthUrl).auth(trainer, auth).expect(200);
  assert.deepEqual(history.body.totals, {
    expected_cents: 0,
    received_cents: 15050,
    active_count: 0,
    unpaid_count: 0,
  });
  assert.deepEqual(history.body.students[0], {
    student_id: receipt.student_id,
    monthly_fee_cents: null,
    name: 'Aluno removido',
    active: false,
    payment: edited,
  });

  await api.delete(`${monthUrl}/students/${receipt.student_id}`).auth(trainer, auth).expect(204);
  const removed = await api.get(monthUrl).auth(trainer, auth).expect(200);
  assert.equal(removed.body.totals.received_cents, 0);
  assert.deepEqual(removed.body.students, []);
});
