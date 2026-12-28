import { SessionsService } from '@src/auth/sessions/sessions.service';
import { Test, TestingModule } from '@nestjs/testing';
import { AuthService } from './auth.service';
import { UsersService } from '@src/users/users.service';
import { UserRepository } from '@src/@infra/repository/user/user.repository';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { Model } from 'mongoose';
import { User, UserSchema } from '@src/@infra/models/user/mongoose/user.model';
import { JwtService } from '@nestjs/jwt';
import { MongooseModule, getModelToken } from '@nestjs/mongoose';
import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import * as dotenv from 'dotenv';
import Bcrypt from '@src/@infra/encrypt/bcrypt';
import { SubscriptionRepository } from '@src/@infra/repository/subscriptions/subscription.repository';

dotenv.config();

let mongod: MongoMemoryServer;
let model: Model<User>;

describe('AuthService', () => {
  let service: AuthService;
  let usersService: UsersService;
  let repository: UserRepository;
  let module: TestingModule;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
  });

  afterEach(async () => module?.close());
  afterAll(async () => mongod?.stop());

  beforeEach(async () => {
    module = await Test.createTestingModule({
      imports: [
        MongooseModule.forRootAsync({
          useFactory: async () => ({
            uri: mongod.getUri(),
          }),
        }),
        MongooseModule.forFeature([{ name: User.name, schema: UserSchema }]),
      ],
      providers: [
        AuthService,
        {
          provide: SessionsService,
          useValue: { start: async () => ({ id: 'test-session' }), findByRefresh: jest.fn() },
        },
        UsersService,
        UserRepository,
        {
          provide: SubscriptionRepository,
          useValue: {
            findById: jest.fn().mockResolvedValue({
              _id: { toString: () => '507f1f77bcf86cd799439011' },
              name: 'Teste', max_students: 100, max_exercises: 100,
              max_training: 100, price_brl: 49.9,
            }),
          },
        },
        {
          provide: JwtService,
          useValue: {
            sign: () => "ANY_BEARER_TOKEN",
          },
        },
      ],
    }).compile();

    service = module.get<AuthService>(AuthService);
    usersService = module.get<UsersService>(UsersService);
    jest.spyOn(usersService, 'getSubscriptionLimits').mockResolvedValue({
      id: '507f1f77bcf86cd799439011',
      name: 'Teste', max_students: 100, max_exercises: 100,
      max_training: 100, price_brl: 49.9,
      unlimited_students: false, unlimited_exercises: false, unlimited_training: false,
    });
    repository = module.get<UserRepository>(UserRepository);
    model = module.get<Model<User>>(getModelToken('User'));
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it("should throws if user not found", async () => {
    await expect(service.login("student_1@mail.com", "password")).rejects.toThrow(
      new UnauthorizedException("invalid credentials")
    );
  })

  it("should return token if user found and credentials is valid", async () => {
    await usersService.createStudent({
      email: "student_1@mail.com",
      name: "student_1",
      password: "XXXXXXXXX",
      personal_id: "personal_123",
      birthdate: "2024-01-01",
      blocked: false,
      confirm_password: "XXXXXXXXX",
      height: 190,
      weight: 60,
      phone: "55859999999",
      monthly_value_brl: 85
    });

    const validated = await service.login("Student_1@mail.com", "XXXXXXXXX")
    expect(validated.user).toMatchObject({ email: 'student_1@mail.com', password_change_pending: true });
    expect(validated.user).not.toHaveProperty('password');
  })

  it("should throws if credentials is invalid", async () => {
    await expect(service.login("student_1@mail.com", "wronk_password")).rejects.toThrow(
      new UnauthorizedException("invalid credentials")
    );
  })

  it('permite ao usuário autenticado redefinir a própria senha', async () => {
    const user = await usersService.createStudent({
      email: 'reset.student@mail.com',
      name: 'Reset Student',
      password: 'old-password',
      personal_id: 'personal_123',
      birthdate: '2024-01-01',
      blocked: false,
      confirm_password: 'old-password',
      height: 190,
      weight: 60,
      phone: '55859999999',
      monthly_value_brl: 85,
    });

    await expect(service.getProfile(user.id)).resolves.toMatchObject({ password_change_pending: true });
    await expect(service.changePassword(user.id, 'old-password', 'old-password', 'old-password'))
      .rejects.toThrow('Escolha uma senha diferente da atual.');
    await expect(service.getProfile(user.id)).resolves.toMatchObject({ password_change_pending: true });

    await expect(service.changePassword(user.id, 'old-password', 'new-password', 'new-password'))
      .resolves.toEqual({ message: 'Senha redefinida com sucesso.' });
    await expect(service.getProfile(user.id)).resolves.toMatchObject({ password_change_pending: false });
    await expect(service.login('reset.student@mail.com', 'old-password'))
      .rejects.toThrow(UnauthorizedException);
    await expect(service.login('reset.student@mail.com', 'new-password'))
      .resolves.toMatchObject({ user: { password_change_pending: false } });
  });

  it('não ativa o aviso para contas anteriores à flag', async () => {
    await model.collection.insertOne({
      name: 'Aluno existente',
      email: 'Existing.Student@mail.com',
      password: await new Bcrypt().encrypt('existing-password'),
      type: 'STUDENT',
      blocked: false,
    });

    await expect(service.login('existing.student@mail.com', 'existing-password'))
      .resolves.toMatchObject({ user: { password_change_pending: false } });
  });

  it.each(['PERSONAL', 'STUDENT', 'ADMIN'] as const)('aplica as permissões do Android no login e na renovação de %s', async (type) => {
    const email = `android-${type.toLowerCase()}@example.test`;
    const { insertedId } = await model.collection.insertOne({
      name: 'Conta Android',
      email,
      password: await new Bcrypt().encrypt('android-password'),
      type,
      blocked: false,
    });
    jest.mocked(module.get(SessionsService).findByRefresh).mockResolvedValue({
      _id: 'test-session',
      user_id: insertedId.toString(),
    } as Awaited<ReturnType<SessionsService['findByRefresh']>>);

    const login = service.login(email, 'android-password', true);
    const refresh = service.refresh('test-refresh', true);
    if (type === 'ADMIN') {
      await Promise.all([expect(login).rejects.toThrow(UnauthorizedException), expect(refresh).rejects.toThrow(UnauthorizedException)]);
    } else {
      await Promise.all([
        expect(login).resolves.toMatchObject({ user: { type } }),
        expect(refresh).resolves.toMatchObject({ user: { type } }),
      ]);
    }
  });

  it('rejeita senhas curtas', async () => {
    await expect(service.changePassword('user-id', 'current-password', 'curta', 'curta'))
      .rejects.toThrow(new BadRequestException('A nova senha deve ter pelo menos 8 caracteres.'));
  });

  it('rejeita confirmação de senha diferente', async () => {
    await expect(service.changePassword('user-id', 'current-password', 'new-password', 'outra-senha'))
      .rejects.toThrow(new BadRequestException('As senhas não coincidem.'));
  });

  it('rejeita a troca quando a senha atual está incorreta', async () => {
    const user = await usersService.createStudent({
      email: 'wrong-current-password@mail.com',
      name: 'Wrong Password Student',
      password: 'current-password',
      personal_id: 'personal_123',
      birthdate: '2024-01-01',
      blocked: false,
      confirm_password: 'current-password',
      height: 190,
      weight: 60,
      phone: '55859999999',
      monthly_value_brl: 85,
    });

    await expect(service.changePassword(user.id, 'wrong-password', 'new-password', 'new-password'))
      .rejects.toThrow(new BadRequestException('A senha atual está incorreta.'));
  });
});
