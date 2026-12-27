import { HttpException, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request = require('supertest');
import { AndroidAuthController } from './android-auth.controller';
import { AndroidRecaptchaService } from './android-recaptcha.service';
import { AuthRateLimitService } from './auth-rate-limit.service';
import { AuthService } from './auth.service';
import { AuthGuard } from '@src/guards/auth.guard';

describe('autenticação do aluno no Android', () => {
  const env = process.env;
  const credentials = { email: 'student@example.com', password: 'password', recaptcha_token: 'android-captcha' };
  const refresh = 'x'.repeat(43);
  const student = { id: 'student-id', type: 'STUDENT' };
  const auth = {
    login: jest.fn().mockResolvedValue({ access_token: 'access', refresh, user: student }),
    registerPersonal: jest.fn(),
    refresh: jest.fn().mockResolvedValue({ access_token: 'access', user: student }),
    logout: jest.fn(),
    redeemAccessLink: jest.fn(),
    changePassword: jest.fn(),
  };
  const limit = { enforce: jest.fn() };
  let app: INestApplication;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [AndroidAuthController],
      providers: [
        AndroidRecaptchaService,
        { provide: AuthService, useValue: auth },
        { provide: AuthRateLimitService, useValue: limit },
      ],
    }).overrideGuard(AuthGuard).useValue({
      canActivate(context) {
        context.switchToHttp().getRequest().user = student;
        return true;
      },
    }).compile();
    app = module.createNestApplication();
    await app.init();
  });

  beforeEach(() => {
    process.env = {
      ...env,
      RECAPTCHA_ANDROID_ENABLED: 'true',
      RECAPTCHA_ANDROID_SITE_KEY: 'site-test',
      RECAPTCHA_ANDROID_API_KEY: 'secret-test',
      RECAPTCHA_ANDROID_PROJECT_ID: 'project-test',
      RECAPTCHA_ANDROID_PACKAGE: 'br.app.mypersonal',
    };
  });

  afterEach(() => {
    process.env = env;
    jest.restoreAllMocks();
    jest.clearAllMocks();
  });

  afterAll(async () => app?.close());

  function assessment(overrides = {}, score = 0.7) {
    return Response.json({
      tokenProperties: { valid: true, action: 'login', androidPackageName: 'br.app.mypersonal', ...overrides },
      riskAnalysis: { score },
    });
  }

  it('valida a proteção móvel antes de emitir a sessão, sem retornar cookies ou a chave do servidor', async () => {
    const fetch = jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(assessment());
    const api = request(app.getHttpServer());
    await api.get('/auth/android/recaptcha').expect('Cache-Control', 'no-store').expect(200, { siteKey: 'site-test' });
    const login = await api.post('/auth/android/login').send(credentials)
      .expect('Cache-Control', 'no-store').expect(200, { access_token: 'access', refresh_token: refresh, user: student });
    expect(login.headers['set-cookie']).toBeUndefined();
    expect(fetch).toHaveBeenCalledWith(
      'https://recaptchaenterprise.googleapis.com/v1/projects/project-test/assessments',
      expect.objectContaining({
        headers: expect.objectContaining({ 'X-Goog-Api-Key': 'secret-test' }),
        body: JSON.stringify({ event: { token: credentials.recaptcha_token, siteKey: 'site-test', expectedAction: 'login' } }),
      }),
    );
    expect(auth.login).toHaveBeenCalledWith(credentials.email, credentials.password, true);
  });

  it.each([
    [{ valid: false }, 0.9],
    [{ androidPackageName: 'other.package' }, 0.9],
    [{ action: 'change_password' }, 0.9],
    [{}, 0.4],
  ])('recusa avaliações inválidas, de outra ação ou de outro pacote', async (properties, score) => {
    jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(assessment(properties, score));
    await request(app.getHttpServer()).post('/auth/android/login').send(credentials).expect(403);
    expect(auth.login).not.toHaveBeenCalled();
  });

  it('recusa login se a integração móvel não estiver configurada', async () => {
    delete process.env.RECAPTCHA_ANDROID_ENABLED;
    delete process.env.RECAPTCHA_ANDROID_API_KEY;
    const fetch = jest.spyOn(globalThis, 'fetch');
    await request(app.getHttpServer()).post('/auth/android/login').send(credentials).expect(503);
    expect(fetch).not.toHaveBeenCalled();
    expect(auth.login).not.toHaveBeenCalled();
  });

  it('rejeita uma requisição sem token quando a proteção está ativa', async () => {
    const fetch = jest.spyOn(globalThis, 'fetch');
    await request(app.getHttpServer()).post('/auth/android/login')
      .send({ email: credentials.email, password: credentials.password }).expect(403);
    expect(fetch).not.toHaveBeenCalled();
    expect(auth.login).not.toHaveBeenCalled();
  });

  it('valida o cadastro do personal e emite uma sessão Android', async () => {
    const account = {
      name: 'Personal de Teste',
      email: 'personal@example.com',
      password: 'nova-senha',
      phone: '85999999999',
      subscription_id: '507f1f77bcf86cd799439011',
    };
    const user = { id: 'personal-id', type: 'PERSONAL' };
    auth.registerPersonal.mockResolvedValueOnce({ access_token: 'access', refresh, user });
    jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(assessment({ action: 'register_personal' }));
    const response = await request(app.getHttpServer()).post('/auth/android/register-personal')
      .send({ ...account, recaptcha_token: 'registration-proof' })
      .expect('Cache-Control', 'no-store').expect(201, { access_token: 'access', refresh_token: refresh, user });
    expect(response.headers['set-cookie']).toBeUndefined();
    expect(limit.enforce).toHaveBeenCalledWith('register', expect.any(String), account.email);
    expect(auth.registerPersonal).toHaveBeenCalledWith(account, true);
  });

  it('aceita os fluxos Android sem consultar o Google quando a configuração os libera', async () => {
    process.env.RECAPTCHA_ANDROID_ENABLED = 'false';
    delete process.env.RECAPTCHA_ANDROID_API_KEY;
    const fetch = jest.spyOn(globalThis, 'fetch');
    const api = request(app.getHttpServer());
    const password = { password: 'nova-senha', confirm_password: 'nova-senha' };
    await api.get('/auth/android/recaptcha').expect('Cache-Control', 'no-store').expect(200, { enabled: false });
    await api.post('/auth/android/login').send({ email: credentials.email, password: credentials.password }).expect(200);
    await api.post('/auth/android/change-password').send({ ...password, current_password: 'old-password' }).expect(200);
    await api.post('/auth/android/redeem-access-link').send({ ...password, token: refresh }).expect(200);
    expect(auth.login).toHaveBeenCalledWith(credentials.email, credentials.password, true);
    expect(auth.changePassword).toHaveBeenCalledWith(student.id, 'old-password', 'nova-senha', 'nova-senha');
    expect(auth.redeemAccessLink).toHaveBeenCalledWith(refresh, 'nova-senha', 'nova-senha', 'STUDENT');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('mantém o limite de tentativas com o reCAPTCHA Android desativado', async () => {
    process.env.RECAPTCHA_ANDROID_ENABLED = 'false';
    limit.enforce.mockRejectedValueOnce(new HttpException('Muitas tentativas.', 429));
    await request(app.getHttpServer()).post('/auth/android/login')
      .send({ email: credentials.email, password: credentials.password }).expect(429);
    expect(auth.login).not.toHaveBeenCalled();
  });

  it('renova e encerra a sessão Android somente com o token do corpo', async () => {
    const api = request(app.getHttpServer());
    await api.post('/auth/android/refresh').set('Cookie', `personal_refresh=${refresh}`).send({}).expect(400);
    await api.post('/auth/android/refresh').send({ refresh_token: refresh }).expect(200);
    await api.post('/auth/android/logout').send({ refresh_token: refresh }).expect(204);
    expect(auth.refresh).toHaveBeenCalledWith(refresh, true);
    expect(auth.logout).toHaveBeenCalledWith(refresh, undefined, true);
  });

  it('protege a troca de senha e só aceita o link de aluno na rota Android', async () => {
    jest.spyOn(globalThis, 'fetch').mockImplementation(async () => assessment({ action: 'change_password' }));
    const api = request(app.getHttpServer());
    const password = { password: 'nova-senha', confirm_password: 'nova-senha', recaptcha_token: 'password-token' };
    await api.post('/auth/android/change-password').send({ ...password, current_password: 'old-password' }).expect(200);
    await api.post('/auth/android/redeem-access-link').send({ ...password, token: refresh }).expect(200);
    expect(auth.changePassword).toHaveBeenCalledWith(student.id, 'old-password', 'nova-senha', 'nova-senha');
    expect(auth.redeemAccessLink).toHaveBeenCalledWith(refresh, 'nova-senha', 'nova-senha', 'STUDENT');
  });
});
