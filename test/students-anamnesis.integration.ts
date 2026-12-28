import { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { getModelToken } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { strict as assert } from 'node:assert';
import { randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import request = require('supertest');
import { SessionsService } from '@src/auth/sessions/sessions.service';
import { RecaptchaService } from '@src/auth/recaptcha.service';
import { AuthService } from '@src/auth/auth.service';
import { Subscription } from '@src/@infra/models/subscription/mongoose/subscription.model';
import { User } from '@src/@infra/models/user/mongoose/user.model';
import { USER_TYPE } from '@src/users/enum/user.type';
import { startAuthenticatedMongo } from './authenticated-mongo';

test('persiste a ficha no cadastro e aplica a autorização a cada leitura', async (t) => {
  const secret = randomBytes(32).toString('hex');
  const personalId = new Types.ObjectId();
  const otherPersonalId = new Types.ObjectId();
  const legacyStudentId = new Types.ObjectId();
  const ownAnamnesis = '/students/me/anamnesis';
  let app: INestApplication;
  const { mongo, uri } = await startAuthenticatedMongo();

  const token = async (id: string | Types.ObjectId) => {
    const sub = id.toString();
    const session = await app.get(SessionsService).start(sub);
    return new JwtService().sign({ sub, sid: session.id }, { secret });
  };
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
    MONGODB_URI: uri,
    MONGODB_NAME: 'students-anamnesis-test',
  });
  const { AppModule } = await import('../src/app.module');
  app = await NestFactory.create(AppModule, {
    logger: false,
    abortOnError: false,
  });
  await app.init();
  t.mock.method(app.get(RecaptchaService), 'verify', async () => undefined);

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
  const trainer = await token(personalId);
  const otherTrainer = await token(otherPersonalId);
  const profile = {
    name: 'Ana Aluna',
    email: 'Ana@Example.TEST',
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
  assert.equal(Object.hasOwn(created.body.data, 'password'), false);
  assert.equal(created.body.data.email, 'ana@example.test');

  const id = created.body.data.id;
  assert.ok(Types.ObjectId.isValid(id));
  assert.equal(created.body.data.personal_id, personalId.toString());
  const stored = await users.findById(new Types.ObjectId(id)).select('+anamnesis').lean();
  assert.ok(stored, 'O aluno cadastrado deve existir na coleção.');
  assert.equal(stored.email, 'ana@example.test');
  assert.equal(stored?.personal_id, personalId.toString());
  assert.equal(stored?.type, USER_TYPE.STUDENT);
  assert.equal(stored?.anamnesis?.goals, answers.goals);
  assert.equal(Object.hasOwn(stored, 'password'), false);

  const { body: students } = await api.get('/students').auth(trainer, auth).expect(200);
  assert.equal(students.data.find((student: { id: string }) => student.id === id)?.email, 'ana@example.test');

  let student: string;
  const studentUrl = `/students/${id}`;
  const sheetUrl = `${studentUrl}/anamnesis`;

  await t.test('limita consultas e valida exercícios e combinações individualmente', async () => {
    for (const path of ['/students', '/exercises', '/trainings']) {
      await api.get(path).query({ limit: 101 }).auth(trainer, auth).expect(400);
      await api.get(path).query({ page: '1.5' }).auth(trainer, auth).expect(400);
      await api.get(path).query({ search: 'x'.repeat(121) }).auth(trainer, auth).expect(400);
    }
    const { body: literal } = await api.get('/students').query({ search: '.*' }).auth(trainer, auth).expect(200);
    assert.equal(literal.total_documents, 0);
    const post = () => api.post('/trainings').auth(trainer, auth);
    const exercise = { id: 'exercise-1', name: 'Agachamento', type: 'Pernas', personal_id: '', series: 3, rest: 60 };
    const training = { name: 'Treino válido', student_id: id, show_to_student: false, exercises: [exercise] };
    await post().send({ ...training, exercises: [{ ...exercise, rest: -1 }] }).expect(400);
    await post().send({ ...training, exercises: [{ ...exercise, extra: 'field' }] }).expect(400);
    await post().send({ ...training, exercise_groups: [{ id: 'group', exercise_ids: ['exercise-1'], series: 3, rest: 60 }] }).expect(400);
    await post().send(training).expect(201);
  });

  await t.test('omite senhas nas respostas e restringe a definição de senha a links de uso único', async () => {
    for (const url of ['/students', '/students?search=ana']) {
      const { body } = await api.get(url).auth(trainer, auth).expect(200);
      assert.equal(body.total_documents, 1);
      assert.equal(body.data.length, 1);
      assert.equal(body.data[0].id, id);
      assert.equal(body.data[0].name, profile.name);
      assert.equal(Object.hasOwn(body.data[0], 'password'), false);
    }

    const { body: students } = await api.get('/students/list-all').auth(trainer, auth).expect(200);
    assert.equal(students.length, 1);
    assert.equal(students[0].id, id);
    assert.equal(Object.hasOwn(students[0], 'password'), false);

    const password = randomBytes(16).toString('hex');
    await api.put(studentUrl).auth(trainer, auth).send({ password }).expect(400);
    const { body: updated } = await api.put(studentUrl).auth(trainer, auth)
      .send({ name: profile.name })
      .expect(200);
    assert.equal(updated.id, id);
    assert.equal(updated.name, profile.name);
    assert.equal(Object.hasOwn(updated, 'password'), false);
    assert.equal(Object.hasOwn(updated, 'confirm_password'), false);

    const issue = () => api.post(`${studentUrl}/access-link`).auth(trainer, auth).expect(201);
    const redeem = (url: string) => api.post('/auth/redeem-access-link').send({
      token: new URLSearchParams(new URL(url).hash.slice(1)).get('token'),
      password, confirm_password: password, recaptcha_token: 'synthetic-test-token',
    });
    const initialSession = await token(id);
    await api.get('/auth/profile').auth(initialSession, auth).expect(403);
    await api.post(`${studentUrl}/access-link`).auth(otherTrainer, auth).expect(404);

    const { body: previous } = await issue();
    await users.updateOne({ _id: new Types.ObjectId(id) }, { access_link_expires_at: new Date(0) });
    await redeem(previous.url).expect(400);
    const { body: superseded } = await issue();
    const { body: invitation } = await issue();
    await redeem(superseded.url).expect(400);
    await redeem(invitation.url).expect(200);
    await redeem(invitation.url).expect(400);
    await api.get('/auth/profile').auth(initialSession, auth).expect(401);
    const session = await app.get(AuthService).login(profile.email, password);
    assert.equal(session.user.id, id);
    assert.equal(session.user.password_change_pending, false);
    assert.equal(Object.hasOwn(session.user, 'password'), false);

    const replacement = randomBytes(16).toString('hex');
    await api.post('/auth/change-password').auth(session.access_token, auth).send({
      current_password: password, password: replacement, confirm_password: replacement,
      recaptcha_token: 'synthetic-test-token',
    }).expect(200);
    await api.get('/auth/profile').auth(session.access_token, auth).expect(401);
    student = (await app.get(AuthService).login(profile.email, replacement)).access_token;
  });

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
    .auth(await token(legacyStudentId), auth)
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
    .auth(await token(legacyStudentId), auth)
    .expect(200, { data: null });

  await t.test('persiste e atualiza medidas por registro e protege o histórico', async () => {
    const initial = { measured_on: '2026-08-17', weight_kg: 62.25, waist_cm: 78 };
    const ownHistory = '/students/me/measurements';
    const measurementProfile = { ...profile, email: 'measurements@example.test' };
    await api.post('/students').auth(trainer, auth).send({
      ...measurementProfile, initial_measurement: { measured_on: '2026-02-30', waist_cm: 80 },
    }).expect(400);
    const { body: { data: createdStudent } } = await api.post('/students').auth(trainer, auth).send({
      ...measurementProfile, initial_measurement: initial,
    }).expect(201);
    const password = randomBytes(16).toString('hex');
    const { body: link } = await api.post(`/students/${createdStudent.id}/access-link`).auth(trainer, auth).expect(201);
    await api.post('/auth/redeem-access-link').send({
      token: new URLSearchParams(new URL(link.url).hash.slice(1)).get('token'),
      password, confirm_password: password, recaptcha_token: 'synthetic-test-token',
    }).expect(200);
    const studentToken = (await app.get(AuthService).login(measurementProfile.email, password)).access_token;
    const profileUrl = `/students/${createdStudent.id}`;
    const historyUrl = `${profileUrl}/measurements`;
    assert.equal(createdStudent.show_measurements, false);
    assert.equal(createdStudent.measurements, undefined);
    await api.get(`${ownHistory}/access`).auth(await token(legacyStudentId), auth).expect(200, { show_measurements: false });
    await api.get(ownHistory).auth(studentToken, auth).expect(403);
    await api.get(historyUrl).auth(otherTrainer, auth).expect(404);
    await api.get(historyUrl).auth(studentToken, auth).expect(403);
    const { body: { data: history }, headers } = await api.get(historyUrl).auth(trainer, auth).expect(200);
    assert.equal(headers['cache-control'], 'private, no-store');
    assert.equal(history.length, 1);
    assert.deepEqual(history[0], { id: history[0].id, ...initial });

    const newId = randomUUID();
    const otherId = randomUUID();
    const recent = { measured_on: '2026-11-19', weight_kg: 63.5, waist_cm: 76.25 };
    const middle = { measured_on: '2026-10-20', weight_kg: 63.1 };
    const recordUrl = `${historyUrl}/${newId}`;
    await api.put(recordUrl).auth(otherTrainer, auth).send(recent).expect(404);
    await api.put(recordUrl).auth(studentToken, auth).send(recent).expect(403);
    for (const invalid of [{ measured_on: initial.measured_on }, { ...recent, waist_cm: 0.0000001 }, { ...recent, waist_cm: 76.255 }, { ...recent, private_note: 'x' }]) {
      await api.put(recordUrl).auth(trainer, auth).send(invalid).expect(400);
    }
    await Promise.all([
      api.put(recordUrl).auth(trainer, auth).send(recent).expect(200),
      api.put(`${historyUrl}/${otherId}`).auth(trainer, auth).send(middle).expect(200),
    ]);
    await api.put(recordUrl).auth(trainer, auth).send(recent).expect(200);
    const corrected = { measured_on: recent.measured_on, waist_cm: 75.5 };
    await api.put(recordUrl).auth(trainer, auth).send(corrected).expect(200);

    await api.put(profileUrl).auth(trainer, auth).send({ show_measurements: true }).expect(200);
    await api.get(`${ownHistory}/access`).auth(studentToken, auth).expect(200, { show_measurements: true });
    await api.get(ownHistory).auth(studentToken, auth).expect(200, {
      data: [{ id: newId, ...corrected }, { id: otherId, ...middle }, { id: history[0].id, ...initial }],
    });
    await api.get('/auth/profile').auth(studentToken, auth).expect(200).expect(({ body }) => {
      assert.equal(body.measurements, undefined);
    });
    await api.put(profileUrl).auth(trainer, auth).send({ show_measurements: false }).expect(200);
    await api.get(ownHistory).auth(studentToken, auth).expect(403);
    await api.get(historyUrl).auth(trainer, auth).expect(200).expect(({ body }) => assert.equal(body.data.length, 3));
  });
});
