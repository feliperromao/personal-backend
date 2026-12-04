import { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { getModelToken } from '@nestjs/mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { Model, Types } from 'mongoose';
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import request = require('supertest');
import { Subscription } from '@src/@infra/models/subscription/mongoose/subscription.model';
import { User } from '@src/@infra/models/user/mongoose/user.model';
import { USER_TYPE } from '@src/users/enum/user.type';

test('persiste a ficha no cadastro e aplica a autorização a cada leitura', async (t) => {
  const secret = 'student-anamnesis-test';
  const personalId = new Types.ObjectId();
  const otherPersonalId = new Types.ObjectId();
  const legacyStudentId = new Types.ObjectId();
  const ownAnamnesis = '/students/me/anamnesis';
  let app: INestApplication;
  const mongo = await MongoMemoryServer.create();

  const token = (id: string | Types.ObjectId) =>
    new JwtService().sign({ sub: id.toString() }, { secret });
  const auth = { type: 'bearer' } as const;

  t.after(async () => {
    try {
      await app?.close();
    } finally {
      await mongo.stop();
    }
  });

  Object.assign(process.env, {
    APP_KEY: secret,
    MONGODB_URI: mongo.getUri(),
    MONGODB_NAME: 'students-anamnesis-test',
  });
  const { AppModule } = await import('../src/app.module');
  app = await NestFactory.create(AppModule, {
    logger: false,
    abortOnError: false,
  });
  await app.init();

  const users = app.get<Model<User>>(getModelToken(User.name));
  const plans = app.get<Model<Subscription>>(getModelToken(Subscription.name));
  const plan = await plans.create({
    _id: new Types.ObjectId(),
    name: 'Teste',
    max_students: 10,
    max_training: 10,
    max_exercises: 10,
    price_brl: 0,
  });
  const account = { blocked: false, password: 'unused', phone: '85999999999' };
  await users.create([
    {
      ...account,
      _id: personalId,
      email: 'personal@example.test',
      name: 'Personal',
      type: USER_TYPE.PERSONAL,
      subscription_id: plan.id,
    },
    {
      ...account,
      _id: otherPersonalId,
      email: 'other@example.test',
      name: 'Outro personal',
      type: USER_TYPE.PERSONAL,
    },
  ]);
  await users.collection.insertOne({
    ...account,
    _id: legacyStudentId,
    email: 'legacy@example.test',
    name: 'Aluno antigo',
    type: USER_TYPE.STUDENT,
    personal_id: otherPersonalId.toString(),
  });

  const api = request(app.getHttpServer());
  const trainer = token(personalId);
  const otherTrainer = token(otherPersonalId);
  const profile = {
    name: 'Ana Aluna',
    email: 'ana@example.test',
    password: 'test-password',
    confirm_password: 'test-password',
    phone: '85999999999',
    birthdate: '2000-01-15',
    weight: 62,
    height: 165,
    monthly_value_brl: 0,
    blocked: false,
  };
  const answers = {
    goals: 'Melhorar o condicionamento',
    pain_and_injuries: 'Restrição informada na avaliação',
  };

  await api
    .post('/students')
    .auth(trainer, auth)
    .send({ ...profile, anamnesis: { goals: ' ', unknown: 'campo inválido' } })
    .expect(400);
  const created = await api
    .post('/students')
    .auth(trainer, auth)
    .send({ ...profile, anamnesis: answers })
    .expect(201);
  assert.equal(created.body.data.show_anamnesis, false);
  assert.equal(created.body.data.anamnesis, undefined);

  const id = created.body.data.id;
  assert.ok(Types.ObjectId.isValid(id));
  assert.equal(created.body.data.personal_id, personalId.toString());
  const stored = await users.findById(new Types.ObjectId(id)).select('+anamnesis').lean();
  assert.ok(stored, 'O aluno cadastrado deve existir na coleção.');
  assert.equal(stored?.personal_id, personalId.toString());
  assert.equal(stored?.type, USER_TYPE.STUDENT);
  assert.equal(stored?.anamnesis?.goals, answers.goals);
  const student = token(id);
  const studentUrl = `/students/${id}`;
  const sheetUrl = `${studentUrl}/anamnesis`;
  const personalSheet = await api
    .get(sheetUrl)
    .auth(trainer, auth);
  assert.equal(personalSheet.status, 200, JSON.stringify(personalSheet.body));
  assert.equal(personalSheet.headers['cache-control'], 'private, no-store');
  assert.equal(personalSheet.body.data.goals, answers.goals);
  assert.equal(personalSheet.body.data.pain_and_injuries, answers.pain_and_injuries);
  await api
    .get(sheetUrl)
    .auth(otherTrainer, auth)
    .set('user_id', personalId.toString())
    .expect(404);
  await api.put(sheetUrl).auth(otherTrainer, auth).send(answers).expect(404);
  await api.put(sheetUrl).auth(student, auth).send(answers).expect(403);
  await api.get(ownAnamnesis).auth(trainer, auth).expect(403);
  await api.get(ownAnamnesis).auth(student, auth).expect(403);
  await api
    .get(`${ownAnamnesis}/access`)
    .auth(token(legacyStudentId), auth)
    .expect(200, { show_anamnesis: false });
  await api
    .put(studentUrl)
    .auth(trainer, auth)
    .send({ show_anamnesis: 'true' })
    .expect(400);
  await api
    .put(studentUrl)
    .auth(trainer, auth)
    .send({ show_anamnesis: true })
    .expect(200);
  await api
    .get(`${ownAnamnesis}/access`)
    .auth(student, auth)
    .expect(200, { show_anamnesis: true });
  await api
    .get(ownAnamnesis)
    .auth(student, auth)
    .expect(200)
    .expect(({ body }) => {
      assert.equal(body.data.goals, answers.goals);
      assert.equal(body.data.pain_and_injuries, answers.pain_and_injuries);
    });
  await api
    .get('/auth/profile')
    .auth(student, auth)
    .expect(200)
    .expect(({ body }) => assert.equal(body.anamnesis, undefined));

  await api.put(sheetUrl).auth(trainer, auth).send({ goals: '  ' }).expect(400);
  await api
    .put(sheetUrl)
    .auth(trainer, auth)
    .send({ goals: 'x'.repeat(2001) })
    .expect(400);
  await api
    .put(sheetUrl)
    .auth(trainer, auth)
    .send({ goals: '  Atualizar a meta  ' })
    .expect(200)
    .expect(({ body }) => {
      assert.equal(body.data.goals, 'Atualizar a meta');
      assert.ok(Number.isFinite(Date.parse(body.data.updated_at)));
      assert.equal(body.data.pain_and_injuries, undefined);
    });
  await api
    .get('/students?search=Ana')
    .auth(trainer, auth)
    .expect(200)
    .expect(({ body }) => {
      assert.equal(body.data[0].show_anamnesis, true);
      assert.equal(body.data[0].anamnesis, undefined);
    });
  await api
    .put(studentUrl)
    .auth(trainer, auth)
    .send({ show_anamnesis: false })
    .expect(200);
  await api.get(ownAnamnesis).auth(student, auth).expect(403);
  await api
    .get(sheetUrl)
    .auth(trainer, auth)
    .expect(200)
    .expect(({ body }) => assert.equal(body.data.goals, 'Atualizar a meta'));
  await api
    .put(`/students/${legacyStudentId}`)
    .auth(otherTrainer, auth)
    .send({ show_anamnesis: true })
    .expect(200);
  await api
    .get(ownAnamnesis)
    .auth(token(legacyStudentId), auth)
    .expect(200, { data: null });
});
