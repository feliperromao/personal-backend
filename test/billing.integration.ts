import { strict as assert } from 'node:assert';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { getModelToken } from '@nestjs/mongoose';
import { NestFactory } from '@nestjs/core';
import { Model, Types } from 'mongoose';
import request = require('supertest');
import Bcrypt from '../src/@infra/encrypt/bcrypt';
import { User } from '../src/@infra/models/user/mongoose/user.model';
import { USER_TYPE } from '../src/users/enum/user.type';
import { BillingService } from '../src/billing/billing.service';
import { checkoutInboxModel } from '../src/billing/checkout-inbox';
import { startAuthenticatedMongo } from './authenticated-mongo';

test('cadastro, checkout Asaas e ativação do personal', async (t) => {
  const { mongo, uri } = await startAuthenticatedMongo();
  t.after(() => mongo.stop());
  const webhookToken = 'sandbox-webhook-token-for-integration';
  Object.assign(process.env, {
    MONGODB_URI: uri,
    MONGODB_NAME: 'billing-integration',
    APP_KEY: randomBytes(32).toString('hex'),
    PAYMENT_PROVIDER: 'asaas',
    ASAAS_ENVIRONMENT: 'sandbox',
    ASAAS_API_KEY: 'integration-asaas-api-key',
    ASAAS_WEBHOOK_TOKEN: webhookToken,
    FRONTEND_APP_URL: 'http://localhost:5174',
    RECAPTCHA_SITE_KEY: 'integration-recaptcha-public-key',
    RECAPTCHA_SECRET_KEY: 'integration-recaptcha-secret-key',
    PAYMENT_RETURN_URL: 'https://api-test.example.com/billing/return',
  });

  type Attempt = { id: string; reference: string; value: number };
  const attempts: Attempt[] = [];
  const settled = new Map<string, Attempt>();
  let beforeCreateResponse: ((attempt: Attempt) => Promise<void>) | undefined;
  const canceled: string[] = [];
  const cancellationErrors = new Map<string, string>();
  t.mock.method(
    globalThis,
    'fetch',
    async (input: string | URL, init: RequestInit) => {
      const url = new URL(input);
      if (url.href === 'https://www.google.com/recaptcha/api/siteverify') {
        const params = new URLSearchParams(String(init.body));
        assert.equal(params.get('secret'), process.env.RECAPTCHA_SECRET_KEY);
        const action = params.get('response');
        assert.ok(['login', 'register_personal', 'change_password'].includes(action));
        return Response.json({ success: true, action, hostname: 'localhost', score: 0.9 });
      }
      assert.equal(
        new Headers(init.headers).get('access_token'),
        process.env.ASAAS_API_KEY,
      );
      assert.equal(url.hostname, 'api-sandbox.asaas.com');
      if (url.pathname === '/v3/payments') {
        const reference = url.searchParams.get('externalReference');
        const payment = settled.get(reference);
        return Response.json({ hasMore: false, data: payment ? [{
          externalReference: reference, status: 'RECEIVED',
          value: payment.value, checkoutSession: payment.id,
        }] : [] });
      }
      assert.equal(init.method, 'POST');
      if (url.pathname.endsWith('/cancel')) {
        const id = url.pathname.split('/')[3];
        const code = cancellationErrors.get(id);
        if (code) {
          return Response.json({ errors: [{ code }] }, { status: 400 });
        }
        canceled.push(id);
        cancellationErrors.set(id, 'invalid_action');
        return Response.json({ id, status: 'CANCELED' });
      }

      assert.equal(url.pathname, '/v3/checkouts');
      const payload = JSON.parse(String(init.body));
      const id = `checkout-${attempts.length + 1}`;
      const attempt = {
        id,
        reference: payload.externalReference,
        value: payload.items[0].value,
      };
      attempts.push(attempt);
      assert.deepEqual(payload.billingTypes, ['PIX', 'CREDIT_CARD']);
      assert.deepEqual(payload.chargeTypes, ['DETACHED']);
      const successUrl = new URL(payload.callback.successUrl);
      assert.equal(successUrl.origin, 'https://api-test.example.com');
      assert.equal(successUrl.pathname, '/billing/return');
      assert.equal(
        successUrl.searchParams.get('ref'),
        payload.externalReference,
      );
      const hook = beforeCreateResponse;
      beforeCreateResponse = undefined;
      await hook?.(attempt);
      return Response.json({ id }, { status: 200 });
    },
  );

  const { AppModule } = await import('../src/app.module');
  const app = await NestFactory.create(AppModule, {
    logger: false,
    abortOnError: false,
  });
  t.after(() => app.close());
  await app.init();
  const api = request(app.getHttpServer());
  await api
    .get(
      '/billing/return?checkout=retorno&ref=checkout-1&next=https://example.org',
    )
    .expect(302)
    .expect(
      'Location',
      'http://localhost:5174/assinatura?checkout=retorno&ref=checkout-1',
    )
    .expect('Cache-Control', 'no-store');
  const users = app.get<Model<User>>(getModelToken(User.name));
  const inbox = app.get<Model<{ id: string; processedAt?: Date }>>(getModelToken(checkoutInboxModel));
  const credentials = {
    email: 'admin@example.com',
    password: 'password-admin',
  };
  await users.create({
    _id: new Types.ObjectId(),
    name: 'Admin de teste',
    ...credentials,
    password: await new Bcrypt().encrypt(credentials.password),
    phone: '85999999999',
    blocked: false,
    type: USER_TYPE.ADMIN,
  });
  const { body: admin } = await api
    .post('/auth/login')
    .send({ ...credentials, recaptcha_token: 'login' })
    .expect(200);
  const createPlan = async (name: string, price_brl: number, max_students = 2) => {
    const { body } = await api
      .post('/subscriptions')
      .auth(admin.access_token, { type: 'bearer' })
      .send({
        name,
        price_brl,
        max_students,
        max_exercises: 10,
        max_training: 5,
      })
      .expect(201);
    return body.id as string;
  };
  const [free, paid, higher] = [
    await createPlan('Gratuito', 0),
    await createPlan('Base', 29.9),
    await createPlan('Pro', 59.9),
  ];
  const account = (email: string, subscription_id: string) => ({
    name: 'Personal de teste',
    email,
    password: 'password-test',
    phone: '85999999999',
    subscription_id,
  });
  const register = (email: string, plan: string) =>
    api.post('/auth/register-personal').send({ ...account(email, plan), recaptcha_token: 'register_personal' });
  const checkout = (token: string, subscription_id: string) =>
    api
      .post('/billing/checkout')
      .auth(token, { type: 'bearer' })
      .send({ subscription_id });
  const status = (token: string) =>
    api.get('/billing/me').auth(token, { type: 'bearer' });
  const cancel = (token: string) =>
    api.post('/billing/checkout/cancel').auth(token, { type: 'bearer' });
  const select = (token: string, subscription_id: string) =>
    api
      .put('/billing/plan')
      .auth(token, { type: 'bearer' })
      .send({ subscription_id });
  const students = (token: string) =>
    api.get('/students').auth(token, { type: 'bearer' });
  const expireTrial = async (id: string) => {
    const updated = await users.collection.updateOne(
      { _id: new Types.ObjectId(id) },
      { $set: { 'subscription_trial.expires_at': new Date(0) } },
    );
    assert.equal(updated.modifiedCount, 1);
  };
  const event = (kind: string, id: string, token = webhookToken, checkoutFields = {}) =>
    api
      .post('/billing/webhooks/asaas')
      .set('asaas-access-token', token)
      .send({ event: kind, id: `evt-${kind}-${id}`, checkout: { id, ...checkoutFields } });

  await t.test(
    'cadastro gratuito libera a conta e protege a unicidade do e-mail',
    async () => {
      const catalog = await api.get('/billing/plans').expect(200);
      assert.deepEqual(
        catalog.body.map((plan: { id: string }) => plan.id),
        [free, paid, higher],
      );
      const email = 'free@example.com';
      const responses = await Promise.all([
        register('Free@Example.com', free),
        register(email, free),
      ]);
      assert.deepEqual(
        responses.map((response) => response.status).sort(),
        [201, 400],
      );
      const active = responses.find((response) => response.status === 201).body;
      assert.equal(responses.find((response) => response.status === 400).body.message, 'Este e-mail já está em uso.');
      assert.equal(active.user.email, email);
      assert.equal(active.user.subscription_id, free);
      assert.equal(active.user.password_change_pending, false);
      assert.equal(active.user.password, undefined);
      await students(active.access_token).expect(200);
      assert.equal(attempts.length, 0);
    },
  );

  await t.test(
    'checkout pode ser retomado e só um webhook válido libera o plano',
    async () => {
      const { body: personal } = await register(
        'paid@example.com',
        paid,
      ).expect(201);
      const token = personal.access_token;
      assert.equal(personal.user.subscription_id, null);
      assert.equal(personal.user.pending_subscription_id, paid);
      await students(token).expect(402);
      await checkout(token, higher).expect(409);
      const starts = await Promise.all([
        checkout(token, paid),
        checkout(token, paid),
      ]);
      assert.ok(
        starts.every((response) => [200, 409].includes(response.status)),
      );
      assert.equal(attempts.length, 1);
      const first = attempts[0];
      assert.equal(first.value, 29.9);
      await checkout(token, paid).expect(200, {
        url: `https://sandbox.asaas.com/checkoutSession/show?id=${first.id}`,
      });
      assert.equal(attempts.length, 1);

      await event('CHECKOUT_PAID', first.id, 'wrong-token').expect(401);
      await event('CHECKOUT_PAID', 'unrelated').expect(200);
      await students(token).expect(402);
      await Promise.all([
        event('CHECKOUT_PAID', first.id).expect(200),
        event('CHECKOUT_PAID', first.id).expect(200),
      ]);
      await students(token).expect(200);
      const activated = await status(token).expect(200);
      assert.equal(activated.body.active_plan_id, paid);
      assert.equal(activated.body.checkout_reference, first.reference);
      assert.equal(activated.body.checkout_state, 'paid');

      await select(token, higher).expect(200);
      assert.equal((await status(token).expect(200)).body.active_plan_id, paid);
      await students(token).expect(200);
      await checkout(token, higher).expect(200);
      const second = attempts[1];
      cancellationErrors.set(second.id, 'invalid_object');
      await cancel(token).expect(502);
      cancellationErrors.set(second.id, 'invalid_action');
      const conflict = await cancel(token).expect(409);
      assert.match(conflict.body.message, /checkout já está encerrado/);
      assert.equal(
        (await status(token).expect(200)).body.checkout_state,
        'open',
      );
      await event('CHECKOUT_EXPIRED', second.id).expect(200);
      assert.equal(
        (await status(token).expect(200)).body.checkout_state,
        'expired',
      );
      await checkout(token, higher).expect(200);
      const third = attempts[2];
      const canceledCheckout = await cancel(token).expect(200);
      assert.equal(canceledCheckout.body.checkout_state, 'canceled');
      assert.equal(canceledCheckout.body.active_plan_id, paid);
      assert.equal(canceledCheckout.body.can_change_plan, true);
      assert.equal(
        (await cancel(token).expect(200)).body.checkout_state,
        'canceled',
      );
      assert.deepEqual(canceled, [third.id]);
      await event('CHECKOUT_CANCELED', third.id).expect(200);
      assert.equal(
        (await status(token).expect(200)).body.checkout_state,
        'canceled',
      );
      await checkout(token, higher).expect(200);
      await event('CHECKOUT_PAID', first.id).expect(200);
      assert.equal((await status(token).expect(200)).body.active_plan_id, paid);
      cancellationErrors.set(attempts[3].id, 'invalid_action');
      await cancel(token).expect(409);
      await event('CHECKOUT_PAID', attempts[3].id).expect(200);
      assert.equal(
        (await status(token).expect(200)).body.active_plan_id,
        higher,
      );
      await select(token, free).expect(200);
      assert.equal((await status(token).expect(200)).body.active_plan_id, free);
    },
  );

  await t.test(
    'plano do admin aparece no primeiro acesso e a confirmação preserva bloqueios administrativos',
    async () => {
      const { password, ...data } = account('admin-created@example.com', higher);
      const { body: created } = await api
        .post('/personals')
        .auth(admin.access_token, { type: 'bearer' })
        .send(data)
        .expect(201);
      const { body: link } = await api.post(`/personals/${created.data.id}/access-link`)
        .auth(admin.access_token, { type: 'bearer' }).expect(201);
      await api.post('/auth/redeem-access-link').send({
        token: new URLSearchParams(new URL(link.url).hash.slice(1)).get('token'),
        password, confirm_password: password, recaptcha_token: 'change_password',
      }).expect(200);
      const { body: personal } = await api
        .post('/auth/login')
        .send({ email: data.email, password, recaptcha_token: 'login' })
        .expect(200);
      assert.equal(personal.user.pending_subscription_id, higher);
      assert.equal(
        (await status(personal.access_token).expect(200)).body.can_change_plan,
        false,
      );
      await select(personal.access_token, free).expect(403);
      await checkout(personal.access_token, higher).expect(200);
      await api
        .delete(`/personals/${created.data.id}`)
        .auth(admin.access_token, { type: 'bearer' })
        .expect(409);
      await api
        .delete(`/subscriptions/${higher}`)
        .auth(admin.access_token, { type: 'bearer' })
        .expect(409);
      await api
        .put(`/personals/${created.data.id}`)
        .auth(admin.access_token, { type: 'bearer' })
        .send({ ...data, blocked: true })
        .expect(200);
      await event('CHECKOUT_PAID', attempts.at(-1).id).expect(200);
      await students(personal.access_token).expect(401);
      const { body: unblocked } = await api
        .put(`/personals/${created.data.id}`)
        .auth(admin.access_token, { type: 'bearer' })
        .send({ ...data, blocked: false })
        .expect(200);
      assert.equal(unblocked.subscription_id, higher);
      await students(personal.access_token).expect(200);
    },
  );

  await t.test('renova e revoga somente a sessão escolhida', async () => {
    const email = 'sessions@example.com';
    const first = await register(email, free).expect(201);
    const cookie = String(first.headers['set-cookie']).split(';')[0];
    assert.match(String(first.headers['set-cookie']), /HttpOnly/i);
    assert.match(String(first.headers['set-cookie']), /SameSite=Lax/i);
    assert.equal(first.body.refresh, undefined);
    const second = await api.post('/auth/login').send({
      email, password: account(email, free).password, recaptcha_token: 'login',
    }).expect(200);
    const trusted = 'http://localhost:5174';

    await api.post('/auth/refresh').set('Origin', 'https://other.example.test').set('Cookie', cookie).expect(403);
    await api.post('/auth/refresh').set('Cookie', cookie).expect(403);
    const renewed = await api.post('/auth/refresh').set('Origin', trusted).set('Cookie', cookie).expect(200);
    await students(renewed.body.access_token).expect(200);
    await api.post('/auth/logout').set('Origin', 'https://other.example.test').set('Cookie', cookie).expect(403);
    await api.post('/auth/logout').set('Origin', trusted).set('Cookie', cookie).expect(204);
    await api.post('/auth/refresh').set('Origin', trusted).set('Cookie', cookie).expect(401);
    await students(first.body.access_token).expect(401);
    await students(renewed.body.access_token).expect(401);
    await students(second.body.access_token).expect(200);
  });

  await t.test('limita tentativas simultâneas de login para a mesma conta', async () => {
    const results = await Promise.all(Array.from({ length: 10 }, (_, index) => api.post('/auth/login').send({
      email: index % 2 === 0 ? 'unregistered@example.com' : 'Unregistered@example.com',
      password: 'synthetic-failure',
      recaptcha_token: 'login',
    })));
    assert.equal(results.filter(result => result.status === 401).length, 8);
    assert.equal(results.filter(result => result.status === 429).length, 2);
  });

  await t.test('admin concede acesso por prazo determinado sem abrir checkout', async () => {
    const trialPlan = await createPlan('Plano de teste', 49.9, 3);
    const { body: personal } = await register('trial@example.com', trialPlan).expect(201);
    const token = personal.access_token;
    const trialPath = `/personals/${personal.user.id}/trial`;
    const grant = (accessToken = admin.access_token, duration_days = 30) => api
      .put(trialPath)
      .auth(accessToken, { type: 'bearer' })
      .send({ subscription_id: trialPlan, duration_days });

    await students(token).expect(402);
    await grant(admin.access_token, 0).expect(400);
    await grant(admin.access_token, 1.5).expect(400);
    const checkoutCount = attempts.length;
    const start = Date.now();
    const { body: approved } = await grant().expect(200);
    assert.equal(approved.password, undefined);
    assert.equal(approved.subscription_id, null);
    assert.equal(approved.subscription_trial.subscription_id, trialPlan);
    const durationMillis = 30 * 24 * 60 * 60 * 1000;
    const expiry = Date.parse(approved.subscription_trial.expires_at);
    assert.ok(expiry >= start + durationMillis && expiry <= Date.now() + durationMillis);
    await students(token).expect(200);
    await grant(token).expect(403);
    const { body: billing } = await status(token).expect(200);
    assert.equal(billing.active_plan_id, trialPlan);
    assert.deepEqual(billing.usage, { students: 0, exercises: 0, trainings: 0 });
    assert.equal(billing.checkout_state, null);
    assert.equal(attempts.length, checkoutCount);

    await expireTrial(personal.user.id);
    await students(token).expect(402);
    const { body: expired } = await status(token).expect(200);
    assert.equal(expired.active_plan_id, null);
    assert.equal(expired.usage, null);
    assert.equal(expired.pending_plan_id, trialPlan);

    await checkout(token, trialPlan).expect(200);
    await grant().expect(200);
    assert.equal(attempts.length, checkoutCount + 1);
    assert.equal((await status(token).expect(200)).body.checkout_state, 'open');
    await event('CHECKOUT_PAID', attempts.at(-1).id).expect(200);
    const { body: purchased } = await status(token).expect(200);
    assert.equal(purchased.active_plan_id, trialPlan);
    assert.equal(purchased.subscription_trial, null);
    await students(token).expect(200);
  });

  await t.test('teste aplica os limites do plano durante o prazo e depois retorna ao plano anterior', async () => {
    const temporary = await createPlan('Plano temporário', 79.9, 3);
    const { body: personal } = await register('trial-with-plan@example.com', free).expect(201);
    const token = personal.access_token;
    const removeTemporary = () => api.delete(`/subscriptions/${temporary}`).auth(admin.access_token, { type: 'bearer' });
    const createStudent = (number: number) => api.post('/students').auth(token, { type: 'bearer' }).send({
      name: `Aluno ${number}`,
      email: `trial-student-${number}@example.com`,
      phone: '85999999999',
      birthdate: '2000-01-01',
      weight: 70,
      height: 170,
      monthly_value_brl: 0,
      blocked: false,
    });
    await createStudent(1).expect(201);
    await createStudent(2).expect(201);
    await createStudent(3).expect(400);
    await api.put(`/personals/${personal.user.id}/trial`)
      .auth(admin.access_token, { type: 'bearer' })
      .send({ subscription_id: temporary, duration_days: 7 })
      .expect(200);
    await removeTemporary().expect(409);
    await createStudent(3).expect(201);
    assert.match((await createStudent(4).expect(400)).body.message, /3 alunos/);
    await expireTrial(personal.user.id);
    await students(token).expect(200);
    assert.equal((await status(token).expect(200)).body.active_plan_id, free);
    assert.match((await createStudent(4).expect(400)).body.message, /2 alunos/);
    await removeTemporary().expect(200);
  });

  await t.test('cadastro e catálogo aplicam a opção ilimitada por recurso', async () => {
    const initialPlan = {
      name: 'Plano com limites flexíveis', price_brl: 0,
      unlimited_students: true, max_exercises: 1, unlimited_training: true,
    };
    const addPlan = () => api.post('/subscriptions').auth(admin.access_token, { type: 'bearer' });
    await addPlan().send({ ...initialPlan, unlimited_students: 'true' }).expect(400);
    await addPlan().send({ ...initialPlan, max_exercises: undefined }).expect(400);
    const { body: plan } = await addPlan().send(initialPlan).expect(201);
    assert.equal(plan.unlimited_students, true);
    assert.equal(plan.unlimited_exercises, false);
    assert.equal(plan.unlimited_training, true);
    const publicPlan = async () => {
      const { body } = await api.get('/billing/plans').expect(200);
      return body.find(({ id }: { id: string }) => id === plan.id);
    };
    assert.deepEqual(await publicPlan(), plan);

    const { body: personal } = await register('flexible-limits@example.com', plan.id).expect(201);
    const create = (path: string) => api.post(path).auth(personal.access_token, { type: 'bearer' });
    const createStudent = (number: number) => create('/students').send({
      name: `Aluno ${number}`, email: `flexible-student-${number}@example.com`, phone: '85999999999',
      birthdate: '2000-01-01',
      weight: 70, height: 170, monthly_value_brl: 0, blocked: false,
    });
    const createExercise = (name: string) => create('/exercises').send({ name, type: 'Peito', rest: 60, series: 3 });
    const createTraining = (name: string) => create('/trainings').send({ name, show_to_student: false, exercises: [] });

    await createStudent(1).expect(201);
    await createStudent(2).expect(201);
    await createExercise('Supino').expect(201);
    assert.match((await createExercise('Flexão').expect(400)).body.message, /Limite de 1 exercício/);
    const { body: training } = await createTraining('Treino A').expect(201);
    await createTraining('Treino B').expect(201);
    const copy = () => create(`/trainings/${training.data.id}/copy`).send({});
    await copy().expect(201);
    assert.deepEqual((await status(personal.access_token).expect(200)).body.usage, {
      students: 2,
      exercises: 1,
      trainings: 3,
    });

    const { body: updated } = await api.put(`/subscriptions/${plan.id}`).auth(admin.access_token, { type: 'bearer' }).send({
      name: plan.name, price_brl: 0,
      max_students: 1, unlimited_students: false,
      unlimited_exercises: true,
      max_training: 1, unlimited_training: false,
    }).expect(200);
    assert.equal(updated.unlimited_students, false);
    assert.equal(updated.unlimited_exercises, true);
    assert.equal(updated.unlimited_training, false);
    assert.equal(updated.max_exercises, 1);
    assert.deepEqual(await publicPlan(), updated);
    await createExercise('Flexão').expect(201);
    assert.match((await createStudent(3).expect(400)).body.message, /Limite de 1 aluno/);
    assert.match((await createTraining('Treino C').expect(400)).body.message, /Limite de 1 treino/);
    assert.match((await copy().expect(400)).body.message, /Limite de 1 treino/);
  });
  await t.test('persiste evento antecipado e processa uma única vez após a criação', async () => {
    const { body: personal } = await register('early-notification@example.com', paid).expect(201);
    beforeCreateResponse = async ({ id }) => {
      await event('CHECKOUT_PAID', id, 'invalid-token').expect(401);
      assert.equal(await inbox.countDocuments({ id: `evt-CHECKOUT_PAID-${id}` }), 0);
      await event('CHECKOUT_PAID', id).expect(200);
      const stored = await inbox.findOne({ id: `evt-CHECKOUT_PAID-${id}` }).lean();
      assert.ok(stored);
      assert.equal(stored.processedAt, undefined);
    };
    assert.equal((await checkout(personal.access_token, paid).expect(200)).body.url, null);
    const { id } = attempts.at(-1);
    await event('CHECKOUT_PAID', id).expect(200);
    await event('CHECKOUT_CANCELED', id).expect(200);
    const records = await inbox.find({ id: `evt-CHECKOUT_PAID-${id}` }).lean();
    assert.equal(records.length, 1);
    assert.ok(records[0].processedAt);
    assert.equal((await status(personal.access_token).expect(200)).body.active_plan_id, paid);
  });

  await t.test('recupera o ID após perda da resposta pela cobrança conciliada na Asaas', async () => {
    const email = 'lost-checkout-response@example.com';
    const { body: personal } = await register(email, paid).expect(201);
    beforeCreateResponse = async (attempt) => {
      settled.set(attempt.reference, { ...attempt, value: attempt.value + 1 });
      throw new Error('Conexão interrompida depois de criar o checkout');
    };
    await checkout(personal.access_token, paid).expect(502);
    await checkout(personal.access_token, paid).expect(409);
    assert.equal((await status(personal.access_token).expect(200)).body.checkout_state, 'creating');
    const billing = app.get(BillingService);
    const runWorker = async () => {
      await users.updateOne({ email }, { $set: { 'payment_checkout.nextReconcileAt': new Date(0) } });
      await billing['reconcilePayments']();
      return (await status(personal.access_token).expect(200)).body.active_plan_id;
    };
    assert.equal(await runWorker(), null);
    const attempt = attempts.at(-1);
    settled.set(attempt.reference, attempt);
    assert.equal(await runWorker(), paid);
  });

  await t.test('reassocia checkout por referência autenticada e aceita eventos fora de ordem', async () => {
    const { body: personal } = await register('lost-checkout-webhook@example.com', paid).expect(201);
    beforeCreateResponse = async () => { throw new Error('Conexão interrompida'); };
    await checkout(personal.access_token, paid).expect(502);
    const { id, reference } = attempts.at(-1);
    await event('CHECKOUT_EXPIRED', id).expect(200);
    await event('CHECKOUT_CREATED', id, webhookToken, {
      callback: { successUrl: `https://api-test.example.com/billing/return?ref=${reference}` },
    }).expect(200);
    assert.equal((await status(personal.access_token).expect(200)).body.checkout_state, 'open');
    await event('CHECKOUT_PAID', id).expect(200);
    assert.equal((await status(personal.access_token).expect(200)).body.active_plan_id, paid);
  });
});
