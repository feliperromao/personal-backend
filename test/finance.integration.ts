import { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { SessionsService } from '@src/auth/sessions/sessions.service';
import { JwtService } from '@nestjs/jwt';
import { getModelToken } from '@nestjs/mongoose';
import { User } from '@src/@infra/models/user/mongoose/user.model';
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
  await users.deleteOne({ _id: studentId });
  const history = await api.get(monthUrl).auth(trainer, auth).expect(200);
  assert.deepEqual(history.body.totals, {
    expected_cents: 0,
    received_cents: 15050,
    active_count: 0,
    unpaid_count: 0,
  });
  assert.deepEqual(history.body.students[0], {
    student_id: studentId.toString(),
    monthly_fee_cents: null,
    name: 'Camila Ribeiro',
    active: false,
    payment: edited,
  });

  await api.delete(paymentUrl).auth(trainer, auth).expect(204);
  const removed = await api.get(monthUrl).auth(trainer, auth).expect(200);
  assert.equal(removed.body.totals.received_cents, 0);
  assert.deepEqual(removed.body.students, []);
});
