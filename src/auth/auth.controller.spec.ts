import { ExecutionContext, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AuthGuard } from '@src/guards/auth.guard';
import request = require('supertest');
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { RecaptchaService } from './recaptcha.service';
import { AuthRateLimitService } from './auth-rate-limit.service';

describe('reCAPTCHA nas rotas de autenticação', () => {
  let app: INestApplication;
  const originalEnv = process.env;
  const rateLimit = { enforce: jest.fn() };
  const auth = {
    login: jest.fn().mockResolvedValue({ access_token: 'session-token', user: {} }),
    registerPersonal: jest.fn().mockResolvedValue({ access_token: 'session-token', user: {} }),
    changePassword: jest.fn(),
  };
  const credentials = { email: 'personal@example.com', password: 'senha-de-teste' };
  const account = {
    ...credentials,
    name: 'Personal de Teste',
    phone: '85999999999',
    subscription_id: '507f1f77bcf86cd799439011',
  };
  const passwords = {
    current_password: credentials.password,
    password: 'nova-senha-de-teste',
    confirm_password: 'nova-senha-de-teste',
  };
  const verified = { success: true, action: 'login', hostname: 'app.example.com', score: 0.5 };
  const googleResponse = (overrides = {}) => Response.json({ ...verified, ...overrides });

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [AuthController],
      providers: [RecaptchaService, { provide: AuthService, useValue: auth }, { provide: AuthRateLimitService, useValue: rateLimit }],
    })
      .overrideGuard(AuthGuard)
      .useValue({
        canActivate(context: ExecutionContext) {
          context.switchToHttp().getRequest().user = { id: 'user-id' };
          return true;
        },
      })
      .compile();
    app = module.createNestApplication();
    await app.init();
  });

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      FRONTEND_APP_URL: 'https://app.example.com',
      RECAPTCHA_SITE_KEY: 'test-public-key',
      RECAPTCHA_SECRET_KEY: 'test-secret-key',
    };
    jest.spyOn(globalThis, 'fetch').mockImplementation(async () => googleResponse());
  });

  afterEach(() => {
    process.env = originalEnv;
    jest.restoreAllMocks();
    jest.clearAllMocks();
  });

  afterAll(async () => app?.close());

  it('expõe somente a chave pública', async () => {
    await request(app.getHttpServer()).get('/auth/recaptcha')
      .expect('Cache-Control', 'no-store')
      .expect(200, { siteKey: process.env.RECAPTCHA_SITE_KEY });
  });

  it('envia o token e a chave secreta ao Google antes de executar o login', async () => {
    await request(app.getHttpServer()).post('/auth/login')
      .send({ ...credentials, recaptcha_token: 'token-de-teste' }).expect(200);
    expect(fetch).toHaveBeenCalledWith('https://www.google.com/recaptcha/api/siteverify', expect.objectContaining({
      method: 'POST',
      body: new URLSearchParams({ secret: process.env.RECAPTCHA_SECRET_KEY, response: 'token-de-teste' }),
    }));
    expect(auth.login).toHaveBeenCalledWith(credentials.email, credentials.password);
  });

  it('exige um token nos três fluxos antes de chamar o serviço de conta', async () => {
    const api = request(app.getHttpServer());
    await api.post('/auth/login').send(credentials).expect(400);
    await api.post('/auth/register-personal').send(account).expect(400);
    await api.post('/auth/change-password').send(passwords).expect(400);
    expect(fetch).not.toHaveBeenCalled();
    for (const operation of Object.values(auth)) expect(operation).not.toHaveBeenCalled();
  });

  it('rejeita campos inválidos antes de validar CAPTCHA ou consumir o limite', async () => {
    const api = request(app.getHttpServer());
    const recaptcha_token = 'token-de-teste';
    await api.post('/auth/login').send({ ...credentials, email: { invalid: true }, recaptcha_token }).expect(400);
    await api.post('/auth/login').send({ ...credentials, password: 12345678, recaptcha_token }).expect(400);
    await api.post('/auth/change-password').send({ ...passwords, password: 'á'.repeat(37), recaptcha_token }).expect(400);
    expect(rateLimit.enforce).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    ['ação diferente', { action: 'register_personal' }],
    ['domínio diferente', { hostname: 'other.example.com' }],
    ['pontuação baixa', { score: 0.49 }],
    ['token expirado ou já usado', { success: false, 'error-codes': ['timeout-or-duplicate'] }],
  ])('impede o login com %s', async (_label, result) => {
    jest.mocked(fetch).mockResolvedValueOnce(googleResponse(result));
    await request(app.getHttpServer()).post('/auth/login')
      .send({ ...credentials, recaptcha_token: 'token-de-teste' }).expect(403);
    expect(auth.login).not.toHaveBeenCalled();
  });

  it('aceita somente a ação correspondente para cadastro e redefinição de senha', async () => {
    const api = request(app.getHttpServer());
    const recaptcha_token = 'token-de-teste';
    await api.post('/auth/register-personal').send({ ...account, recaptcha_token }).expect(403);
    await api.post('/auth/change-password').send({ ...passwords, recaptcha_token }).expect(403);
    expect(auth.registerPersonal).not.toHaveBeenCalled();
    expect(auth.changePassword).not.toHaveBeenCalled();

    jest.mocked(fetch).mockResolvedValueOnce(googleResponse({ action: 'register_personal' }));
    await api.post('/auth/register-personal').send({ ...account, recaptcha_token }).expect(201);
    expect(auth.registerPersonal).toHaveBeenCalledWith(account);

    jest.mocked(fetch).mockResolvedValueOnce(googleResponse({ action: 'change_password' }));
    await api.post('/auth/change-password').send({ ...passwords, recaptcha_token }).expect(200);
    expect(auth.changePassword).toHaveBeenCalledWith('user-id', passwords.current_password, passwords.password, passwords.confirm_password);
  });

  it('bloqueia a operação se o Google estiver indisponível ou a configuração estiver incompleta', async () => {
    const api = request(app.getHttpServer());
    jest.mocked(fetch).mockRejectedValueOnce(new Error('Google offline'));
    await api.post('/auth/login').send({ ...credentials, recaptcha_token: 'token-de-teste' }).expect(503);
    delete process.env.RECAPTCHA_SECRET_KEY;
    await api.get('/auth/recaptcha').expect(503);
    await api.post('/auth/login').send({ ...credentials, recaptcha_token: 'token-de-teste' }).expect(503);
    expect(auth.login).not.toHaveBeenCalled();
  });
});
